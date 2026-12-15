# Venue hub (18б, 2026-11-03)

> **Status:** built and tested end-to-end in a virtual machine against the live cloud
> (`tests/hub/hub-e2e.js`). **Not yet run on a real venue Raspberry Pi** — the Wi-Fi access-point part
> of the installer is written but could not be exercised in the VM (no radio there).

## Why

Without internet, each guest could enter only through *their* gate: the offline entry right
(`offlineLeaseService.js`, 2026-10-21) gives each ticket's seed to exactly one scanner, because two
offline scanners cannot see each other. That rule is what made double entry impossible — and what made
"any door, any ticket" impossible offline.

The hub removes the reason for the rule. It is one small box on the venue's own network that every
door can reach **without internet**, and it is the single deciding authority for all of them: the
"used" flip for a ticket is one local SQLite transaction, whichever door the ticket is shown at.

```
              internet (when there is one)
                     │
            ┌────────┴─────────┐
            │  api.gembaticket │  ← the cloud: snapshot, rights, sync, revoke
            └────────┬─────────┘
                     │  hub = one scanner device (isHub) — holds EVERY right of its event
   ┌─────────────────┴──────────────────┐
   │  venue hub  https://hub.<venue>.gembaticket.com  (Node 22 + SQLite, TLS, dnsmasq, Wi-Fi AP)
   └──────┬──────────────┬──────────────┬───────────┘
        door 1         door 2         door 3            ← scanner app / Pi reader: entries go to
      (phone)        (tablet)      (Pi reader)             the hub first, the cloud second
```

## How it fits the existing protocol (nothing new for the doors to learn)

* **The hub is a scanner device** (`ScannerDevice.isHub = true`), created in the dashboard for ONE
  event (*Scanners → New scanner → "This is a venue hub"*), with its own `gtscan_` key. It is revoked
  exactly like a scanner (dashboard → revoke): its JWT and sessions die, its rights return to the pool
  when its lease ends, and the hub — the next time it hears from the cloud (`401` with a sync-only token)
  — first hands in the entries it has not synced yet, then wipes itself. **One hub per event**
  (a second one is refused, `409 hub-exists`).
* **Lease (audit 3, 2026-12-08):** the hub's rights are leased for the event's offline-data limit
  (`offlineMaxSnapshotAgeS`, 12 h by default). Every heartbeat/snapshot renews it; the engine refuses
  everything once the lease has run out by the hub's own clock (the cloud frees the rights only after the
  lease plus `clockSlackS`). `GET /hub/health` shows `leaseUntil`.
* **Rights:** while a hub of the event is active, `offlineLeaseService` makes the hub the only
  candidate — new rights go to it, and a door that still holds rights hands them over through the
  usual acknowledged release (heartbeat). The hub therefore receives the entry data of **every ticket of its event** in
  its normal snapshot — for phone-signed tickets (v3, since 08.12.2026) only their PUBLIC keys; a seed only for a
  ticket whose phone has no key yet. Doors that talk to the cloud directly hold no rights meanwhile.
* **Doors** keep their own protocol with the cloud (snapshot, heartbeat, sync, pairing). Only the
  **entry** calls — `scan`, `activate`, `activate-manual` — go to the hub first:
  * scanner app: `scanner/src/config/api.js` — the API base is a run-time setting; the hub's address
    comes from the event's snapshot (`hub: { url, label }`, which the hub registers via
    `POST /api/scanner/hub/register`). Since 15.12.2026 (security audit 4) a `?hub=` on the scanner URL no
    longer overrides it — another organizer's box could otherwise collect a door's hub session. A JWT is kept
    per base; at the hub the app signs in with its session's **hub token**.
  * Pi reader: `GEMBATICKET_HUB` (or the snapshot's advert) + `GEMBATICKET_API` (the cloud).
  * Fallback order: hub → cloud → the device's own offline engine. A hub that answers `503`
    (`fallback: true` — legacy QR, a ticket it doesn't hold, a revoked hub) sends the door to the cloud;
    an unreachable hub is skipped for 15 s.
* **Door sign-in at the hub, with no internet (audit 3, SC-M8):** every device session the cloud makes
  (pairing, key sign-in) carries a separate **hub token** (`gthd_…`, returned as `hubToken`; a session
  from before gets one on its next `/refresh`). The cloud keeps only its sha256 and accepts it nowhere.
  The hub mirrors the event's doors (`GET /api/scanner/hub/doors`, hub keys only): zones,
  revoked/expiry, the device each key is bound to, and for each live session the **sha256 of its hub
  token and its device id** — no key hash, no refresh-token hash. A door signs in at the hub with
  `POST /api/scanner/hub-session { hubToken }` + `X-Scanner-Device` and gets a hub-signed door token
  (HS256, the hub's own secret) that works only from that device. The hub refuses scanner keys and
  refresh tokens outright (`400 use-hub-session`): a compromised hub can collect nothing that works in
  the cloud. A door must therefore have signed in to the cloud once (pairing / key) before it can use
  the hub — open the app on every door online before the event (step 1 below). A revoked door, an
  expired one, or a key bound to another device is refused at the hub as in the cloud. An unknown hub
  token makes the hub ask the cloud for its door list at most once per 20 s, and each address gets 10
  unknown sign-ins a minute (SC-L3).
* **Sync:** every admit is queued with a `clientId` and replayed to `POST /api/scanner/sync` with the
  `door` it was taken at (every 2 s while online). The cloud applies it idempotently, checks the
  door's own scope again, and writes the scan log **against the door**, with `via hub "<label>"`.
  Conflicts (`also activated elsewhere`, `admitted after the event ended`, `superseded_code` — admitted
  with a QR its holder had moved to another phone) are recorded, never dropped; a decision the cloud did
  not count (`rejected`) stays in the hub's database with its reason, is logged as `NOT COUNTED` and
  counted in `/hub/health` (`notCounted`), and the organizer is notified by the cloud.
* **Seed rotation (SC-M6):** when a holder moves a ticket's QR to another phone, the heartbeat lists it
  under `reseed`; the hub drops that seed at once and fetches the new one with the next snapshot.
* **A cloud door can still take a ticket** from the hub while both are online: the cloud asks the hub
  for the right back (heartbeat), the hub syncs, drops the seed, acknowledges — the usual hand-over.

## The decision (hub/src/engine.js)

Same guards as the cloud's `/activate` and the offline engines: format → ticket → **event end**
(`endsAt` from the snapshot; offline the hub closes `clockSlackS` early, like every offline engine) →
status → the door's event and zones → entry window → the hub holds the right (public key or seed) → v3 signature (ECDSA P-256, public key) or v2 HMAC (seed) → QR age
window (shared/qr-window.json; `+clockSlackS` while offline) → used. Then one transaction:
`UPDATE tickets SET activated = 1 … WHERE id = ? AND activated = 0 AND own = 1` + the decision row, which keeps the
scanned code: the cloud counts the entry at sync only with it (SC-H2).
Answers have the cloud's shape (`success`, `reason`, `activatedAt`, `zoneColor`, `zoneName`) plus
`via: "hub"`, so the apps need no special case.

## Seed custody

* Seeds and the session lookup are sealed with **AES-256-GCM** under a data key
  = HKDF-SHA256(hub API key, per-install salt). The API key exists only in
  `/etc/gembaticket-hub/hub.env` (root, 0600, read by systemd); the database lives in
  `/var/lib/gembaticket-hub` (0700, service user `gthub`). A copy of the state directory alone reveals
  no seed (checked by the e2e: no plaintext seed in the database or its WAL). Whoever has the whole box
  with root has the key too — encrypt the SD card (LUKS) on a production hub.
* **Wiped:** when the event's end passes (the hub's own clock, no network needed — a 15 s sweep),
  when the event leaves the snapshot (ended / canceled), and everything (tickets, door mirror,
  sessions) when the cloud says the hub was revoked. `secure_delete` + checkpoint + `VACUUM` overwrite
  what was deleted. Unsynced decisions stay — they record real entries — and carry no secrets.
* The hub never holds a buyer's e-mail (the snapshot never has it), so **manual entry by ticket ID +
  e-mail** goes to the cloud (`503` from the hub → the app falls back).

## TLS and names (why a real certificate)

The scanner app is a secure-context PWA on `https://scanner.gembaticket.com`; it will not call a bare
IP or a self-signed name. The hub serves **`https://hub.<venue>.gembaticket.com`**:

* **DNS on the venue LAN:** dnsmasq on the hub answers that name with the hub's LAN address (and
  hands out DHCP). The name does not have to exist in public DNS.
* **Certificate (audit 3, SC-M10 — no DNS credential on a venue device):** issued **online, before
  the event**, in three steps:
  1. on the hub: `sudo hub/install/make-csr.sh hub.<venue>.gembaticket.com` — makes the hub's private
     key (EC P-256, `/etc/gembaticket-hub/tls/privkey.pem`, root:gthub 0640; it never leaves the hub)
     and a certificate request (`…/hub.<venue>.gembaticket.com.csr`, no secret in it);
  2. the venue sends the `.csr` to the GembaTicket operator, who signs it **on our side** with
     `hub/install/sign-hub-csr.sh <csr> <email> <out-dir>` (`CF_DNS_API_TOKEN_FILE=…`): it refuses any
     request that is not exactly one `hub.<name>.gembaticket.com` with a P-256 / RSA ≥ 2048 key, then
     runs certbot with `--csr` and the Cloudflare DNS-01 plugin (the token stays on the operator's
     machine; its credentials file is shredded at the end). The installer removes this script from the
     hub;
  3. back on the hub: `sudo hub/install/install-cert.sh <fullchain.pem>` — installs it only if it is
     for `HUB_NAME`, matches the hub's own key and is valid for at least a day, then restarts the hub.
  Let's Encrypt certificates last 90 days: sign within the month before the event. *The DNS token is
  not stored on our servers today; whoever runs step 2 provides it on their own machine. The flow was
  tested locally with a test CA in place of Let's Encrypt (scripts' checks, key match, refusals) — not
  yet against Let's Encrypt itself.*
* CORS: the hub answers the scanner origin only (`HUB_CORS_ORIGINS`) and sends
  `Access-Control-Allow-Private-Network: true`. ⚠️ Recent Chrome versions ask the user once for
  *local network access* when a public site calls a LAN address — allow it on each door phone during
  setup. (Not testable in the VM — the doors there run the app's modules under node.)

## Install (on the hub, while it still has internet)

```bash
sudo hub/install/install.sh --iface eth0 --hub-ip 10.77.0.1 --name hub.myvenue.gembaticket.com
#   or, with the hub as the door Wi-Fi:
sudo hub/install/install.sh --iface wlan0 --hub-ip 10.77.0.1 --name hub.myvenue.gembaticket.com \
     --ap --ssid "MyVenue Doors" --country BG
sudo nano /etc/gembaticket-hub/hub.env          # HUB_API_KEY = the hub's key from the dashboard
sudo hub/install/make-csr.sh hub.myvenue.gembaticket.com     # send the .csr to the GembaTicket operator
sudo hub/install/install-cert.sh ./hub.myvenue.gembaticket.com.fullchain.pem   # what the operator sent back
curl --resolve hub.myvenue.gembaticket.com:443:10.77.0.1 https://hub.myvenue.gembaticket.com/hub/health
```

The installer is idempotent: Node 22 (checksum-verified tarball) if missing, user `gthub`, code in
`/opt/gembaticket-hub` (root-owned), the hardened unit `gembaticket-hub` (`ProtectSystem=strict`,
only `CAP_NET_BIND_SERVICE`), a static address (systemd-networkd), dnsmasq (DHCP + the hub's name),
optionally hostapd (WPA2/WPA3, passphrase generated and shown once), and an nftables table that lets
the door network reach only HTTPS/DHCP/DNS on the hub and forwards nothing from it.
Files: `hub/install/{install.sh, gembaticket-hub.service, hub.env.example, dnsmasq-venue.conf,
hostapd-venue.conf, nftables-venue.nft, make-csr.sh, install-cert.sh}` (+ `sign-hub-csr.sh`, operator side).

## Operating it at an event

1. **Before doors open, online:** dashboard → the event → Scanners: the hub shows the *venue hub*
   badge and its address. `https://hub…/hub/health` (details only from the hub itself or a signed-in door — anyone else
   on the venue network sees just `ok`/`online`) must show `rightsHeld` = the number of tickets and
   `doors` = the number of door scanners. Open the scanner app on every door once while online (it
   learns the hub from its snapshot, signs in to it by itself and hands any right it held to the hub).
   **Chrome on each door phone must be allowed to reach the local network** (it asks once; else: site settings of
   scanner.gembaticket.com → Local network access → Allow) — without it the phone cannot reach the hub at all.
2. **During:** the internet may come and go; the doors keep admitting through the hub. `health`
   shows `online`, `pendingSync` (entries not yet in the cloud), `conflicts`, `notCounted` and
   `leaseUntil` (without internet past it the hub stops admitting).
3. **Hub fails:** doors fall back to the cloud (if the venue has internet) — the hub holds the
   rights, so the cloud asks for them back; if the hub is dead, **revoke it in the dashboard** and the
   rights return to the pool at once (since 08.12.2026 a revoke frees them immediately; the API takes
   `releaseRightsNow: false` to hold them until the lease ends instead). Keep the hub on a UPS.
4. **After:** at the end the hub wipes its seeds by itself; revoke the hub key when the event is over.

## Limits, stated plainly

* If the hub **and** the internet are down at the same time, a door can admit only tickets whose
  right it still holds — normally none, because the hub holds them all. Power the hub reliably.
* A door that held rights from an earlier session and never came online again before the internet
  dropped keeps those rights; the hub refuses those tickets offline with that door's name (the same
  rule as before). Opening each door once online before the event (step 1) avoids it.
* The hub's clock is the hub's clock: offline it closes `clockSlackS` (40 s) before the event's end;
  a Pi without a real-time clock that boots offline has no correct time at all — give the hub an RTC
  module or let it sync time once online before the event.
* Chrome's local-network-access prompt (above) has not been tried on a real phone yet.
* Audit 3 (2026-12-08): the hub changes (hub tokens, leases, reseed, rejected decisions, revoke hand-in,
  certificate scripts) were tested **locally** against a mock cloud (`GembaTicket-scripts/audit-2026-12-08c/`),
  not on a real Pi and not in the VM suite, which still speaks the previous sign-in (keys / refresh
  tokens at the hub) and has to be adapted before its next run.
* **SC-H1/H2 closed (2026-12-08):** the entry QR of a ticket is signed on the attendee's phone with a
  non-extractable ECDSA P-256 key (`v3:<ticketId>:<ts>:<sig>`). The hub receives only the PUBLIC key of such a
  ticket (`tickets.qr_pub`, not secret), so a stolen hub cannot draw a single valid code; every admit it syncs
  carries the scanned code (`decisions.qr`) and the cloud refuses an admit without a valid one (`unproven`).
  Seeds remain only for tickets whose phone has not registered a key (old browsers) — they die out as tickets
  are opened. Tested locally (hub-v3-test.mjs 5/5, hub-test.mjs 11/11).

## Tests

`tests/hub/hub-e2e.js` (run from the laptop): VirtualBox VM made by `tests/hub/vm-create.sh`
(Ubuntu 24.04 cloud image, no sudo needed), provisioned by `tests/hub/vm-provision.sh` with the real
installer; the venue network is `tests/hub/vm-lan.sh` (bridge + three door network namespaces, door 1
by DHCP from dnsmasq, each door with its own uplink so the "venue internet" can be cut for everyone).
Doors: `door-pwa.mjs` runs the scanner app's own `api.js`/`offline.js`/`db.js` under node (fake
IndexedDB, bundled with esbuild); `door-pi.py` runs `rpi-reader/reader.py`. Cloud side:
`cloud-fixture.js` on the production box (throw-away organizer, event, scanners, tickets — removed at
the end; the hub is created and revoked through the real dashboard API).

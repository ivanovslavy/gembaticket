# Deployment

## Target

Raspberry Pi 5 (ARM64), Ubuntu Server, Apache 2.4 reverse proxy, systemd services. Cloudflare in front for DNS, DDoS, caching, and origin-cert TLS.

## Systemd services

```
gembaticket-api              node backend/src/server.js                :3100
gembaticket-web              serve frontend/ticket-web/dist            :3103
gembaticket-dashboard        serve frontend/ticket-dashboard/dist      :3104
gembaticket-admin            serve frontend/ticket-admin/build         :3105
gembaticket-scanner-pwa      serve scanner/dist                        :3107
gembaticket-scanner          node backend/src/workers/scannerServer.js
gembaticket-listener         node backend/src/workers/eventListener.js
gembaticket-chain-worker     node backend/src/workers/chainActivationWorker.js
```

All run as unprivileged users and restart on failure. Since 15.12.2026 (security audit 4) `gembaticket-api`, `-scanner`,
`-listener` and `-chain-worker` run as the dedicated system user **`gtapp`** (drop-in `audit4-user.conf`); it alone is in
`gtsigner-clients`, so only these services can reach the signing service's socket. `gtapp` reads `backend/` through an ACL
(`g:gtapp:rX`, inherited by new files) and `.env` (640, group gtapp), and writes only `backend/uploads/`. Scripts that call the
signing service or read `.env` (deploys, end-to-end tests) run with `sudo -u gtapp`.

One scheduled oneshot unit sits alongside them:

```
gembaticket-retention.timer  node backend/scripts/retention.js --apply    05:20 UTC daily
```

🔴 Its unit declares `After=postgresql.service` and **must never** declare
`Requires=postgresql.service` — see [`RETENTION.md`](./RETENTION.md) for why that took the whole
shared cluster down once.

## Common operations

```bash
# Restart a surface after deploy
sudo systemctl restart gembaticket-api gembaticket-dashboard

# Tail live logs
sudo journalctl -u gembaticket-api -n 100 -f
sudo journalctl -u gembaticket-chain-worker -f

# Health
curl -s https://api.gembaticket.com/health | jq
```

## Apache (sketch)

Each subdomain has its own vhost. Origin cert from Cloudflare, wildcard for `*.gembaticket.com`.

```apache
<VirtualHost *:443>
  ServerName api.gembaticket.com
  SSLEngine on
  SSLCertificateFile /etc/ssl/cloudflare/origin.pem
  SSLCertificateKeyFile /etc/ssl/cloudflare/origin.key

  ProxyPreserveHost On
  ProxyPass        / http://127.0.0.1:3100/
  ProxyPassReverse / http://127.0.0.1:3100/

  # Raw body for GembaPay webhook HMAC verification
  # (handled by the Node layer via req.rawBody)

  Header always set Permissions-Policy "camera=()"
</VirtualHost>

<VirtualHost *:443>
  ServerName scanner.gembaticket.com
  SSLEngine on
  ...
  ProxyPass        / http://127.0.0.1:3107/
  ProxyPassReverse / http://127.0.0.1:3107/

  # Camera access requires explicit policy on this subdomain
  Header always set Permissions-Policy "camera=(self)"
</VirtualHost>
```

## Ports

| Service | Port |
|---|---|
| Apache (public) | 80 / 443 |
| API (`gembaticket-api`) | 3100 |
| Storefront | 3103 |
| Dashboard | 3104 |
| Admin | 3105 |
| Scanner PWA | 3107 |
| PostgreSQL | 5432 |
| Redis | **6380** (not default 6379) |
| chain worker health | 3106 |

## Build & ship

```bash
# Backend
cd backend && npm ci && npx prisma migrate deploy

# Frontends
cd frontend/ticket-web        && npm ci && npm run build
cd ../ticket-dashboard         && npm ci && npm run build
cd ../../scanner               && npm ci && npm run build

sudo systemctl restart \
  gembaticket-api \
  gembaticket-web \
  gembaticket-dashboard \
  gembaticket-scanner-pwa \
  gembaticket-chain-worker \
  gembaticket-listener
```

## Prisma migrations (prod caveat)

The production Postgres role does not have shadow-DB permission — `prisma migrate dev` fails with `P3014`. Workaround:

```bash
# hand-written SQL with IF NOT EXISTS / DO $$ ... $$ blocks, placed in
# backend/prisma/migrations/<timestamp>_<name>/migration.sql

npx prisma db execute --file backend/prisma/migrations/<…>/migration.sql
npx prisma migrate resolve --applied <…>
npx prisma generate
sudo systemctl restart gembaticket-api gembaticket-chain-worker gembaticket-listener
```

## Environment variables (secrets in `.env`, never in code)

### Backend — `backend/.env`

- `DATABASE_URL`, `JWT_SECRET`
- `REDIS_URL` (port 6380)
- `ETHEREUM_RPC_URL`, `CHAIN_ID`, `REGISTRY_ADDRESS`, `ERC721_TEMPLATE`, `ERC1155_TEMPLATE`, `REGISTRY_V4_ADDRESS`; public addresses `PLATFORM_SIGNER_ADDRESS`, `MINT_SIGNER_ADDRESS`, `PLATFORM_WALLET`, `OWNER_COLD_ADDRESS`
- **No private keys** (I6, 08.12.2026): `PLATFORM_SIGNER_KEY`, `RELAYER_KEY`, `OPERATOR_KEY`, `PLATFORM_ROLE_KEY`, `MINT_SIGNER_KEY`, `MINT_SIGNER_V4_KEY` and `SCANNER_KEY_SECRET` live in `/etc/gembaticket-signer/keys.env` (root 0400) and are used only by the signing service `gembaticket-signer` (`signer/`, unit `ops/signer/gembaticket-signer.service`, config `/etc/gembaticket-signer/signer.env` — template `ops/signer/signer.env.example`). The API user must be in the group `gtsigner-clients`. Details: `docs/AUDIT-FIXES-BG.md` → I6.
- Fallback RPC pool (optional, appended after the public endpoints in `src/config/rpcEndpoints.js` — see [`BACKEND.md`](./BACKEND.md#rpc-resilience-fallbackjsonrpcprovider)): `INFURA_API_KEY`, `ALCHEMY_API_KEY`, `QUICKNODE_SEPOLIA_URL`, `ANKR_API_KEY_1`…`ANKR_API_KEY_5`, `MORALIS_API_KEY`, `GETBLOCK_BSC_TESTNET_URL`, `CHAINSTACK_BSC_MAINNET_URL`. **These names are legacy** and are read verbatim by `rpcEndpoints.js`: the live chain is GembaBlockchain (chainId 821207), and the Sepolia/BSC-flavoured names are dormant fallback slots, not an indication that those chains are in use
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_REPLY_TO`
- `GEMBAPAY_API_URL`, `GEMBAPAY_API_KEY`, `GEMBAPAY_WEBHOOK_SECRET`
- `DASHBOARD_URL`, `PUBLIC_URL`, `ETHERSCAN_BASE`

### Frontend — per app `.env`

- `VITE_API_URL` (`https://api.gembaticket.com`)
- `VITE_WALLETCONNECT_PROJECT_ID`
- `VITE_SEPOLIA_RPC_URL` — legacy name; holds a **GembaBlockchain** RPC URL (chainId 821207), not a Sepolia one
- `VITE_TURNSTILE_SITE_KEY` (optional)
- `VITE_ETHERSCAN_BASE` (dashboard)

## Backups

- **Nightly encrypted backup** (`/usr/local/bin/gembaticket-backup.sh`, root cron 03:30; source in the private repo `ops/backup-tools/`):
  - **db** — `pg_dump -Fc`; **state** — every `.env`, uploaded posters, the deployment record, Apache vhosts, systemd units, the Cloudflare origin certificate; **ipfs** — every pinned object as CAR files; plus a manifest with sha256 and exact row counts.
  - zstd + **age** to a public key on the server; the private key is kept **off the server**, so the server can write backups but cannot read them.
  - 14 days locally (`/var/backups/gembaticket`, root-only), 30 days off-site; the off-site copy is verified by checksum; any failure e-mails the operator.
  - Restore drill: `ops/backup-tools/restore-test.sh` — off-site copy → sha256 → decrypt → PostgreSQL and IPFS in containers with no network → row counts, pins, event metadata and their links checked (29/29 on 2026-10-21).
- Manual backups before a change go to `/gembaticket.com/backup/` and are encrypted the same way.
- **Redis** — append-only persistence enabled; OTP codes are transient (10-min TTL) so no recovery needed.
- **On-chain** — ticket ownership and event state survive any DB loss; `eventListener` re-hydrates `BlockSync`-tracked state from the chain.

## Data retention

Section 8 of the Privacy Policy states retention periods, and `gembaticket-retention.timer` is what
makes them true — **05:20 UTC daily**, `backend/scripts/retention.js`. The script's default is a
**dry run** that prints what it would do and writes nothing; only the systemd unit passes `--apply`.
Every run writes a `RetentionRun` + `RetentionItem` audit record (counts only, never personal data).

```bash
cd /gembaticket.com/backend && node scripts/retention.js     # inspect: writes nothing
sudo systemctl start gembaticket-retention.service           # the real sweep
sudo journalctl -u gembaticket-retention -n 30
```

Full rule table, the guards, the two clock brakes and what is deliberately *not* automated:
[`RETENTION.md`](./RETENTION.md).

## Rollback

Each systemd unit runs from a versioned directory. Deploys are atomic symlink swaps:

```bash
# in ~/deploys/gembaticket-api/
ln -sfn 2026-04-20-abc123/ current
sudo systemctl restart gembaticket-api
```

To roll back, repoint `current` at the previous release directory and restart.

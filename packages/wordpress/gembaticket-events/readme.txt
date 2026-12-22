=== GembaTicket Events ===
Contributors: gembait
Tags: events, tickets, event calendar, ticketing, shortcode
Requires at least: 6.0
Tested up to: 7.2
Requires PHP: 8.1
Stable tag: 1.4.1
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Show GembaTicket events on your site — a shortcode and a block, rendered on the server, with a buy link that carries your partner code.

== Description ==

GembaTicket is an event-ticketing platform. This plugin shows its events — picture, date, venue, lowest price and a "Tickets" button — on any WordPress site, filtered by country, city, category and dates.

* A shortcode `[gembaticket_events]` and a block "GembaTicket events".
* Rendered on the server (the events are in your page's HTML) and cached (1–60 minutes).
* English, Bulgarian and Spanish; light, dark or the visitor's theme.
* Every buy link carries your partner code, so the sales you bring are attributed to you.

You need a free public key: sign in at dashboard.gembaticket.com, open "Partner & API keys" and create a public key. The plugin calls the API from your server, so the key's list of domains (which limits use in browsers) does not apply to it; a public key allows 10 000 calls a day from one server, and the cache keeps the plugin far below that. Test keys (gt_pub_test_…) show the organizers' test events (marked TEST; bought with test payments only) and sample events; live keys show only real events.

The price shown is the lowest price of the tickets on sale now; when none is on sale the card says why (on sale soon, sold out, sales closed). If the API cannot be reached, the last list loaded (up to 6 hours old) is shown and the API is asked again at most once a minute.

Shortcode attributes: `country`, `city`, `segment`, `genre`, `sub_genre`, `from`, `to`, `q`, `limit`, `lang`, `theme`. Example: `[gembaticket_events country="BG" city="varna" segment="music" limit="6"]`.

== External services ==

This plugin connects to the GembaTicket Catalog API (https://api.gembaticket.com) to load the events it shows. It sends your public key and the filters you set (country, city, category, dates, language, number of events) from your server when a page with the shortcode or block is rendered and the cache has expired. No data about your visitors is sent. The service is provided by GEMBA LTD: API Terms of Use https://gembaticket.com/api-terms, Privacy Policy https://gembaticket.com/privacy. Event pictures are loaded by the visitor's browser from api.gembaticket.com or ipfs.gembaticket.com (the organizer's uploaded picture), and the "Tickets" link opens gembaticket.com.

Copies downloaded from gembaticket.com also check for updates there: when WordPress checks for updates (about twice a day) the plugin reads https://gembaticket.com/downloads/gembaticket-events.json with the standard WordPress request (which names your WordPress version and site address). No other data is sent.

== Installation ==

1. Install and activate the plugin.
2. Settings → GembaTicket: paste your public key.
3. Add the "GembaTicket events" block or the `[gembaticket_events]` shortcode to a page.

== Frequently Asked Questions ==

= Nothing is shown =
Logged-in administrators see the reason, for example `invalid_key` (the key is wrong, revoked or expired — check it in Settings → GembaTicket), `rate_limited` (over the daily limit) or `network_error`. Visitors see nothing, or the last list loaded while the API cannot be reached.

= Does the key's list of domains matter? =
Not for this plugin: it calls the API from your server, which sends no browser origin. The list limits where the key works in a browser (for example the GembaTicket widget).

= Does it set cookies? =
No.

== Changelog ==

= 1.4.1 =
* The service provider's Latin name is GEMBA LTD (Bulgarian Trade Register, 03.12.2026; same company, UIC 208656371). No code change.

= 1.4.0 =
* Test / live mode (Catalog API 1.4.0): with a test key the list shows the organizers' test events next to the sample events; every test event is marked TEST on its card.

= 1.3.1 =
* Security: copies downloaded from gembaticket.com install an update only when its package carries our Ed25519 signature (checked before installing).
* The block's own version number matches the plugin's.

= 1.3.0 =
* Event cards show the performers the organizer set for the event (up to five names).

= 1.2.0 =
* Price and availability from the ticket types on sale now: "On sale soon" instead of "Sold out" before the sale starts; "from"/"Free" only from tickets on sale.
* A failed API call is cached for a minute (or the API's Retry-After, at most 15 minutes) and the last good list is shown meanwhile, so a slow or unavailable API no longer slows every page; the request timeout is 5 seconds.
* The block registers in the editor on WordPress 6.0–6.4 too (editor.asset.php with its script dependencies).
* A settings change starts a fresh cache at once; uninstall removes every cached answer, on every site of a multisite network.
* Copies from gembaticket.com update only from gembaticket.com (Update URI).
* Readme: the key's domain list does not apply to server calls; the daily limit; picture hosts.

= 1.0.0 =
* First release: shortcode, block, settings, server-side cache.

== Upgrade Notice ==

= 1.4.1 =
Publisher name only (GEMBA LTD); no code change.

= 1.4.0 =
Test events are marked TEST (test keys only).

= 1.3.1 =
Signed updates for copies from gembaticket.com; block version fixed.

= 1.3.0 =
Shows the event's performers on the cards.

= 1.2.0 =
Correct "sold out" / "on sale soon" labels and prices, faster pages when the API is unavailable, and the block in the editor on WordPress 6.0–6.4.

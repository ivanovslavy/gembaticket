=== GembaTicket Events ===
Contributors: gembait
Tags: events, tickets, event calendar, ticketing, shortcode
Requires at least: 6.0
Tested up to: 7.1
Requires PHP: 8.1
Stable tag: 1.0.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Show GembaTicket events on your site — a shortcode and a block, rendered on the server, with a buy link that carries your partner code.

== Description ==

GembaTicket is an event-ticketing platform. This plugin shows its events — picture, date, venue, lowest price and a "Tickets" button — on any WordPress site, filtered by country, city, category and dates.

* A shortcode `[gembaticket_events]` and a block "GembaTicket events".
* Rendered on the server (the events are in your page's HTML) and cached (1–60 minutes).
* English, Bulgarian and Spanish; light, dark or the visitor's theme.
* Every buy link carries your partner code, so the sales you bring are attributed to you.

You need a free public key: sign in at dashboard.gembaticket.com, open "Partner & API keys", create a key and allow your site's domain. Test keys (gt_pub_test_…) show sample events only.

Shortcode attributes: `country`, `city`, `segment`, `genre`, `sub_genre`, `from`, `to`, `q`, `limit`, `lang`, `theme`. Example: `[gembaticket_events country="BG" city="varna" segment="music" limit="6"]`.

== External services ==

This plugin connects to the GembaTicket Catalog API (https://api.gembaticket.com) to load the events it shows. It sends your public key and the filters you set (country, city, category, dates, language, number of events) from your server when a page with the shortcode or block is rendered and the cache has expired. No data about your visitors is sent. The service is provided by GEMBA EOOD: API Terms of Use https://gembaticket.com/api-terms, Privacy Policy https://gembaticket.com/privacy. Event pictures are loaded by the visitor's browser from api.gembaticket.com, and the "Tickets" link opens gembaticket.com.

== Installation ==

1. Install and activate the plugin.
2. Settings → GembaTicket: paste your public key.
3. Add the "GembaTicket events" block or the `[gembaticket_events]` shortcode to a page.

== Frequently Asked Questions ==

= Nothing is shown =
Logged-in administrators see the reason (for example `origin_not_allowed`: allow this site's domain on the key, or `invalid_key`). Visitors see nothing.

= Does it set cookies? =
No.

== Changelog ==

= 1.0.0 =
* First release: shortcode, block, settings, server-side cache.

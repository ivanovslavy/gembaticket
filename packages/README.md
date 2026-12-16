# GembaTicket packages

Official clients of the GembaTicket Catalog API — guide: https://docs.gembaticket.com/sdks

| package | version | where | source |
|---|---|---|---|
| npm `gembaticket` (JavaScript, Node.js 20.19+ / 22.12+, Deno, Bun, browsers; no dependencies; Organizer API from 1.5.0) | 1.5.0 | https://www.npmjs.com/package/gembaticket | [`npm/`](npm) |
| PHP `gembaticket/sdk` (PHP 8.1 – 8.5; Organizer API from 1.5.0) | 1.5.0 | https://packagist.org/packages/gembaticket/sdk — `composer require gembaticket/sdk` | https://github.com/ivanovslavy/gembaticket-php |
| WordPress plugin **GembaTicket Events** (WordPress 6.0+, PHP 8.1+) | 1.4.0 | download https://gembaticket.com/downloads/gembaticket-events-1.4.0.zip ([SHA-256](https://gembaticket.com/downloads/gembaticket-events-1.4.0.zip.sha256)); latest: https://gembaticket.com/downloads/gembaticket-events.zip | [`wordpress/gembaticket-events`](wordpress/gembaticket-events) |

The plugin downloaded from gembaticket.com updates only from gembaticket.com (`Update URI`).

**Rule:** every change to the Catalog API is released in all three packages together (same version, changelog, tests),
and this README, the docs and the download are updated in the same step.

/* Wheel-Size live data.
   1. Deploy proxy/worker.js on Cloudflare (your API key goes in the Worker's secret, NEVER in this file).
   2. Paste the Worker address between the quotes, e.g. 'https://nazkar13-api.yourname.workers.dev'
   Leave it empty to keep using the built-in sample vehicle list. */
window.NK_API='https://nazkar13-api.mrtsosane-ee5.workers.dev';

/* Collection point shown at checkout. Fill in once confirmed, e.g. address:'12 Example Rd, Industria, Johannesburg', hours:'Mon-Fri 08:00-17:00' */
window.NK_STORE={name:'NazKar13 Performance Wheel & Tyre',address:'corner Flamingo and, 63 Flamingo Street, Zebra Ave, Lenasia, 1821',hours:'Mon-Fri 08:30-17:00'};
/* The same Worker address (window.NK_API above) now also saves orders and serves live stock from the admin site's database. */

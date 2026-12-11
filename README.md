# NazKar13 tyre store (Neon sunset theme, consolidated stylesheet)

Static front-end: home, size finder, vehicle finder, shop with promotions, expandable tyre cards (quantity, compare),
product pages, cart, demo checkout, stock import. Not the official NazKar13 site.
**Checkout is a demo: no payments are taken.**

## Files
```
index.html            page shell + SEO tags
css/styles.css        theme
js/app.js             products, pages, cart, stock import
js/config.js          Wheel-Size proxy address (optional)
stock.csv             your stock (edit or replace)
assets/               favicon + share image
images/               tyre photos (see images/README.md)
proxy/worker.js       Wheel-Size API proxy for Cloudflare (optional, keeps the API key private)
404.html robots.txt sitemap.xml .nojekyll .gitignore
```

## Deploy on GitHub Pages
Repo `MrKayJR/nazkar13-tyres` > Settings > Pages > Deploy from a branch > main / (root).
Live at https://mrkayjr.github.io/nazkar13-tyres/

## Update stock
`stock.csv` ships as a header-only template: add your tyres under the heading row (until then the site shows its built-in sample stock). Columns in this order (first row = headings):
`Item Code, Tyre Size, Tyre Description, Brand, Pricing, Promotional Pricing, Promotion Category`
The site reads it on every page load. A promo price must be lower than Pricing to show as a promotion.

## Live vehicle search (Wheel-Size)
Never put the API key in the website. Deploy `proxy/worker.js` as a Cloudflare Worker, add the key as a Secret named
`WHEELSIZE_KEY` and a variable `ALLOWED_ORIGIN` = https://mrkayjr.github.io, then paste the Worker address into `js/config.js`.

## Before launch
- [ ] Confirm WhatsApp number (currently the landline 011 028 8777), address, trading hours, returns policy
- [ ] Real stock in `stock.csv` and tyre photos in `images/`
- [ ] Real payment gateway (PayFast, Peach, Ozow, Yoco) before taking orders
- [ ] NazKar13's approval to use their name, brands and content

## Orders, admin and live stock
The store and the stand-alone admin site share one API (`proxy/worker.js`, Cloudflare Worker + D1 database). Orders and customers are saved there; stock edited in the admin shows on the store.
1. Cloudflare dashboard > Storage & Databases > D1 > create `nazkar13`, then paste `proxy/schema.sql` into its Console and run it.
2. Worker > Settings > Bindings > add a D1 binding named `DB` for that database.
3. Worker > Variables and Secrets: Secret `ADMIN_PASSWORD` (a long, unique password), Secret `WHEELSIZE_KEY`, Variable `ALLOWED_ORIGIN` = `https://mrkayjr.github.io` (store and admin on one account) or both site addresses separated by a comma.
4. Paste the Worker address into `js/config.js`, deploy the store, and host the admin folder as its own site.
5. Admin > Stock > upload your stock CSV and apply. Orders then appear in Admin > Orders.
Prices are always re-read from the database when an order is placed. Before taking real orders add HTTPS-only hosting, login rate limiting (Cloudflare rules), POPIA notices and a payment gateway.

### New-order alerts (email and/or WhatsApp)
Both are optional and never stop an order from being saved.
- **Email:** create a free Resend account, make an API key, then add Worker secret `RESEND_API_KEY` and variable `ALERT_EMAIL` (your address; several allowed, comma-separated). Until you verify your own domain in Resend, alerts can only go to the email you signed up with. After verifying, set `ALERT_FROM` e.g. `NazKar13 <orders@yourdomain.co.za>`.
- **WhatsApp:** CallMeBot is a free third-party service for messaging your own number. Follow its activation steps (callmebot.com/blog/free-api-whatsapp-messages), then add Worker secrets `CALLMEBOT_PHONE` (e.g. +27821234567) and `CALLMEBOT_KEY`.

### Upgrading an existing database (admin v2)
Run `proxy/migration-v2.sql` once in the D1 console (one statement at a time if needed), then redeploy the Worker. Quantities: a blank quantity means "not tracked"; once you enter a number, orders reduce it, cancelling an order puts it back, and tyres at 0 disappear from the store.

### Order tracking and customer confirmation email (v6)
- **Tracking:** customers open "Track order" and enter their reference and the email they ordered with. No database change is needed. Statuses come from the admin site (new, confirmed, ready, completed, cancelled).
- **Customer confirmation email:** sent automatically when `RESEND_API_KEY` and `ALERT_FROM` are both set, and `ALERT_FROM` must be an address on a domain you have verified in Resend (for example `NazKar13 <orders@yourdomain.co.za>`). Without that, Resend only delivers to your own address, so the customer email is skipped and your owner alert still works. Optional variable `STORE_URL` sets the address used in the tracking link; if empty the store's own address is used.

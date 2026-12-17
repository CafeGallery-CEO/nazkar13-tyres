// NazKar13 API (Cloudflare Worker + D1). Shared by the store and the admin site.
// Bindings: D1 database "DB" (run schema.sql). Secrets: WHEELSIZE_KEY, ADMIN_PASSWORD. Variable: ALLOWED_ORIGIN (comma-separated: store, admin).
// Public:  /api/makes /api/models /api/fitment (Wheel-Size) · GET /api/stock.csv · POST /api/orders
// Admin (Authorization: Bearer ADMIN_PASSWORD): GET /admin/orders · PATCH /admin/orders/:id · GET /admin/customers · GET|PUT /admin/stock
const BASE = 'https://api.wheel-size.com/v2';
const arr = d => (Array.isArray(d) ? d : d && Array.isArray(d.data) ? d.data : []);
const item = x => ({ s: x.slug || x.name, n: x.name || x.name_en || x.slug });
const cq = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const num = v => { const n = parseFloat(String(v ?? '').replace(/[^\d.]/g, '')); return n > 0 ? n : 0; };

const qv = v => (v === '' || v == null || isNaN(parseInt(v))) ? null : Math.max(0, parseInt(v)); // blank = quantity not tracked
// New-order alerts. Never blocks or fails the order: errors are ignored.
// Email via Resend: secret RESEND_API_KEY, variable ALERT_EMAIL (+ optional ALERT_FROM).
// WhatsApp via CallMeBot: secrets CALLMEBOT_PHONE (e.g. +27821234567) and CALLMEBOT_KEY.
async function notify(env, o) {
  const money = n => 'R' + Number(n).toFixed(2);
  const text = ['New NazKar13 order ' + o.ref, o.name + ' ' + o.sur, o.phone + ' · ' + o.email,
    o.method == 'deliver' ? 'Deliver to: ' + o.addr + ', ' + o.post : 'Collection',
    ...o.lines.map(l => l[2] + ' x ' + l[1] + ' (' + l[0] + ') ' + money(l[2] * l[3])), 'Total ' + money(o.total)].join('\n');
  const jobs = [];
  if (env.RESEND_API_KEY && env.ALERT_EMAIL) jobs.push(fetch('https://api.resend.com/emails', { method: 'POST',
    headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.ALERT_FROM || 'NazKar13 <onboarding@resend.dev>', to: env.ALERT_EMAIL.split(',').map(s => s.trim()), subject: 'New order ' + o.ref + ' · ' + money(o.total), text }) }));
  if (env.CALLMEBOT_PHONE && env.CALLMEBOT_KEY) jobs.push(fetch('https://api.callmebot.com/whatsapp.php?' + new URLSearchParams({ phone: env.CALLMEBOT_PHONE, text, apikey: env.CALLMEBOT_KEY })));
  // Confirmation email to the customer. Needs ALERT_FROM on a domain verified in Resend, otherwise it is skipped.
  if (env.RESEND_API_KEY && env.ALERT_FROM && o.email) {
    const track = o.origin ? '\n\nTrack your order any time: ' + o.origin.replace(/\/$/, '') + '/#track (use your reference and this email address).' : '';
    jobs.push(fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.ALERT_FROM, to: [o.email], reply_to: (env.ALERT_EMAIL || '').split(',')[0].trim() || undefined, subject: 'Your NazKar13 order ' + o.ref,
        text: 'Hi ' + o.name + ',\n\nThank you for your order with NazKar13. We have received it and will contact you to confirm stock and ' + (o.method == 'deliver' ? 'delivery' : 'collection') + '.\n\nOrder reference: ' + o.ref + '\n'
          + o.lines.map(l => l[2] + ' x ' + l[1] + '  ' + money(l[2] * l[3])).join('\n') + '\nTotal: ' + money(o.total) + '\n'
          + (o.method == 'deliver' ? 'Delivery to: ' + o.addr + ', ' + o.post : 'Collection from our store') + track + '\n\nNazKar13 Performance Wheel & Tyre' }) }));
  }
  await Promise.allSettled(jobs);
}

export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url), p = u.pathname, db = env.DB, org = req.headers.get('origin') || '';
    const allow = (env.ALLOWED_ORIGIN || '*').split(',').map(s => s.trim());
    const cors = { 'access-control-allow-origin': allow.includes('*') ? '*' : allow.includes(org) ? org : allow[0], vary: 'origin',
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'access-control-allow-headers': 'content-type, authorization' };
    const out = (b, s = 200, h = {}) => new Response(typeof b == 'string' ? b : JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json', ...cors, ...h } });
    if (req.method == 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      // ---- Wheel-Size (key stays here) ----
      if (/^\/api\/(makes|models|fitment)$/.test(p)) {
        if (!env.WHEELSIZE_KEY) return out({ error: 'WHEELSIZE_KEY secret is not set' }, 500);
        const q = k => u.searchParams.get(k);
        const call = async (path, params) => { const t = new URL(BASE + path);
          for (const [k, v] of Object.entries(params)) if (v) t.searchParams.set(k, v);
          t.searchParams.set('user_key', env.WHEELSIZE_KEY);
          const r = await fetch(t, { cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 86400, '300-599': 0 } } }); // errors are never cached
          if (!r.ok) throw new Error('upstream ' + r.status + ' ' + (await r.text()).replace(/user_key=[^&"\s]*/g, '').slice(0, 160)); return r.json(); };
        let REGION; // South Africa's Wheel-Size region code, looked up once
        const saRegion = async () => { if (REGION === undefined) { REGION = ''; try { const f = arr(await call('/regions/', {})).find(x => /south\s*africa/i.test(JSON.stringify(x))); if (f) REGION = f.slug || f.name || ''; } catch (e) {} } return REGION; };
        const withRegion = async (path, params) => { const rg = await saRegion(); if (rg) { try { const a = arr(await call(path, { ...params, region: rg })); if (a.length) return a; } catch (e) {} } return arr(await call(path, params)); };
        if (p == '/api/makes') return out({ makes: (await withRegion('/makes/', {})).map(item) });
        if (p == '/api/models') return out({ models: (await withRegion('/models/', { make: q('make') })).map(item) });
        // Factory sizes: Wheel-Size needs a region AND a year. Try South Africa first, then Europe and USA. No year chosen = newest model year.
        const sizes = new Set(); let usedYear = '', lastErr = null;
        for (const rg of [...new Set([await saRegion(), 'eudm', 'usdm'].filter(Boolean))]) {
          try {
            let y = q('year');
            if (!y) { const ys = arr(await call('/years/', { make: q('make'), model: q('model'), region: rg })).map(x => parseInt(x.slug || x.name || x)).filter(n => n > 1900); if (!ys.length) continue; y = String(Math.max(...ys)); }
            const txt = JSON.stringify(arr(await call('/search/by_model/', { make: q('make'), model: q('model'), year: y, region: rg })).map(v => v.wheels || []));
            for (const m of txt.matchAll(/(\d{3})\s*\/\s*(\d{2})\s*Z?R\s*(\d{2})/gi)) sizes.add(m[1] + '/' + m[2] + 'R' + m[3]);
            if (sizes.size) { usedYear = y; break; }
          } catch (e) { lastErr = e; }
        }
        if (!sizes.size && lastErr) throw lastErr;
        return out({ sizes: [...sizes], year: usedYear });
      }
      if (!db) return out({ error: 'D1 database "DB" is not bound' }, 500);
      // ---- Public: live stock + orders ----
      if (p == '/api/stock.csv') {
        const r = (await db.prepare('SELECT * FROM stock WHERE qty IS NULL OR qty>0 ORDER BY code').all()).results;
        return out(['Item Code,Tyre Size,Tyre Description,Brand,Pricing,Promotional Pricing,Promotion Category,Model',
          ...r.map(x => [x.code, x.size, x.descr, x.brand, x.price, x.promo || '', x.promo_cat || '', x.model || ''].map(cq).join(','))].join('\r\n'), 200, { 'content-type': 'text/csv' });
      }
      if (p == '/api/model-image' && req.method == 'GET') { // one photo per product model, shared by every size
        const r = await db.prepare('SELECT mime,data FROM model_images WHERE key=?').bind((u.searchParams.get('key') || '').toLowerCase()).first();
        if (!r) return new Response('not found', { status: 404, headers: cors });
        return new Response(Uint8Array.from(atob(r.data), c => c.charCodeAt(0)), { headers: { 'content-type': r.mime, 'cache-control': 'public, max-age=300', ...cors } });
      }
      if (p == '/api/track') { // customer order tracking: needs the reference AND the order email
        const ref = (u.searchParams.get('ref') || '').trim().toUpperCase(), em = (u.searchParams.get('email') || '').trim().toLowerCase();
        const o = await db.prepare('SELECT o.id,o.ref,o.status,o.method,o.total,o.created FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.ref=? AND c.email=?').bind(ref, em).first();
        if (!o) return out({ error: 'We could not find an order with that reference and email.' }, 404);
        const items = (await db.prepare('SELECT descr,qty,price FROM order_items WHERE order_id=?').bind(o.id).all()).results;
        return out({ ref: o.ref, status: o.status, method: o.method, total: o.total, created: o.created, items });
      }
      if (p == '/api/orders' && req.method == 'POST') {
        const b = await req.json(), c = b.customer || {}, t = (v, n) => String(v || '').trim().slice(0, n);
        const name = t(c.name, 80), sur = t(c.surname, 80), email = t(c.email, 120).toLowerCase(), phone = t(c.phone, 30);
        const items = (b.items || []).slice(0, 50), method = b.method == 'deliver' ? 'deliver' : 'collect';
        const addr = method == 'deliver' ? t(b.address, 200) : '', post = method == 'deliver' ? t(b.postal, 4) : '';
        if (!name || !sur || !/^\S+@\S+\.\S+$/.test(email) || !phone || !items.length) return out({ error: 'Missing customer details or items' }, 400);
        if (method == 'deliver' && (!addr || !/^\d{4}$/.test(post))) return out({ error: 'Delivery address and a 4-digit postal code are required' }, 400);
        const lines = []; let total = 0;
        for (const i of items) { // prices come from the database, never from the browser
          const qty = Math.max(1, Math.min(99, parseInt(i.qty) || 1));
          const s = await db.prepare('SELECT * FROM stock WHERE code=?').bind(String(i.code)).first();
          if (!s) return out({ error: 'Item ' + i.code + ' is no longer available' }, 409);
          if (s.qty != null && s.qty < qty) return out({ error: s.qty > 0 ? 'Only ' + s.qty + ' of ' + (s.descr || s.code) + ' left in stock' : (s.descr || s.code) + ' is out of stock' }, 409);
          const price = s.promo && s.promo < s.price ? s.promo : s.price; lines.push([s.code, s.descr || s.size, qty, price]); total += qty * price; }
        if (method == 'deliver') total += 150;
        const ref = 'NK' + Date.now().toString(36).toUpperCase();
        await db.prepare('INSERT INTO customers(name,surname,email,phone) VALUES(?,?,?,?) ON CONFLICT(email) DO UPDATE SET name=excluded.name,surname=excluded.surname,phone=excluded.phone').bind(name, sur, email, phone).run();
        const cu = await db.prepare('SELECT id FROM customers WHERE email=?').bind(email).first();
        const r = await db.prepare('INSERT INTO orders(ref,customer_id,method,address,postal,total) VALUES(?,?,?,?,?,?)').bind(ref, cu.id, method, addr, post, total).run();
        await db.batch([...lines.map(l => db.prepare('INSERT INTO order_items(order_id,code,descr,qty,price) VALUES(?,?,?,?,?)').bind(r.meta.last_row_id, ...l)),
          ...lines.map(l => db.prepare('UPDATE stock SET qty=MAX(qty-?,0) WHERE code=? AND qty IS NOT NULL').bind(l[2], l[0]))]); // stock goes down
        ctx.waitUntil(notify(env, { ref, name, sur, email, phone, method, addr, post, lines, total, origin: env.STORE_URL || org }));
        return out({ ref, total });
      }
      // ---- Admin ----
      if (p.startsWith('/admin/')) {
        const tk = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
        if (!env.ADMIN_PASSWORD || tk !== env.ADMIN_PASSWORD) return out({ error: 'Unauthorised' }, 401);
        if (p == '/admin/orders' && req.method == 'GET') {
          const o = (await db.prepare('SELECT o.*,c.name,c.surname,c.email,c.phone,c.notes AS cnotes FROM orders o JOIN customers c ON c.id=o.customer_id ORDER BY o.id DESC LIMIT 500').all()).results;
          const it = (await db.prepare('SELECT * FROM order_items').all()).results;
          return out({ orders: o.map(x => ({ ...x, items: it.filter(i => i.order_id == x.id) })) });
        }
        const m = p.match(/^\/admin\/orders\/(\d+)$/);
        if (m && req.method == 'PATCH') { // status and/or notes; cancelling returns stock, un-cancelling takes it again
          const b = await req.json(), cur = await db.prepare('SELECT status FROM orders WHERE id=?').bind(m[1]).first();
          if (!cur) return out({ error: 'Order not found' }, 404);
          if (b.notes !== undefined) await db.prepare('UPDATE orders SET notes=? WHERE id=?').bind(String(b.notes).slice(0, 1000), m[1]).run();
          if (b.status !== undefined) {
            if (!['new', 'confirmed', 'ready', 'completed', 'cancelled'].includes(b.status)) return out({ error: 'Bad status' }, 400);
            if (b.status !== cur.status) {
              const its = (await db.prepare('SELECT code,qty FROM order_items WHERE order_id=?').bind(m[1]).all()).results;
              const st = [db.prepare('UPDATE orders SET status=? WHERE id=?').bind(b.status, m[1])];
              if (b.status == 'cancelled') its.forEach(i => st.push(db.prepare('UPDATE stock SET qty=qty+? WHERE code=? AND qty IS NOT NULL').bind(i.qty, i.code)));
              else if (cur.status == 'cancelled') its.forEach(i => st.push(db.prepare('UPDATE stock SET qty=MAX(qty-?,0) WHERE code=? AND qty IS NOT NULL').bind(i.qty, i.code)));
              await db.batch(st);
            }
          }
          return out({ ok: true });
        }
        const mc = p.match(/^\/admin\/customers\/(\d+)$/);
        if (mc && req.method == 'PATCH') { await db.prepare('UPDATE customers SET notes=? WHERE id=?').bind(String((await req.json()).notes || '').slice(0, 1000), mc[1]).run(); return out({ ok: true }); }
        if (p == '/admin/customers') return out({ customers: (await db.prepare('SELECT c.*,COUNT(o.id) orders,COALESCE(SUM(o.total),0) spent FROM customers c LEFT JOIN orders o ON o.customer_id=c.id GROUP BY c.id ORDER BY c.id DESC').all()).results });
        if (p == '/admin/model-images' && req.method == 'GET') return out({ images: (await db.prepare('SELECT key,updated FROM model_images').all()).results });
        if (p == '/admin/model-image' && req.method == 'POST') { // body: { key, image: 'data:image/jpeg;base64,...' }
          const b = await req.json(), m = String(b.image || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+\/=]+)$/), key = String(b.key || '').toLowerCase();
          if (!/^[a-z0-9-]{1,160}$/.test(key) || !m) return out({ error: 'Send a JPEG, PNG or WebP image and a valid model key' }, 400);
          if (m[2].length > 900000) return out({ error: 'Image is too large. Use a smaller photo.' }, 413);
          await db.prepare("INSERT OR REPLACE INTO model_images(key,mime,data,updated) VALUES(?,?,?,datetime('now'))").bind(key, m[1], m[2]).run(); return out({ ok: true });
        }
        if (p == '/admin/model-image' && req.method == 'DELETE') { await db.prepare('DELETE FROM model_images WHERE key=?').bind((u.searchParams.get('key') || '').toLowerCase()).run(); return out({ ok: true }); }
        if (p == '/admin/stock' && req.method == 'GET') return out({ items: (await db.prepare('SELECT * FROM stock ORDER BY code').all()).results });
        if (p == '/admin/stock/item' && req.method == 'POST') { // add or edit one tyre
          const b = await req.json(), x = b.item || {};
          if (!x.code || !num(x.price)) return out({ error: 'Item code and a price are required' }, 400);
          const st = []; if (b.original && b.original !== x.code) st.push(db.prepare('DELETE FROM stock WHERE code=?').bind(String(b.original)));
          st.push(db.prepare('INSERT OR REPLACE INTO stock(code,size,descr,brand,price,promo,promo_cat,qty,model) VALUES(?,?,?,?,?,?,?,?,?)').bind(String(x.code), String(x.size || ''), String(x.descr || ''), String(x.brand || ''), num(x.price), num(x.promo), String(x.promo_cat || ''), qv(x.qty), String(x.model || '').trim().slice(0, 120)));
          await db.batch(st); return out({ ok: true });
        }
        if (p == '/admin/stock/item' && req.method == 'DELETE') { await db.prepare('DELETE FROM stock WHERE code=?').bind(u.searchParams.get('code') || '').run(); return out({ ok: true }); }
        if (p == '/admin/stock' && req.method == 'PUT') { // replaces the whole stock list
          const items = ((await req.json()).items || []).filter(x => x.code && num(x.price)), st = [db.prepare('DELETE FROM stock')];
          for (const x of items) st.push(db.prepare('INSERT OR REPLACE INTO stock(code,size,descr,brand,price,promo,promo_cat,qty,model) VALUES(?,?,?,?,?,?,?,?,?)').bind(String(x.code), String(x.size || ''), String(x.descr || ''), String(x.brand || ''), num(x.price), num(x.promo), String(x.promo_cat || ''), qv(x.qty), String(x.model || '').trim().slice(0, 120)));
          for (let i = 0; i < st.length; i += 100) await db.batch(st.slice(i, i + 100));
          return out({ count: items.length });
        }
      }
      return out({ error: 'not found' }, 404);
    } catch (e) { return out({ error: String(e.message || e) }, 502); }
  },
};

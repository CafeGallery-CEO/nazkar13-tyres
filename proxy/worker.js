// NazKar13 API (Cloudflare Worker + D1). Shared by the store and the admin site.
// Bindings: D1 database "DB" (run schema.sql). Secrets: WHEELSIZE_KEY, ADMIN_PASSWORD. Variable: ALLOWED_ORIGIN (comma-separated: store, admin).
// Public:  /api/makes /api/models /api/fitment (Wheel-Size) · GET /api/stock.csv · POST /api/orders
// Admin (Authorization: Bearer ADMIN_PASSWORD): GET /admin/orders · PATCH /admin/orders/:id · GET /admin/customers · GET|PUT /admin/stock
const BASE = 'https://api.wheel-size.com/v2';
const arr = d => (Array.isArray(d) ? d : d && Array.isArray(d.data) ? d.data : []);
const item = x => ({ s: x.slug || x.name, n: x.name || x.name_en || x.slug });
const cq = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const num = v => { const n = parseFloat(String(v ?? '').replace(/[^\d.]/g, '')); return n > 0 ? n : 0; };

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
  await Promise.allSettled(jobs);
}

export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url), p = u.pathname, db = env.DB, org = req.headers.get('origin') || '';
    const allow = (env.ALLOWED_ORIGIN || '*').split(',').map(s => s.trim());
    const cors = { 'access-control-allow-origin': allow.includes('*') ? '*' : allow.includes(org) ? org : allow[0], vary: 'origin',
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, OPTIONS', 'access-control-allow-headers': 'content-type, authorization' };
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
          const r = await fetch(t, { cf: { cacheTtl: 86400, cacheEverything: true } });
          if (!r.ok) throw new Error('upstream ' + r.status); return r.json(); };
        if (p == '/api/makes') return out({ makes: arr(await call('/makes/', {})).map(item) });
        if (p == '/api/models') return out({ models: arr(await call('/models/', { make: q('make') })).map(item) });
        const d = await call('/search/by_model/', { make: q('make'), model: q('model'), year: q('year') }), sizes = new Set();
        for (const v of arr(d)) for (const w of v.wheels || []) for (const ax of [w.front, w.rear]) {
          const m = ax && String(ax.tire || ax.tire_full || '').match(/(\d{3})\s*\/\s*(\d{2})\s*Z?R\s*(\d{2})/i);
          if (m) sizes.add(m[1] + '/' + m[2] + 'R' + m[3]); }
        return out({ sizes: [...sizes] });
      }
      if (!db) return out({ error: 'D1 database "DB" is not bound' }, 500);
      // ---- Public: live stock + orders ----
      if (p == '/api/stock.csv') {
        const r = (await db.prepare('SELECT * FROM stock ORDER BY code').all()).results;
        return out(['Item Code,Tyre Size,Tyre Description,Brand,Pricing,Promotional Pricing,Promotion Category',
          ...r.map(x => [x.code, x.size, x.descr, x.brand, x.price, x.promo || '', x.promo_cat || ''].map(cq).join(','))].join('\r\n'), 200, { 'content-type': 'text/csv' });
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
          const price = s.promo && s.promo < s.price ? s.promo : s.price; lines.push([s.code, s.descr || s.size, qty, price]); total += qty * price; }
        if (method == 'deliver') total += 150;
        const ref = 'NK' + Date.now().toString(36).toUpperCase();
        await db.prepare('INSERT INTO customers(name,surname,email,phone) VALUES(?,?,?,?) ON CONFLICT(email) DO UPDATE SET name=excluded.name,surname=excluded.surname,phone=excluded.phone').bind(name, sur, email, phone).run();
        const cu = await db.prepare('SELECT id FROM customers WHERE email=?').bind(email).first();
        const r = await db.prepare('INSERT INTO orders(ref,customer_id,method,address,postal,total) VALUES(?,?,?,?,?,?)').bind(ref, cu.id, method, addr, post, total).run();
        await db.batch(lines.map(l => db.prepare('INSERT INTO order_items(order_id,code,descr,qty,price) VALUES(?,?,?,?,?)').bind(r.meta.last_row_id, ...l)));
        ctx.waitUntil(notify(env, { ref, name, sur, email, phone, method, addr, post, lines, total }));
        return out({ ref, total });
      }
      // ---- Admin ----
      if (p.startsWith('/admin/')) {
        const tk = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
        if (!env.ADMIN_PASSWORD || tk !== env.ADMIN_PASSWORD) return out({ error: 'Unauthorised' }, 401);
        if (p == '/admin/orders' && req.method == 'GET') {
          const o = (await db.prepare('SELECT o.*,c.name,c.surname,c.email,c.phone FROM orders o JOIN customers c ON c.id=o.customer_id ORDER BY o.id DESC LIMIT 500').all()).results;
          const it = (await db.prepare('SELECT * FROM order_items').all()).results;
          return out({ orders: o.map(x => ({ ...x, items: it.filter(i => i.order_id == x.id) })) });
        }
        const m = p.match(/^\/admin\/orders\/(\d+)$/);
        if (m && req.method == 'PATCH') { const s = (await req.json()).status;
          if (!['new', 'confirmed', 'ready', 'completed', 'cancelled'].includes(s)) return out({ error: 'Bad status' }, 400);
          await db.prepare('UPDATE orders SET status=? WHERE id=?').bind(s, m[1]).run(); return out({ ok: true }); }
        if (p == '/admin/customers') return out({ customers: (await db.prepare('SELECT c.*,COUNT(o.id) orders,COALESCE(SUM(o.total),0) spent FROM customers c LEFT JOIN orders o ON o.customer_id=c.id GROUP BY c.id ORDER BY c.id DESC').all()).results });
        if (p == '/admin/stock' && req.method == 'GET') return out({ items: (await db.prepare('SELECT * FROM stock ORDER BY code').all()).results });
        if (p == '/admin/stock' && req.method == 'PUT') { // replaces the whole stock list
          const items = ((await req.json()).items || []).filter(x => x.code && num(x.price)), st = [db.prepare('DELETE FROM stock')];
          for (const x of items) st.push(db.prepare('INSERT OR REPLACE INTO stock VALUES(?,?,?,?,?,?,?)').bind(String(x.code), String(x.size || ''), String(x.descr || ''), String(x.brand || ''), num(x.price), num(x.promo), String(x.promo_cat || '')));
          for (let i = 0; i < st.length; i += 100) await db.batch(st.slice(i, i + 100));
          return out({ count: items.length });
        }
      }
      return out({ error: 'not found' }, 404);
    } catch (e) { return out({ error: String(e.message || e) }, 502); }
  },
};

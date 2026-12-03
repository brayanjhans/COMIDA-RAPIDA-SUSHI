// Tienda: horario y pausa, formas de pago, cupones, reportes y ayuda con contraseñas.
// storeRouter (público, /api/store) y storeAdminRouter (panel, /api/admin/store).
import { limiter, waitText } from './rateLimit.js';
import express from 'express';
import { pool } from './db.js';
import { dayRange } from './orderRules.js';
import { prepMinutes, STORES } from './deliveryRules.js';
import { ALLOWED_TIPS, DELIVERY_FEE } from './menu.js';
import {
  cleanCode,
  couponDiscount,
  DEFAULT_HOURS,
  normalizeCoupon,
  normalizeHours,
  PAYMENT_METHODS,
  limaDate,
  normalizeStockReset,
  resetDayAfterSave,
  scheduleSlots,
  shortName,
  stockResetDue,
  storeStatus,
} from './storeRules.js';
import { loyaltyInfo } from './loyaltyRules.js';
import { invalidateMenu } from './catalog.js';
import { createHash, randomBytes } from 'node:crypto';
import { indexMenu, loadMenu } from './catalog.js';
import { describeCombos, normalizeCombos } from './comboRules.js';

// (no se importa de tracking.js para no crear un ciclo accounts → store → tracking → accounts)
const sha256Hex = (s) => createHash('sha256').update(String(s)).digest('hex');
function newToken() {
  const token = randomBytes(16).toString('hex');
  return { token, hash: sha256Hex(token) };
}

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    console.error('Tienda:', err.message);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'No se pudo completar. Intenta de nuevo.' });
  }
};
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

// ------------------------------------------------------------
// Configuración (cache corto: la leen todos los pedidos)
// ------------------------------------------------------------
const DEFAULTS = {
  hours: DEFAULT_HOURS,
  paused: false,
  pauseMessage: '',
  payments: ['cash', 'yape', 'card'],
  yapeNumber: '',
  yapeName: '',
  whatsapp: '',
  combos: [], // menú del día y combos del Bufé (ver comboRules.js)
  lowStock: 5, // avisar al dueño cuando queden estas porciones o menos
  loyalty: true, // puntos de cliente frecuente
  stockReset: { on: false, time: '10:30' }, // llenar las bandejas cada día
  stockResetDay: '', // último día (Lima) en que se llenaron solas
  stockResetAt: null,
};
let cache = null;
let cacheAt = 0;

export async function getSettings({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cacheAt < 10_000) return cache;
  const [rows] = await pool.query('SELECT k, v FROM store_settings');
  // Cada valor se guarda como { value } (mysql2 ya entrega el JSON convertido)
  const read = (v) => {
    const o = typeof v === 'string' ? JSON.parse(v) : v;
    return o && typeof o === 'object' && 'value' in o ? o.value : o;
  };
  const saved = Object.fromEntries(rows.map((r) => [r.k, read(r.v)]));
  cache = { ...DEFAULTS, ...saved };
  cacheAt = Date.now();
  return cache;
}

async function saveSettings(patch) {
  for (const [k, v] of Object.entries(patch)) {
    await pool.execute('INSERT INTO store_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)', [k, JSON.stringify({ value: v })]);
  }
  cache = null;
  return getSettings({ fresh: true });
}

const onlyDigits = (s, max) => String(s || '').replace(/\D/g, '').slice(0, max);

/** Lo que ve el cliente: si está abierto, cómo pagar y a quién escribir. */
export async function publicStore() {
  const s = await getSettings();
  return {
    ...storeStatus(s),
    hours: s.hours,
    // Horas de hoy para programar el pedido (sirve también si ahora está cerrado y abre más tarde)
    slots: scheduleSlots(s),
    loyalty: s.loyalty !== false ? loyaltyInfo() : null,
    payments: s.payments.filter((p) => PAYMENT_METHODS[p]).map((id) => ({ id, label: PAYMENT_METHODS[id] })),
    yape: s.yapeNumber ? { number: s.yapeNumber, name: s.yapeName || '' } : null,
    whatsapp: s.whatsapp || '',
    // Locales para recoger (con su ubicación y tiempo de cocina) y costos del pedido
    stores: STORES.map((st) => ({
      id: st.name,
      name: st.name.replace(/^Poke Pal\s*—\s*/, '').replace(/\s*\(.*\)$/, ''),
      prepMinutes: prepMinutes(st.name),
      lat: st.lat,
      lng: st.lng,
    })),
    deliveryFee: DELIVERY_FEE,
    tips: ALLOWED_TIPS,
  };
}

// ------------------------------------------------------------
// Cupones
// ------------------------------------------------------------
const COUPON_COLS = `code, kind, value, min_subtotal AS minSubtotal, max_uses AS maxUses, uses, expires_at AS expiresAt, active`;

export async function findCoupon(code) {
  const c = cleanCode(code);
  if (!c) return null;
  const [[row]] = await pool.execute(`SELECT ${COUPON_COLS} FROM coupons WHERE code = ?`, [c]);
  return row ? { ...row, value: Number(row.value), minSubtotal: Number(row.minSubtotal), active: Boolean(row.active) } : null;
}

/** Aplica el cupón al pedido ya validado (el total lo recalcula el servidor). */
export async function applyCoupon(order, code) {
  if (!code) return { ok: true };
  const r = couponDiscount(await findCoupon(code), order.subtotal);
  if (!r.ok) return r;
  order.couponCode = cleanCode(code);
  order.discount = r.discount;
  order.total = Math.round((order.total - r.discount) * 100) / 100;
  return r;
}

// ------------------------------------------------------------
// Público: /api/store
// ------------------------------------------------------------
export const storeRouter = express.Router();

// Opiniones para la tienda: el promedio de todas y las que el dueño eligió mostrar
storeRouter.get('/reviews', wrap(async (req, res) => {
  res.set('Cache-Control', 'public, max-age=30');
  const [[agg]] = await pool.query(
    "SELECT AVG(rating) AS avg, COUNT(*) AS n FROM orders WHERE rating IS NOT NULL AND status <> 'cancelled' AND rated_at > NOW() - INTERVAL 365 DAY",
  );
  const [rows] = await pool.query(
    `SELECT customer_name AS name, rating, rating_comment AS comment, rated_at AS at, order_kind AS kind
       FROM orders WHERE review_public = 1 AND rating IS NOT NULL ORDER BY rated_at DESC LIMIT 12`,
  );
  res.json({
    rating: agg.n ? Math.round(Number(agg.avg) * 10) / 10 : null,
    count: Number(agg.n || 0),
    items: rows.map((r) => ({ name: shortName(r.name), stars: r.rating, comment: r.comment, at: r.at, kind: r.kind })),
  });
}));

storeRouter.get('/', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.json(await publicStore());
}));

// Revisa un cupón mientras el cliente lo escribe (el descuento real se calcula al hacer el pedido)
// Evita probar códigos al azar: 30 intentos cada 10 min por IP, sumando los de esta ruta y los
// de los pedidos que traen cupón (POST /api/orders también lo usa)
export const couponLimit = limiter({ max: 30, windowMs: 10 * 60_000 });
storeRouter.post('/coupon', express.json({ limit: '1kb' }), wrap(async (req, res) => {
  const lim = couponLimit.hit(req.ip);
  if (!lim.ok) return res.status(429).set('Retry-After', String(lim.retryAfter)).json({ error: `Demasiados intentos con cupones. ${waitText(lim.retryAfter)}` });
  const subtotal = Number(req.body?.subtotal) || 0;
  const r = couponDiscount(await findCoupon(req.body?.code), subtotal);
  res.status(r.ok ? 200 : 400).json(r.ok ? { code: cleanCode(req.body.code), discount: r.discount, label: r.label } : { error: r.error });
}));

// ------------------------------------------------------------
// Panel: /api/admin/store
// ------------------------------------------------------------
export const storeAdminRouter = express.Router();

storeAdminRouter.get('/settings', wrap(async (req, res) => {
  const s = await getSettings({ fresh: true });
  res.json({ ...s, status: storeStatus(s), paymentLabels: PAYMENT_METHODS });
}));

storeAdminRouter.put('/settings', wrap(async (req, res) => {
  const b = req.body || {};
  const patch = {};
  if ('hours' in b) {
    const h = normalizeHours(b.hours);
    if (!h.ok) throw bad(h.error);
    patch.hours = h.value;
  }
  if ('paused' in b) patch.paused = Boolean(b.paused);
  if ('pauseMessage' in b) patch.pauseMessage = String(b.pauseMessage || '').trim().slice(0, 140);
  if ('payments' in b) {
    const list = Array.isArray(b.payments) ? [...new Set(b.payments.filter((p) => PAYMENT_METHODS[p]))] : [];
    if (!list.length) throw bad('Deja al menos una forma de pago.');
    patch.payments = list;
  }
  if ('yapeNumber' in b) patch.yapeNumber = onlyDigits(b.yapeNumber, 9);
  if ('yapeName' in b) patch.yapeName = String(b.yapeName || '').trim().slice(0, 60);
  if ('whatsapp' in b) patch.whatsapp = onlyDigits(b.whatsapp, 15);
  if ('lowStock' in b) {
    const n = Number(b.lowStock);
    if (!Number.isInteger(n) || n < 0 || n > 99) throw bad('El aviso de stock va de 0 a 99 porciones.');
    patch.lowStock = n;
  }
  if ('loyalty' in b) patch.loyalty = Boolean(b.loyalty);
  if ('stockReset' in b) {
    const r = normalizeStockReset(b.stockReset);
    if (!r.ok) throw bad(r.error);
    patch.stockReset = r.value;
    const day = resetDayAfterSave(r.value);
    if (day) patch.stockResetDay = day; // ya pasó la hora hoy: empieza mañana
  }
  const s = await saveSettings(patch);
  res.json({ ...s, status: storeStatus(s), paymentLabels: PAYMENT_METHODS });
}));

// ------------------------------------------------------------
// Menú del día y combos
// ------------------------------------------------------------
storeAdminRouter.get('/combos', wrap(async (req, res) => {
  const index = indexMenu(await loadMenu());
  const s = await getSettings({ fresh: true });
  res.json({ combos: describeCombos(s.combos, index) });
}));

storeAdminRouter.put('/combos', wrap(async (req, res) => {
  const index = indexMenu(await loadMenu());
  const r = normalizeCombos(req.body?.combos, index);
  if (!r.ok) throw bad(r.error);
  const s = await saveSettings({ combos: r.value });
  res.json({ combos: describeCombos(s.combos, index) });
}));

// ------------------------------------------------------------
// Aviso de stock bajo: lo que se está acabando hoy
// ------------------------------------------------------------
storeAdminRouter.get('/stock-alerts', wrap(async (req, res) => {
  const s = await getSettings();
  const [rows] = await pool.execute(
    `SELECT i.id, i.name, i.image, i.stock_left AS stockLeft, i.stock_total AS stockTotal, c.name AS category
       FROM menu_items i JOIN menu_categories c ON c.id = i.category_id
      WHERE i.available = 1 AND i.stock_total IS NOT NULL AND i.stock_left <= ?
      ORDER BY i.stock_left, i.name`,
    [s.lowStock],
  );
  res.json({ threshold: s.lowStock, items: rows });
}));

storeAdminRouter.get('/coupons', wrap(async (req, res) => {
  const [rows] = await pool.query(`SELECT ${COUPON_COLS} FROM coupons ORDER BY active DESC, created_at DESC`);
  res.json(rows.map((r) => ({ ...r, value: Number(r.value), minSubtotal: Number(r.minSubtotal), active: Boolean(r.active) })));
}));

storeAdminRouter.post('/coupons', wrap(async (req, res) => {
  const c = normalizeCoupon(req.body || {});
  if (!c.ok) throw bad(c.error);
  const v = c.value;
  try {
    await pool.execute(
      'INSERT INTO coupons (code, kind, value, min_subtotal, max_uses, expires_at, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [v.code, v.kind, v.value, v.minSubtotal, v.maxUses, v.expiresAt, v.active ? 1 : 0],
    );
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw bad('Ya existe un cupón con ese código.', 409);
    throw err;
  }
  res.status(201).json(await findCoupon(v.code));
}));

storeAdminRouter.put('/coupons/:code/active', wrap(async (req, res) => {
  const [r] = await pool.execute('UPDATE coupons SET active = ? WHERE code = ?', [req.body?.active ? 1 : 0, cleanCode(req.params.code)]);
  if (!r.affectedRows) throw bad('Cupón no encontrado.', 404);
  res.json(await findCoupon(req.params.code));
}));

storeAdminRouter.delete('/coupons/:code', wrap(async (req, res) => {
  await pool.execute('DELETE FROM coupons WHERE code = ?', [cleanCode(req.params.code)]);
  res.json({ ok: true });
}));

// ------------------------------------------------------------
// Reportes: ventas entre dos fechas (sin pedidos cancelados)
// ------------------------------------------------------------
// Clientes con 2 o más pedidos que no piden hace este tiempo ("los extrañamos")
const LOST_DAYS = 21;
/** Pares de productos que más se piden en el mismo pedido. */
function topPairs(lines) {
  const byOrder = new Map();
  for (const l of lines) {
    if (!byOrder.has(l.o)) byOrder.set(l.o, new Set());
    byOrder.get(l.o).add(l.name);
  }
  const count = new Map();
  for (const names of byOrder.values()) {
    const list = [...names].sort().slice(0, 30);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const k = `${list[i]}|${list[j]}`;
        count.set(k, (count.get(k) || 0) + 1);
      }
    }
  }
  return [...count]
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([k, c]) => ({ a: k.split('|')[0], b: k.split('|')[1], orders: c }));
}
/** Notas para la cocina más repetidas ("sin cebolla", "arroz aparte"…), separadas por coma. */
function topNotes(lines) {
  const count = new Map();
  for (const l of lines) {
    if (!l.note) continue;
    const seen = new Set();
    for (const part of String(l.note).split(/[,;.]+|\s+y\s+/)) {
      const k = part.trim().toLowerCase();
      if (k.length < 3 || seen.has(k)) continue;
      seen.add(k);
      count.set(k, (count.get(k) || 0) + 1);
    }
  }
  return [...count]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([k, c]) => ({ note: k.charAt(0).toUpperCase() + k.slice(1), times: c }));
}

storeAdminRouter.get('/reports', wrap(async (req, res) => {
  const from = dayRange(req.query.from);
  const to = dayRange(req.query.to || req.query.from);
  if (!from || !to || to.end <= from.start) throw bad('Elige un rango de fechas válido.');
  if (to.end - from.start > 370 * 86_400_000) throw bad('El rango máximo es de un año.');
  const range = [from.start, to.end];
  const OK = "status <> 'cancelled' AND created_at >= ? AND created_at < ?";

  const [[totals]] = await pool.execute(
    `SELECT COUNT(*) AS orders, COALESCE(SUM(total), 0) AS sales, COALESCE(SUM(discount), 0) AS discounts,
            COALESCE(SUM(tip_amount), 0) AS tips, COALESCE(SUM(delivery_fee), 0) AS delivery,
            SUM(delivery_mode = 'delivery') AS deliveries, AVG(rating) AS rating, COUNT(rating) AS ratings
       FROM orders WHERE ${OK}`,
    range,
  );
  const [[cancel]] = await pool.execute(
    "SELECT COUNT(*) AS n FROM orders WHERE status = 'cancelled' AND created_at >= ? AND created_at < ?",
    range,
  );
  const [byDay] = await pool.execute(
    `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day, COUNT(*) AS orders, SUM(total) AS sales
       FROM orders WHERE ${OK} GROUP BY day ORDER BY day`,
    range,
  );
  const [byHour] = await pool.execute(`SELECT HOUR(created_at) AS hour, COUNT(*) AS orders FROM orders WHERE ${OK} GROUP BY hour ORDER BY hour`, range);
  const [byPayment] = await pool.execute(
    `SELECT payment_method AS method, COUNT(*) AS orders, SUM(total) AS sales FROM orders WHERE ${OK} GROUP BY method ORDER BY sales DESC`,
    range,
  );
  const [top] = await pool.execute(
    `SELECT i.item_name AS name, SUM(i.quantity) AS qty, SUM(i.quantity * i.unit_price) AS sales
       FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.status <> 'cancelled' AND o.created_at >= ? AND o.created_at < ? AND i.item_type NOT IN ('plate', 'base', 'garnish', 'combo')
      GROUP BY i.item_name ORDER BY qty DESC LIMIT 10`,
    range,
  );
  const [reviews] = await pool.execute(
    `SELECT order_number AS number, customer_name AS name, rating, rating_comment AS comment, rated_at AS at, review_public AS public
       FROM orders WHERE rating IS NOT NULL AND created_at >= ? AND created_at < ? ORDER BY rated_at DESC LIMIT 20`,
    range,
  );
  // Días de la semana (1 = domingo en MySQL)
  const [byWeekday] = await pool.execute(
    `SELECT DAYOFWEEK(created_at) AS wd, COUNT(*) AS orders, SUM(total) AS sales FROM orders WHERE ${OK} GROUP BY wd`,
    range,
  );
  const [combos] = await pool.execute(
    `SELECT i.item_name AS name, SUM(i.quantity) AS qty, SUM(i.quantity * i.unit_price) AS sales
       FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.status <> 'cancelled' AND o.created_at >= ? AND o.created_at < ? AND i.item_type = 'combo'
      GROUP BY i.item_name ORDER BY qty DESC LIMIT 8`,
    range,
  );
  // Lo que se pide junto (en el mismo pedido) y las notas más repetidas
  const [lines] = await pool.execute(
    `SELECT i.order_id AS o, i.item_name AS name, i.note
       FROM order_items i JOIN orders o ON o.id = i.order_id
      WHERE o.status <> 'cancelled' AND o.created_at >= ? AND o.created_at < ?
        AND (i.item_type IN ('portion', 'extra', 'ingredient', 'drink', 'side') OR i.note IS NOT NULL)
      LIMIT 50000`,
    range,
  );
  const [lost] = await pool.query(
    `SELECT c.name, c.phone, COUNT(o.id) AS orders, SUM(o.total) AS spent, MAX(o.created_at) AS last
       FROM customers c JOIN orders o ON o.customer_id = c.id AND o.status <> 'cancelled'
      GROUP BY c.id HAVING orders >= 2 AND last < NOW() - INTERVAL ${LOST_DAYS} DAY
      ORDER BY orders DESC, last DESC LIMIT 10`,
  );
  const [[pts]] = await pool.execute(
    `SELECT COALESCE(SUM(points_used), 0) AS used, COALESCE(SUM(points_value), 0) AS value,
            COALESCE(SUM(points_earned * points_awarded), 0) AS earned
       FROM orders WHERE ${OK}`,
    range,
  );
  const n = (v) => Number(v || 0);
  res.json({
    byWeekday: byWeekday.map((r) => ({ day: n(r.wd), orders: n(r.orders), sales: n(r.sales) })),
    combos: combos.map((r) => ({ name: r.name, qty: n(r.qty), sales: n(r.sales) })),
    pairs: topPairs(lines),
    notes: topNotes(lines),
    lost: lost.map((r) => ({ name: r.name, phone: r.phone, orders: n(r.orders), spent: n(r.spent), last: r.last })),
    lostDays: LOST_DAYS,
    points: { used: n(pts.used), value: n(pts.value), earned: n(pts.earned) },
    from: req.query.from,
    to: req.query.to || req.query.from,
    totals: {
      orders: n(totals.orders),
      sales: n(totals.sales),
      avgTicket: totals.orders ? n(totals.sales) / n(totals.orders) : 0,
      discounts: n(totals.discounts),
      tips: n(totals.tips),
      delivery: n(totals.delivery),
      deliveries: n(totals.deliveries),
      cancelled: n(cancel.n),
      rating: totals.rating == null ? null : Math.round(Number(totals.rating) * 10) / 10,
      ratings: n(totals.ratings),
    },
    byDay: byDay.map((r) => ({ day: r.day, orders: n(r.orders), sales: n(r.sales) })),
    byHour: byHour.map((r) => ({ hour: n(r.hour), orders: n(r.orders) })),
    byPayment: byPayment.map((r) => ({ method: r.method, label: PAYMENT_METHODS[r.method] || r.method, orders: n(r.orders), sales: n(r.sales) })),
    top: top.map((r) => ({ name: r.name, qty: n(r.qty), sales: n(r.sales) })),
    reviews: reviews.map((v) => ({ ...v, public: Boolean(v.public) })),
  });
}));

// El dueño elige qué opiniones se ven en la tienda (solo las que tienen comentario)
storeAdminRouter.put('/reviews/:number', wrap(async (req, res) => {
  const show = Boolean(req.body?.public);
  const [r] = await pool.execute(
    "UPDATE orders SET review_public = ?, updated_at = updated_at WHERE order_number = ? AND rating IS NOT NULL AND rating_comment IS NOT NULL AND rating_comment <> ''",
    [show ? 1 : 0, String(req.params.number)],
  );
  if (!r.affectedRows) throw bad('Esa opinión no existe o no tiene comentario.', 404);
  res.json({ ok: true, public: show });
}));

// ------------------------------------------------------------
// Clientes: buscar y crear un enlace para cambiar la contraseña (se manda por WhatsApp)
// ------------------------------------------------------------
storeAdminRouter.get('/customers', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 40);
  if (q.length < 2) return res.json([]);
  const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
  const [rows] = await pool.execute(
    `SELECT c.id, c.username, c.name, c.phone, c.points, c.created_at AS createdAt,
            (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id) AS orders
       FROM customers c WHERE c.username LIKE ? OR c.name LIKE ? OR c.phone LIKE ? ORDER BY c.name LIMIT 20`,
    [like, like, like],
  );
  res.json(rows.map((r) => ({ ...r, orders: Number(r.orders) })));
}));

export const RESET_MINUTES = 60;
storeAdminRouter.post('/customers/:id/reset', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [[c]] = await pool.execute('SELECT id, username, name, phone FROM customers WHERE id = ?', [id]);
  if (!c) throw bad('Cliente no encontrado.', 404);
  const { token, hash } = newToken();
  await pool.execute('DELETE FROM customer_resets WHERE customer_id = ? OR expires_at < NOW()', [id]);
  await pool.execute(`INSERT INTO customer_resets (token_hash, customer_id, expires_at) VALUES (?, ?, NOW() + INTERVAL ${RESET_MINUTES} MINUTE)`, [hash, id]);
  // El navegador del dueño arma el enlace completo con su dominio
  res.json({ path: `/#clave=${token}`, minutes: RESET_MINUTES, customer: c });
}));

/** Cliente: cambia su contraseña con el enlace. Devuelve el id del cliente o lanza error. */
export async function useResetToken(token, conn = pool) {
  if (!/^[a-f0-9]{32}$/.test(String(token || ''))) throw bad('Este enlace no es válido.');
  const [[row]] = await conn.execute('SELECT customer_id AS id FROM customer_resets WHERE token_hash = ? AND expires_at > NOW()', [sha256Hex(token)]);
  if (!row) throw bad('Este enlace ya venció. Pide uno nuevo al local.');
  return row.id;
}

// ------------------------------------------------------------
// Llenar las bandejas: cada producto con stock vuelve a su cantidad del día
// ------------------------------------------------------------
export async function resetStock() {
  const [r] = await pool.execute('UPDATE menu_items SET stock_left = stock_total WHERE stock_total IS NOT NULL AND (stock_left IS NULL OR stock_left <> stock_total)');
  invalidateMenu();
  return r.affectedRows;
}
/** Lo llama el servidor cada minuto: llena una vez al día, a la hora elegida. */
export async function maybeResetStock(now = new Date()) {
  const s = await getSettings({ fresh: true });
  if (!stockResetDue(s, now)) return 0;
  const n = await resetStock();
  await saveSettings({ stockResetDay: limaDate(now), stockResetAt: now.toISOString() });
  console.log(`Bandejas llenas para el día (${n} productos).`);
  return n;
}
storeAdminRouter.post('/stock-reset', wrap(async (req, res) => {
  const n = await resetStock();
  await saveSettings({ stockResetAt: new Date().toISOString() });
  res.json({ ok: true, refilled: n });
}));

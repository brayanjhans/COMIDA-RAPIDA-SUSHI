// Seguimiento de pedidos: el cliente ve el estado (y, si es delivery, dónde va su pedido en el mapa)
// y el repartidor comparte su ubicación desde su celular con un enlace privado.
import express from 'express';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { customerFromRequest } from './accounts.js';
import { pool, settlePoints } from './db.js';
import { cleanPoint, nearestStore, readyAt, STORES } from './deliveryRules.js';
import { route } from './routing.js';
import { normalizeRating, PAYMENT_METHODS } from './storeRules.js';
import { indexMenu, loadMenu } from './catalog.js';
import { rebuildCart } from './repeatRules.js';
import { getSettings } from './store.js';

export const sha256Hex = (s) => createHash('sha256').update(String(s)).digest('hex');
const safeEqualHex = (a, b) =>
  typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

/** Código privado nuevo: se entrega una sola vez y en la base queda solo su hash. */
export function newToken() {
  const token = randomBytes(16).toString('hex');
  return { token, hash: sha256Hex(token) };
}

const NUMBER_RE = /^PP-\d{1,9}$/;
const COURIER_FRESH_MIN = 15; // una posición más vieja que esto ya no se muestra
const notFound = (res) => res.status(404).json({ error: 'Pedido no encontrado.' });
const num = (v) => (v == null ? null : Number(v));

const ORDER_COLUMNS = `id, order_number AS number, status, delivery_mode AS deliveryMode, location, address_ref AS addressRef,
  dest_lat AS destLat, dest_lng AS destLng, total, delivery_fee AS deliveryFee, customer_id AS customerId,
  customer_name AS name, customer_phone AS phone, track_hash AS trackHash, courier_hash AS courierHash,
  courier_lat AS courierLat, courier_lng AS courierLng, courier_at AS courierAt, courier_name AS courierName, payment_method AS paymentMethod, discount, rating, scheduled_for AS scheduledFor, created_at AS createdAt, updated_at AS updatedAt`;

async function findOrder(number) {
  if (!NUMBER_RE.test(number)) return null;
  const [[o]] = await pool.execute(`SELECT ${ORDER_COLUMNS} FROM orders WHERE order_number = ?`, [number]);
  return o || null;
}

/** Datos del mapa: destino, local de origen y repartidor (solo si su posición es reciente). */
function mapData(o) {
  const dest = o.destLat == null ? null : { lat: num(o.destLat), lng: num(o.destLng) };
  const store =
    o.deliveryMode === 'pickup'
      ? STORES.find((s) => s.name === o.location) || null
      : dest
        ? nearestStore(dest).store
        : STORES[0];
  const fresh = o.courierAt && Date.now() - new Date(o.courierAt).getTime() < COURIER_FRESH_MIN * 60_000;
  const courier =
    o.deliveryMode === 'delivery' && o.status === 'ready' && fresh && o.courierLat != null
      ? { lat: num(o.courierLat), lng: num(o.courierLng), at: o.courierAt }
      : null;
  return { dest, store: store && { name: store.name, lat: store.lat, lng: store.lng }, courier };
}

/**
 * Estilo Uber: hora estimada y ruta por las calles.
 * - En cocina: hora en que estará listo (+ el viaje si es delivery).
 * - En camino: ruta desde el repartidor (o desde el local) hasta la casa y minutos que faltan.
 */
async function etaData(o, m) {
  const now = Date.now();
  if (o.status === 'pending' || o.status === 'preparing') {
    // Programado: la hora la eligió el cliente (listo para recoger o en su puerta a esa hora)
    if (o.scheduledFor && new Date(o.scheduledFor).getTime() > now) {
      const at = new Date(o.scheduledFor);
      if (o.deliveryMode === 'pickup' || !m.dest || !m.store) return { eta: { kind: 'ready', at, scheduled: true } };
      const r = await route(m.store, m.dest);
      return { eta: { kind: 'arrive', at, scheduled: true, km: round1(r.km) }, route: r.coords };
    }
    const ready = readyAt(o.createdAt, o.deliveryMode === 'pickup' ? o.location : m.store?.name, now);
    if (o.deliveryMode === 'pickup' || !m.dest || !m.store) return { eta: { kind: 'ready', at: ready } };
    const r = await route(m.store, m.dest);
    return { eta: { kind: 'arrive', at: new Date(ready.getTime() + r.minutes * 60_000), km: round1(r.km) }, route: r.coords };
  }
  if (o.status === 'ready' && o.deliveryMode === 'delivery' && m.dest) {
    const from = m.courier || m.store;
    if (!from) return {};
    const r = await route(from, m.dest);
    const minutes = Math.max(1, Math.round(r.minutes));
    return {
      eta: { kind: 'arrive', at: new Date(now + minutes * 60_000), minutes, km: round1(r.km), live: Boolean(m.courier) },
      route: r.coords,
    };
  }
  return {};
}
const round1 = (n) => Math.round(n * 10) / 10;

const wrap = (fn) => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    await fn(req, res);
  } catch (err) {
    console.error('Seguimiento:', err.message);
    res.status(503).json({ error: 'No se pudo consultar el pedido. Intenta de nuevo.' });
  }
};

// ------------------------------------------------------------
// Cliente: GET /api/orders/PP-2489/track (cabecera X-Track-Token o su sesión de cliente)
// Responde 404 igual si el pedido no existe o el código no coincide, para no revelar qué pedidos hay.
// ------------------------------------------------------------
export const trackRouter = express.Router();

trackRouter.get('/:number/track', wrap(async (req, res) => {
  const o = await findOrder(String(req.params.number));
  if (!o) return notFound(res);
  const token = String(req.get('x-track-token') || '');
  let allowed = Boolean(token && safeEqualHex(sha256Hex(token), o.trackHash));
  if (!allowed && o.customerId) allowed = (await customerFromRequest(req).catch(() => null))?.id === o.customerId;
  if (!allowed) return notFound(res);
  const m = mapData(o);
  res.json({
    number: o.number,
    status: o.status,
    deliveryMode: o.deliveryMode,
    location: o.location,
    addressRef: o.addressRef,
    total: Number(o.total),
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    courierName: o.deliveryMode === 'delivery' ? o.courierName || null : null,
    payment: PAYMENT_METHODS[o.paymentMethod] || null,
    discount: Number(o.discount || 0),
    rating: o.rating ?? null,
    scheduledFor: o.scheduledFor || null,
    ...m,
    ...(await etaData(o, m)),
  });
}));

// "Pedir de nuevo": el mismo pedido, revisado con la carta y el stock de hoy
trackRouter.get('/:number/repeat', wrap(async (req, res) => {
  const o = await findOrder(String(req.params.number));
  if (!o) return notFound(res);
  const token = String(req.get('x-track-token') || '');
  let allowed = Boolean(token && safeEqualHex(sha256Hex(token), o.trackHash));
  if (!allowed && o.customerId) allowed = (await customerFromRequest(req).catch(() => null))?.id === o.customerId;
  if (!allowed) return notFound(res);
  const [[row]] = await pool.execute('SELECT cart_json AS cart FROM orders WHERE id = ?', [o.id]);
  if (!row?.cart) return res.status(404).json({ error: 'Ese pedido es antiguo y no se puede repetir automáticamente.' });
  const index = indexMenu(await loadMenu());
  const cart = rebuildCart(row.cart, index, (await getSettings()).combos || []);
  if (!cart.dishes.length && !cart.loose.length) return res.status(409).json({ error: 'Nada de ese pedido está disponible hoy.', ...cart });
  res.json({ number: o.number, ...cart });
}));

// Calificación: una sola vez y solo cuando el pedido ya llegó
trackRouter.post('/:number/rate', express.json({ limit: '2kb' }), wrap(async (req, res) => {
  const o = await findOrder(String(req.params.number));
  if (!o) return notFound(res);
  const token = String(req.get('x-track-token') || '');
  let allowed = Boolean(token && safeEqualHex(sha256Hex(token), o.trackHash));
  if (!allowed && o.customerId) allowed = (await customerFromRequest(req).catch(() => null))?.id === o.customerId;
  if (!allowed) return notFound(res);
  if (o.status !== 'delivered') return res.status(409).json({ error: 'Podrás calificar cuando recibas tu pedido.' });
  const r = normalizeRating(req.body);
  if (!r.ok) return res.status(400).json({ error: r.error });
  const [u] = await pool.execute(
    'UPDATE orders SET rating = ?, rating_comment = ?, rated_at = NOW(), updated_at = updated_at WHERE id = ? AND rating IS NULL',
    [r.value.stars, r.value.comment, o.id],
  );
  if (!u.affectedRows) return res.status(409).json({ error: 'Ya calificaste este pedido. ¡Gracias!' });
  res.json({ ok: true, rating: r.value.stars });
}));

// ------------------------------------------------------------
// Repartidor: enlace /repartidor.html#PP-2489.<código> (lo genera el dueño en el panel)
// ------------------------------------------------------------
export const courierRouter = express.Router();

async function courierOrder(req, res) {
  const o = await findOrder(String(req.params.number));
  const token = String(req.get('x-courier-token') || '');
  if (!o || !token || !safeEqualHex(sha256Hex(token), o.courierHash)) {
    notFound(res);
    return null;
  }
  return o;
}

courierRouter.get('/:number', wrap(async (req, res) => {
  const o = await courierOrder(req, res);
  if (!o) return;
  const [items] = await pool.execute('SELECT item_name AS name, quantity, item_type AS type FROM order_items WHERE order_id = ? ORDER BY id', [o.id]);
  res.json({
    number: o.number,
    status: o.status,
    name: o.name,
    phone: o.phone,
    location: o.location,
    addressRef: o.addressRef,
    total: Number(o.total),
    courierName: o.courierName,
    items,
    ...mapData({ ...o, courierAt: null }),
  });
}));

courierRouter.post('/:number/location', express.json({ limit: '1kb' }), wrap(async (req, res) => {
  const o = await courierOrder(req, res);
  if (!o) return;
  if (o.status !== 'ready') {
    return res.status(409).json({
      error: o.status === 'delivered' ? 'Este pedido ya se entregó.' : o.status === 'cancelled' ? 'Este pedido se canceló.' : 'El pedido aún no está listo para salir.',
      status: o.status,
    });
  }
  const p = cleanPoint(req.body?.lat, req.body?.lng);
  if (!p) return res.status(400).json({ error: 'Ubicación no válida.' });
  // Nombre del repartidor (lo ve el cliente: "Carlos va en camino")
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
  if (name && name !== o.courierName) {
    await pool.execute('UPDATE orders SET courier_name = ?, updated_at = updated_at WHERE id = ?', [name, o.id]);
  }
  // updated_at = updated_at: mover al repartidor no cuenta como "cambio del pedido" para el panel
  await pool.execute(
    `UPDATE orders SET courier_lat = ?, courier_lng = ?, courier_at = NOW(), updated_at = updated_at
      WHERE id = ? AND (courier_at IS NULL OR courier_at < NOW() - INTERVAL 2 SECOND)`,
    [p.lat, p.lng, o.id],
  );
  res.json({ ok: true });
}));

courierRouter.post('/:number/delivered', wrap(async (req, res) => {
  const o = await courierOrder(req, res);
  if (!o) return;
  const [r] = await pool.execute("UPDATE orders SET status = 'delivered' WHERE id = ? AND status = 'ready'", [o.id]);
  if (!r.affectedRows) return res.status(409).json({ error: 'Este pedido no está en camino.', status: o.status });
  await settlePoints(pool, o.id, 'ready', 'delivered'); // el cliente gana sus puntos
  res.json({ ok: true, status: 'delivered' });
}));

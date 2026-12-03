// Pedidos en el panel del dueño: lista del día, cambio de estado y cancelación (devuelve el stock).
import express from 'express';
import { invalidateMenu } from './catalog.js';
import { pool, settlePoints } from './db.js';
import { canMove, dayRange, STATUSES, summarize } from './orderRules.js';
import { newToken } from './tracking.js';

export const adminOrdersRouter = express.Router();

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (!err.status) console.error('Admin pedidos:', err.message);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'No se pudo cargar. Intenta de nuevo.' });
  }
};
const fail = (status, message) => Object.assign(new Error(message), { status });
const parseDishes = (v) => String(v || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);

/**
 * GET /api/admin/orders?date=YYYY-MM-DD&v=<versión>
 * Si se manda la versión que el panel ya tiene y nada cambió, responde { unchanged: true }
 * sin leer las líneas de los pedidos (el panel pregunta cada pocos segundos).
 */
adminOrdersRouter.get('/', wrap(async (req, res) => {
  const range = dayRange(req.query.date);
  if (!range) throw fail(400, 'Fecha no válida.');
  const { start, end } = range;

  const [[ver]] = await pool.execute(
    'SELECT COUNT(*) AS n, MAX(id) AS lastId, MAX(updated_at) AS changed FROM orders WHERE created_at >= ? AND created_at < ?',
    [start, end],
  );
  const version = `${ver.n}.${ver.lastId || 0}.${ver.changed ? new Date(ver.changed).getTime() : 0}`;
  if (req.query.v && req.query.v === version) return res.json({ unchanged: true, version });

  const [rows] = await pool.execute(
    `SELECT o.id, o.order_number AS number, o.order_kind AS kind, o.status, o.customer_name AS name,
            o.customer_phone AS phone, o.delivery_mode AS deliveryMode, o.location, o.address_ref AS addressRef,
            o.dest_lat AS destLat, o.dest_lng AS destLng, o.courier_at AS courierAt, o.subtotal,
            o.delivery_fee AS deliveryFee, o.tip_amount AS tip, o.payment_method AS paymentMethod, o.coupon_code AS couponCode,
            o.discount, o.points_used AS pointsUsed, o.points_value AS pointsValue, o.rating, o.rating_comment AS ratingComment, o.ready_dishes AS readyDishes, o.total, o.scheduled_for AS scheduledFor, o.created_at AS createdAt,
            o.updated_at AS updatedAt, c.username
       FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
      WHERE o.created_at >= ? AND o.created_at < ?
      ORDER BY o.id DESC`,
    [start, end],
  );
  const byId = new Map(rows.map((o) => [o.id, { ...o, items: [] }]));
  if (byId.size) {
    const [items] = await pool.query(
      'SELECT order_id AS orderId, dish, item_type AS type, item_name AS name, unit_price AS unitPrice, quantity, note FROM order_items WHERE order_id IN (?) ORDER BY id',
      [[...byId.keys()]],
    );
    for (const it of items) byId.get(it.orderId)?.items.push({ dish: it.dish, type: it.type, name: it.name, unitPrice: Number(it.unitPrice), quantity: it.quantity, note: it.note || null });
  }
  const orders = [...byId.values()].map((o) => ({
    ...o,
    subtotal: Number(o.subtotal),
    deliveryFee: Number(o.deliveryFee),
    tip: Number(o.tip),
    total: Number(o.total),
    destLat: o.destLat == null ? null : Number(o.destLat),
    destLng: o.destLng == null ? null : Number(o.destLng),
    readyDishes: parseDishes(o.readyDishes),
  }));
  res.json({ version, lastId: ver.lastId || 0, orders, summary: summarize(orders) });
}));

/** PUT /api/admin/orders/:id/status { status, from } — "from" evita pisar un cambio hecho en otra pestaña. */
adminOrdersRouter.put('/:id/status', express.json({ limit: '1kb' }), wrap(async (req, res) => {
  const id = Number(req.params.id);
  const to = req.body?.status;
  if (!Number.isInteger(id) || id < 1) throw fail(404, 'Pedido no encontrado.');
  if (!STATUSES.includes(to)) throw fail(400, 'Estado no válido.');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[order]] = await conn.execute('SELECT id, order_number AS number, status FROM orders WHERE id = ? FOR UPDATE', [id]);
    if (!order) throw fail(404, 'Pedido no encontrado.');
    if (req.body?.from && req.body.from !== order.status) {
      throw fail(409, `El pedido ${order.number} ya cambió en otra pantalla. Se actualizó la lista.`);
    }
    if (!canMove(order.status, to)) throw fail(400, `El pedido ${order.number} no puede pasar a ese estado.`);
    // Con varios platos, "listo" solo cuando la cocina marcó todos
    if (to === 'ready') {
      const [ds] = await conn.execute('SELECT DISTINCT dish FROM order_items WHERE order_id = ? AND dish IS NOT NULL', [id]);
      const [[r]] = await conn.execute('SELECT ready_dishes AS v FROM orders WHERE id = ?', [id]);
      const done = new Set(parseDishes(r?.v));
      const missing = ds.filter((d) => !done.has(d.dish)).length;
      if (ds.length > 1 && missing) throw fail(409, `Faltan ${missing} plato${missing > 1 ? 's' : ''} por marcar como listo.`);
    }

    await conn.execute('UPDATE orders SET status = ? WHERE id = ?', [to, id]);
    await settlePoints(conn, id, order.status, to); // puntos del cliente frecuente

    // Cancelar devuelve las porciones y extras a las bandejas (sin pasar de las del día)
    let restored = 0;
    if (to === 'cancelled') {
      const [items] = await conn.execute(
        "SELECT item_id AS itemId, SUM(quantity) AS qty FROM order_items WHERE order_id = ? AND item_type IN ('portion', 'extra') GROUP BY item_id",
        [id],
      );
      for (const it of items) {
        const [r] = await conn.execute(
          'UPDATE menu_items SET stock_left = LEAST(stock_left + ?, stock_total) WHERE id = ? AND stock_left IS NOT NULL',
          [Number(it.qty), it.itemId],
        );
        restored += r.affectedRows;
      }
    }
    await conn.commit();
    if (restored) invalidateMenu();
    res.json({ ok: true, id, status: to, restored });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

/** PUT /api/admin/orders/:id/dish { dish, ready } — la cocina marca cada plato cuando lo termina. */
adminOrdersRouter.put('/:id/dish', express.json({ limit: '1kb' }), wrap(async (req, res) => {
  const id = Number(req.params.id) || 0;
  const dish = Number(req.body?.dish);
  if (!Number.isInteger(dish) || dish < 1 || dish > 50) throw fail(400, 'Plato no válido.');
  const [[o]] = await pool.execute('SELECT status, ready_dishes AS v FROM orders WHERE id = ?', [id]);
  if (!o) throw fail(404, 'Pedido no encontrado.');
  if (o.status === 'delivered' || o.status === 'cancelled') throw fail(400, 'Este pedido ya está cerrado.');
  const set = new Set(parseDishes(o.v));
  if (req.body.ready) set.add(dish);
  else set.delete(dish);
  const v = [...set].sort((a, b) => a - b).join(',') || null;
  await pool.execute('UPDATE orders SET ready_dishes = ? WHERE id = ?', [v, id]);
  res.json({ ok: true, readyDishes: [...set] });
}));

/** POST /api/admin/orders/:id/courier — enlace nuevo para el repartidor (el anterior deja de servir). */
adminOrdersRouter.post('/:id/courier', wrap(async (req, res) => {
  const [[o]] = await pool.execute('SELECT id, order_number AS number, status, delivery_mode AS deliveryMode FROM orders WHERE id = ?', [
    Number(req.params.id) || 0,
  ]);
  if (!o) throw fail(404, 'Pedido no encontrado.');
  if (o.deliveryMode !== 'delivery') throw fail(400, 'Este pedido es para recoger en el local.');
  if (o.status === 'delivered' || o.status === 'cancelled') throw fail(400, 'Este pedido ya está cerrado.');
  const { token, hash } = newToken();
  await pool.execute('UPDATE orders SET courier_hash = ?, updated_at = updated_at WHERE id = ?', [hash, o.id]);
  res.json({ path: `/repartidor.html#${o.number}.${token}` });
}));

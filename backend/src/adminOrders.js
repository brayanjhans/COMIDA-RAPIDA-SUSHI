// Pedidos en el panel del dueño: lista del día, cambio de estado y cancelación (devuelve el stock).
import express from 'express';
import { invalidateMenu } from './catalog.js';
import { pool } from './db.js';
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
            o.delivery_fee AS deliveryFee, o.tip_amount AS tip, o.total, o.created_at AS createdAt,
            o.updated_at AS updatedAt, c.username
       FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
      WHERE o.created_at >= ? AND o.created_at < ?
      ORDER BY o.id DESC`,
    [start, end],
  );
  const byId = new Map(rows.map((o) => [o.id, { ...o, items: [] }]));
  if (byId.size) {
    const [items] = await pool.query(
      'SELECT order_id AS orderId, item_type AS type, item_name AS name, unit_price AS unitPrice, quantity FROM order_items WHERE order_id IN (?) ORDER BY id',
      [[...byId.keys()]],
    );
    for (const it of items) byId.get(it.orderId)?.items.push({ type: it.type, name: it.name, unitPrice: Number(it.unitPrice), quantity: it.quantity });
  }
  const orders = [...byId.values()].map((o) => ({
    ...o,
    subtotal: Number(o.subtotal),
    deliveryFee: Number(o.deliveryFee),
    tip: Number(o.tip),
    total: Number(o.total),
    destLat: o.destLat == null ? null : Number(o.destLat),
    destLng: o.destLng == null ? null : Number(o.destLng),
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

    await conn.execute('UPDATE orders SET status = ? WHERE id = ?', [to, id]);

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

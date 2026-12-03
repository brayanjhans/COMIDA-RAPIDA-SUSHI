import mysql from 'mysql2/promise';
import { config } from './config.js';

export const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  ssl: config.db.ssl,
  database: config.db.name,
  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true,
  charset: 'utf8mb4',
});

/** Error de stock: el pedido no se guarda y se avisa al cliente qué se acabó. */
export class StockError extends Error {}

// Los números de pedido continúan la numeración que ya usaba la app (PP-2481, PP-2482, ...)
const ORDER_NUMBER_OFFSET = 2480;

/** Guarda un pedido validado y sus líneas en una transacción. Devuelve el número de pedido. */
export async function saveOrder(order) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [result] = await conn.execute(
      `INSERT INTO orders
         (order_kind, customer_id, track_hash, customer_name, customer_phone, delivery_mode, location,
          address_ref, dest_lat, dest_lng, tip_pct, subtotal, delivery_fee, tip_amount,
          payment_method, coupon_code, discount, total, scheduled_for, cart_json, points_used, points_value, points_earned)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        order.kind || 'nikkei',
        order.customerId || null,
        order.trackHash || null,
        order.name,
        order.phone,
        order.deliveryMode,
        order.location,
        order.addressRef || null,
        order.lat ?? null,
        order.lng ?? null,
        order.tipPct,
        order.subtotal,
        order.deliveryFee,
        order.tipAmount,
        order.paymentMethod || 'cash',
        order.couponCode || null,
        order.discount || 0,
        order.total,
        order.scheduledFor || null,
        order.cart || null,
        order.pointsUsed || 0,
        order.pointsValue || 0,
        order.pointsEarned || 0,
      ],
    );

    const orderId = result.insertId;
    const orderNumber = `PP-${ORDER_NUMBER_OFFSET + orderId}`;
    await conn.execute('UPDATE orders SET order_number = ? WHERE id = ?', [orderNumber, orderId]);

    // El cupón se gasta junto con el pedido (si otro cliente usó el último, no se aplica)
    if (order.couponCode) {
      const [c] = await conn.execute(
        'UPDATE coupons SET uses = uses + 1 WHERE code = ? AND active = 1 AND (max_uses IS NULL OR uses < max_uses) AND (expires_at IS NULL OR expires_at > NOW())',
        [order.couponCode],
      );
      if (!c.affectedRows) throw new StockError('Ese cupón ya no está disponible. Quítalo e intenta de nuevo.');
    }

    // Los puntos canjeados se descuentan con el pedido (si en otra pestaña ya los usó, no se aplican)
    if (order.pointsUsed > 0) {
      const [p] = await conn.execute('UPDATE customers SET points = points - ? WHERE id = ? AND points >= ?', [order.pointsUsed, order.customerId, order.pointsUsed]);
      if (!p.affectedRows) throw new StockError('Tus puntos cambiaron. Revisa el descuento e intenta de nuevo.');
    }

    // Descuenta las porciones del día. Si otro cliente se llevó las últimas, se cancela todo.
    for (const it of order.items) {
      if (it.type !== 'portion' && it.type !== 'extra') continue;
      const [r] = await conn.execute(
        'UPDATE menu_items SET stock_left = stock_left - ? WHERE id = ? AND stock_left IS NOT NULL AND stock_left >= ?',
        [it.quantity, it.id, it.quantity],
      );
      if (r.affectedRows === 0) {
        const [[row]] = await conn.execute('SELECT stock_left FROM menu_items WHERE id = ?', [it.id]);
        if (row && row.stock_left != null) {
          throw new StockError(row.stock_left > 0 ? `Solo quedan ${row.stock_left} de ${it.name}.` : `Se acabó ${it.name}.`);
        }
      }
    }

    await conn.query(
      'INSERT INTO order_items (order_id, dish, item_type, item_id, item_name, unit_price, quantity, note) VALUES ?',
      [order.items.map((it) => [orderId, it.dish ?? null, it.type, it.id, it.name, it.unitPrice, it.quantity, it.note || null])],
    );

    await conn.commit();
    return orderNumber;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function pingDb() {
  await pool.query('SELECT 1');
}

/**
 * Puntos de cliente frecuente al cambiar el estado (dentro de la misma transacción):
 * - entregado: suma los puntos que ganó el pedido (una sola vez)
 * - de entregado a otro estado (se marcó por error): los quita
 * - cancelado: devuelve los puntos que canjeó
 */
export async function settlePoints(conn, orderId, from, to) {
  if (to === 'delivered') {
    await conn.execute(
      `UPDATE orders o JOIN customers c ON c.id = o.customer_id
          SET c.points = c.points + o.points_earned, o.points_awarded = 1, o.updated_at = o.updated_at
        WHERE o.id = ? AND o.points_awarded = 0 AND o.points_earned > 0`,
      [orderId],
    );
  } else if (from === 'delivered') {
    await conn.execute(
      `UPDATE orders o JOIN customers c ON c.id = o.customer_id
          SET c.points = GREATEST(0, c.points - o.points_earned), o.points_awarded = 0, o.updated_at = o.updated_at
        WHERE o.id = ? AND o.points_awarded = 1`,
      [orderId],
    );
  }
  if (to === 'cancelled') {
    await conn.execute(
      `UPDATE orders o JOIN customers c ON c.id = o.customer_id
          SET c.points = c.points + o.points_used, o.updated_at = o.updated_at
        WHERE o.id = ? AND o.points_used > 0`,
      [orderId],
    );
  }
}

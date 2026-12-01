import mysql from 'mysql2/promise';
import { config } from './config.js';

export const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.name,
  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true,
  charset: 'utf8mb4',
});

// Los números de pedido continúan la numeración que ya usaba la app (PP-2481, PP-2482, ...)
const ORDER_NUMBER_OFFSET = 2480;

/** Guarda un pedido validado y sus líneas en una transacción. Devuelve el número de pedido. */
export async function saveOrder(order) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [result] = await conn.execute(
      `INSERT INTO orders
         (order_kind, customer_name, customer_phone, delivery_mode, location, tip_pct,
          subtotal, delivery_fee, tip_amount, total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        order.kind || 'nikkei',
        order.name,
        order.phone,
        order.deliveryMode,
        order.location,
        order.tipPct,
        order.subtotal,
        order.deliveryFee,
        order.tipAmount,
        order.total,
      ],
    );

    const orderId = result.insertId;
    const orderNumber = `PP-${ORDER_NUMBER_OFFSET + orderId}`;
    await conn.execute('UPDATE orders SET order_number = ? WHERE id = ?', [orderNumber, orderId]);

    await conn.query(
      'INSERT INTO order_items (order_id, item_type, item_id, item_name, unit_price, quantity) VALUES ?',
      [order.items.map((it) => [orderId, it.type, it.id, it.name, it.unitPrice, it.quantity])],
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

// Crea la base de datos (si no existe), las tablas de db/schema.sql, aplica migraciones
// sobre tablas antiguas y carga el menú inicial de db/seed.sql.
// Uso: npm run db:init (se puede ejecutar varias veces sin perder datos)
import fs from 'node:fs';
import mysql from 'mysql2/promise';
import { config } from './config.js';

const schema = fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');
const seed = fs.readFileSync(new URL('../db/seed.sql', import.meta.url), 'utf8');

if (!/^[A-Za-z0-9_]+$/.test(config.db.name)) {
  throw new Error('DB_NAME solo puede contener letras, números y guiones bajos.');
}

const conn = await mysql.createConnection({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  ssl: config.db.ssl,
  multipleStatements: true,
  charset: 'utf8mb4',
});

async function columnInfo(table, column) {
  const [rows] = await conn.query(
    'SELECT DATA_TYPE AS type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    [config.db.name, table, column],
  );
  return rows[0] || null;
}

try {
  await conn.query(
    `CREATE DATABASE IF NOT EXISTS \`${config.db.name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  );
  await conn.query(`USE \`${config.db.name}\``);
  await conn.query(schema);

  // Migraciones para bases creadas con la versión anterior (solo pedidos del poke)
  if (!(await columnInfo('orders', 'order_kind'))) {
    await conn.query("ALTER TABLE orders ADD COLUMN order_kind VARCHAR(10) NOT NULL DEFAULT 'nikkei' AFTER order_number");
    console.log('Migración: columna orders.order_kind agregada.');
  }
  const itemType = await columnInfo('order_items', 'item_type');
  if (itemType && itemType.type === 'enum') {
    await conn.query('ALTER TABLE order_items MODIFY item_type VARCHAR(20) NOT NULL, MODIFY item_id VARCHAR(40) NOT NULL');
    console.log('Migración: order_items.item_type ahora acepta los tipos del bufé.');
  }

  // Columnas para que el dueño configure el menú desde la base de datos
  const addCols = [
    ['menu_categories', 'main', "TINYINT(1) NOT NULL DEFAULT 0 AFTER kind"],
    ['order_items', 'note', 'VARCHAR(160) NULL AFTER quantity'],
    ['orders', 'scheduled_for', 'DATETIME NULL AFTER location'],
    ['orders', 'cart_json', 'MEDIUMTEXT NULL AFTER total'],
    ['customers', 'points', 'INT NOT NULL DEFAULT 0 AFTER lng'],
    ['orders', 'review_public', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER points_awarded'],
    ['orders', 'points_used', 'INT NOT NULL DEFAULT 0 AFTER discount'],
    ['orders', 'points_value', 'DECIMAL(10, 2) NOT NULL DEFAULT 0 AFTER points_used'],
    ['orders', 'points_earned', 'INT NOT NULL DEFAULT 0 AFTER points_value'],
    ['orders', 'points_awarded', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER points_earned'],
    ['menu_categories', 'hot', "TINYINT(1) NOT NULL DEFAULT 0 AFTER main"],
    ['menu_items', 'serve', "ENUM('esparcido', 'pieza') NOT NULL DEFAULT 'esparcido' AFTER color"],
    ['menu_items', 'hot', 'TINYINT(1) NULL AFTER serve'],
    ['menu_items', 'stock_total', 'INT NULL AFTER hot'],
    ['menu_items', 'stock_left', 'INT NULL AFTER stock_total'],
    ['menu_items', 'levels', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER stock_left'],
    ['orders', 'customer_id', 'INT UNSIGNED NULL AFTER order_kind'],
    ['orders', 'track_hash', 'CHAR(64) NULL AFTER status'],
    ['orders', 'address_ref', 'VARCHAR(150) NULL AFTER location'],
    ['orders', 'dest_lat', 'DECIMAL(9, 6) NULL AFTER address_ref'],
    ['orders', 'dest_lng', 'DECIMAL(9, 6) NULL AFTER dest_lat'],
    ['orders', 'courier_hash', 'CHAR(64) NULL AFTER dest_lng'],
    ['orders', 'courier_lat', 'DECIMAL(9, 6) NULL AFTER courier_hash'],
    ['orders', 'courier_lng', 'DECIMAL(9, 6) NULL AFTER courier_lat'],
    ['orders', 'courier_at', 'DATETIME NULL AFTER courier_lng'],
    ['orders', 'courier_name', 'VARCHAR(40) NULL AFTER courier_at'],
    ['customers', 'address_ref', 'VARCHAR(150) NULL AFTER location'],
    ['customers', 'lat', 'DECIMAL(9, 6) NULL AFTER address_ref'],
    ['customers', 'lng', 'DECIMAL(9, 6) NULL AFTER lat'],
    ['menu_items', 'level_medio', 'VARCHAR(200) NULL AFTER levels'],
    ['menu_items', 'level_poco', 'VARCHAR(200) NULL AFTER level_medio'],
    ['menu_items', 'level_vacio', 'VARCHAR(200) NULL AFTER level_poco'],
    ['menu_items', 'badge', 'VARCHAR(20) NULL AFTER level_vacio'],
    ['order_items', 'dish', 'TINYINT UNSIGNED NULL AFTER order_id'],
    ['orders', 'ready_dishes', 'VARCHAR(60) NULL AFTER rated_at'],
    ['orders', 'payment_method', "VARCHAR(10) NOT NULL DEFAULT 'cash' AFTER tip_amount"],
    ['orders', 'coupon_code', 'VARCHAR(20) NULL AFTER payment_method'],
    ['orders', 'discount', 'DECIMAL(10, 2) NOT NULL DEFAULT 0 AFTER coupon_code'],
    ['orders', 'rating', 'TINYINT UNSIGNED NULL AFTER track_hash'],
    ['orders', 'rating_comment', 'VARCHAR(300) NULL AFTER rating'],
    ['orders', 'rated_at', 'DATETIME NULL AFTER rating_comment'],
  ];
  for (const [table, col, def] of addCols) {
    if (!(await columnInfo(table, col))) {
      await conn.query(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
      console.log(`Migración: columna ${table}.${col} agregada.`);
    }
  }

  await conn.query(seed);
  const [[counts]] = await conn.query(
    'SELECT (SELECT COUNT(*) FROM menu_items) AS items, (SELECT COUNT(*) FROM plates) AS plates',
  );
  console.log(`Base de datos "${config.db.name}" lista. Menú: ${counts.items} productos, ${counts.plates} platos.`);
} finally {
  await conn.end();
}

// Crea la base de datos (si no existe) y las tablas de db/schema.sql.
// Uso: npm run db:init
import fs from 'node:fs';
import mysql from 'mysql2/promise';
import { config } from './config.js';

const schema = fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');

if (!/^[A-Za-z0-9_]+$/.test(config.db.name)) {
  throw new Error('DB_NAME solo puede contener letras, números y guiones bajos.');
}

const conn = await mysql.createConnection({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  multipleStatements: true,
});

try {
  await conn.query(
    `CREATE DATABASE IF NOT EXISTS \`${config.db.name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  );
  await conn.query(`USE \`${config.db.name}\``);
  await conn.query(schema);
  console.log(`Base de datos "${config.db.name}" lista (tablas: orders, order_items).`);
} finally {
  await conn.end();
}

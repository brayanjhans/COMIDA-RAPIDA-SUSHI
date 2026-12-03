// Configuración del servidor leída desde variables de entorno (.env).
// Nada de este archivo llega al navegador.

import fs from 'node:fs';

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}. Revisa backend/.env (ver .env.example).`);
  }
  return value;
}

/**
 * TLS hacia MySQL. MySQL 8 (caching_sha2_password) necesita una conexión cifrada para comprobar
 * la clave cuando el servidor se acaba de reiniciar; sin TLS la conexión falla hasta que alguien
 * entra con el cliente mysql. Por eso se conecta siempre cifrado:
 *  - DB_SSL_CA=ruta/ca.pem → se verifica el certificado del servidor con esa CA
 *  - servidor local (localhost) → cifrado con el certificado autofirmado de MySQL/Laragon
 *    (el tráfico no sale de la PC, así que no hace falta verificarlo)
 *  - servidor remoto → cifrado y verificado con las CA del sistema
 *  - DB_SSL=false → sin TLS (solo si el servidor no lo admite)
 */
function dbSsl(host) {
  if (/^(0|false|off|no)$/i.test(process.env.DB_SSL || '')) return undefined;
  if (process.env.DB_SSL_CA) return { ca: fs.readFileSync(process.env.DB_SSL_CA, 'utf8'), rejectUnauthorized: true };
  if (['localhost', '127.0.0.1', '::1'].includes(host)) return { rejectUnauthorized: false };
  return { rejectUnauthorized: true };
}

export const config = {
  port: Number(process.env.PORT) || 4100,
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  assetCdnBase: required('ASSET_CDN_BASE'),
  imageOptimizerUrl: process.env.IMAGE_OPTIMIZER_URL || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  // Clave del panel admin (/admin.html). Vacía = panel desactivado.
  adminPassword: process.env.ADMIN_PASSWORD || '',
  adminUser: (process.env.ADMIN_USER || 'admin').toLowerCase(),
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: required('DB_USER'),
    password: process.env.DB_PASSWORD || '',
    name: process.env.DB_NAME || 'poke_pal',
    ssl: dbSsl(process.env.DB_HOST || 'localhost'),
  },
};

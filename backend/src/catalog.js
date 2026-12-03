import { pool } from './db.js';
import { buildMenu } from './catalogData.js';

export { buildMenu, indexMenu } from './catalogData.js';

// El menú cambia poco: se guarda en memoria unos segundos para no consultar MySQL en cada petición.
const CACHE_MS = 30_000;
let cached = null;
let cachedAt = 0;

/** Borra la copia en memoria (tras un pedido o un cambio en el panel admin). */
export function invalidateMenu() {
  cached = null;
}

export async function loadMenu({ fresh = false } = {}) {
  if (!fresh && cached && Date.now() - cachedAt < CACHE_MS) return cached;
  const [categories] = await pool.query('SELECT id, name, kind, main, hot FROM menu_categories ORDER BY sort, id');
  const [items] = await pool.query(
    "SELECT id, category_id, name, price, icon, image, portion_image, color, serve, hot, stock_total, stock_left, levels, level_medio, level_poco, level_vacio, badge FROM menu_items WHERE available = 1 AND image <> '' ORDER BY sort, id",
  );
  const [plates] = await pool.query(
    'SELECT id, name, short_name, price, image, zones FROM plates WHERE available = 1 ORDER BY sort, id',
  );
  cached = buildMenu(categories, items, plates);
  cachedAt = Date.now();
  return cached;
}

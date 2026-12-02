// Genera las bandejas medio vacía, casi vacía y acabada (_medio/_poco/_vacio) de los platos que ya
// están en el menú y marca levels = 1. Las fotos que sube el dueño las genera el panel solo.
// Uso: npm run bandejas:niveles        (solo las que faltan)
//      npm run bandejas:niveles -- --todas
import { access, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../src/db.js';
import { levelPath, LEVELS, readRgba, toWebp, trayLevels } from '../src/images.js';

const PUBLIC = fileURLToPath(new URL('../../frontend/public/', import.meta.url));
const UPLOADS = fileURLToPath(new URL('../uploads/', import.meta.url));
const all = process.argv.includes('--todas');

const toFile = (url) =>
  url.startsWith('/api/uploads/') ? path.join(UPLOADS, url.slice('/api/uploads/'.length)) : path.join(PUBLIC, url.replace(/^\//, ''));
const exists = (f) => access(f).then(() => true, () => false);

const [items] = await pool.query(
  `SELECT i.id, i.image FROM menu_items i JOIN menu_categories c ON c.id = i.category_id
    WHERE c.kind = 'porcion' AND i.image <> ''`,
);
let made = 0;
for (const it of items) {
  const file = toFile(it.image);
  if (!(await exists(file))) {
    console.warn(`  ${it.id}: no existe ${it.image}`);
    continue;
  }
  const done = (await Promise.all(LEVELS.map((l) => exists(levelPath(file, l))))).every(Boolean);
  if (!done || all) {
    const lv = trayLevels(await readRgba(await readFile(file)), it.id);
    for (const l of LEVELS) await writeFile(levelPath(file, l), await toWebp(lv[l]));
    made++;
    console.log(`  ${it.id}: listo`);
  }
  await pool.query('UPDATE menu_items SET levels = 1 WHERE id = ?', [it.id]);
}
console.log(`Bandejas con niveles: ${items.length} (${made} generadas ahora).`);
await pool.end();

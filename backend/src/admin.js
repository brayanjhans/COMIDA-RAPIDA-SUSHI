// Panel del dueño: categorías, platos, fotos (recorte automático a WebP) y porciones del día.
import express from 'express';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { lockout, waitText } from './rateLimit.js';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { invalidateMenu } from './catalog.js';
import { pool } from './db.js';
import { adminOrdersRouter } from './adminOrders.js';
import { storeAdminRouter } from './store.js';
import sharp from 'sharp';
import { customLevels } from './catalogData.js';
import { cutout, levelPath, LEVELS, toWebp, trayLevels } from './images.js';

export const UPLOADS_DIR = fileURLToPath(new URL('../uploads/', import.meta.url));
const MENU_DIR = path.join(UPLOADS_DIR, 'menu');
const PUBLIC_PREFIX = '/api/uploads/menu/';
const FRONT_PUBLIC = fileURLToPath(new URL('../../frontend/public/', import.meta.url));

/** Archivo en disco de una foto del menú (subida por el dueño o del menú original). */
const fileForUrl = (url) =>
  url.startsWith(PUBLIC_PREFIX) ? path.join(MENU_DIR, path.basename(url)) : path.join(FRONT_PUBLIC, url.replace(/^\/+/, ''));

export const adminRouter = express.Router();

// ------------------------------------------------------------
// Sesión: clave en backend/.env -> token guardado en MySQL (solo su hash, 12 h)
// ------------------------------------------------------------
const SESSION_MS = 12 * 60 * 60 * 1000;
// Clave del dueño: 5 intentos libres y después el bloqueo crece (1, 2, 4… hasta 30 min por IP)
const adminLock = lockout({ free: 5, capMs: 30 * 60_000 });

const sha = (s) => createHash('sha256').update(String(s)).digest();
const tokenHash = (t) => createHash('sha256').update(String(t)).digest('hex');
const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');

/** Revisa la clave del dueño con bloqueo creciente por IP. Devuelve { ok, status, error }. */
export function checkAdminPassword(ip, password) {
  if (!config.adminPassword) {
    return { ok: false, status: 503, error: 'El panel está desactivado. Pon ADMIN_PASSWORD en backend/.env y reinicia el backend.' };
  }
  const wait = adminLock.blocked(ip);
  if (wait) return { ok: false, status: 429, error: `Demasiados intentos. ${waitText(wait)}` };
  if (!timingSafeEqual(sha(password ?? ''), sha(config.adminPassword))) {
    adminLock.fail(ip);
    return { ok: false, status: 401, error: 'Usuario o contraseña incorrectos.' };
  }
  adminLock.success(ip);
  return { ok: true };
}

export async function issueAdminToken() {
  const token = randomBytes(24).toString('hex');
  await pool.execute('DELETE FROM admin_sessions WHERE expires_at < NOW()'); // limpieza de las vencidas
  await pool.execute('INSERT INTO admin_sessions (token_hash, expires_at) VALUES (?, ?)', [
    tokenHash(token),
    new Date(Date.now() + SESSION_MS),
  ]);
  return { token, expiresIn: SESSION_MS };
}

adminRouter.post('/login', express.json({ limit: '2kb' }), async (req, res) => {
  const r = checkAdminPassword(req.ip, req.body?.password);
  if (!r.ok) return res.status(r.status).json({ error: r.status === 401 ? 'Clave incorrecta.' : r.error });
  try {
    res.json(await issueAdminToken());
  } catch (err) {
    console.error('Admin login:', err.message);
    res.status(500).json({ error: 'No se pudo entrar. Intenta de nuevo.' });
  }
});

async function requireAdmin(req, res, next) {
  const token = bearer(req);
  try {
    const [[row]] = token
      ? await pool.execute('SELECT 1 AS ok FROM admin_sessions WHERE token_hash = ? AND expires_at > NOW()', [tokenHash(token)])
      : [[]];
    if (!row) return res.status(401).json({ error: 'Tu sesión venció. Vuelve a entrar.' });
    next();
  } catch (err) {
    console.error('Admin sesión:', err.message);
    res.status(503).json({ error: 'No hay conexión con la base de datos.' });
  }
}

adminRouter.use(requireAdmin);
adminRouter.post('/logout', async (req, res) => {
  await pool.execute('DELETE FROM admin_sessions WHERE token_hash = ?', [tokenHash(bearer(req))]).catch(() => {});
  res.json({ ok: true });
});
adminRouter.use('/orders', adminOrdersRouter);
adminRouter.use('/store', storeAdminRouter);

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    console.error('Admin:', err.message);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'No se pudo guardar. Intenta de nuevo.' });
  }
};
const fail = (status, message) => Object.assign(new Error(message), { status });

/** "Arroz con Mariscos!" -> "arroz_con_mariscos" */
export function slugify(name) {
  return String(name)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36) || 'item';
}

async function uniqueId(table, base) {
  let id = base;
  for (let n = 2; ; n++) {
    const [[row]] = await pool.query(`SELECT id FROM ${table} WHERE id = ?`, [id]);
    if (!row) return id;
    id = `${base.slice(0, 33)}_${n}`;
  }
}

const KINDS = ['porcion', 'crema', 'extra'];
const SERVES = ['esparcido', 'pieza'];
const BADGES = ['nuevo', 'picante', 'top', 'oferta']; // etiqueta opcional en la carta
const cleanName = (v, max = 60) => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!s || s.length > max) throw fail(400, 'Escribe un nombre (máximo ' + max + ' letras).');
  return s;
};
const cleanPrice = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 9999) throw fail(400, 'Precio no válido.');
  return Math.round(n * 100) / 100;
};
const cleanStock = (v) => {
  if (v === null || v === '' || v === undefined) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100000) throw fail(400, 'Las porciones deben ser un número entero (0 o más).');
  return n;
};
const bool01 = (v) => (v ? 1 : 0);

// ------------------------------------------------------------
// Lectura
// ------------------------------------------------------------
adminRouter.get('/menu', wrap(async (req, res) => {
  const [categories] = await pool.query('SELECT id, name, kind, main, hot, sort FROM menu_categories ORDER BY sort, id');
  const [items] = await pool.query(
    `SELECT id, category_id AS categoryId, name, price, icon, image, portion_image AS portionImage, color, serve, hot,
            stock_total AS stockTotal, stock_left AS stockLeft, levels, level_medio, level_poco, level_vacio, badge, available, sort
       FROM menu_items ORDER BY sort, id`,
  );
  res.json({
    categories: categories.map((c) => ({ ...c, main: Boolean(c.main), hot: Boolean(c.hot) })),
    items: items.map(({ level_medio, level_poco, level_vacio, ...it }) => ({
      ...it,
      levelImages: customLevels({ level_medio, level_poco, level_vacio }),
      price: Number(it.price),
      hot: it.hot == null ? null : Boolean(it.hot),
      levels: Boolean(it.levels),
      available: Boolean(it.available),
    })),
  });
}));

// ------------------------------------------------------------
// Categorías
// ------------------------------------------------------------
adminRouter.post('/categories', express.json(), wrap(async (req, res) => {
  const name = cleanName(req.body.name, 40);
  const kind = KINDS.includes(req.body.kind) ? req.body.kind : 'porcion';
  const id = await uniqueId('menu_categories', slugify(name).slice(0, 28));
  const [[{ maxSort }]] = await pool.query('SELECT COALESCE(MAX(sort), 0) AS maxSort FROM menu_categories WHERE kind = ?', [kind]);
  // nuevas secciones de bandejas quedan antes de las cremas y el estante
  await pool.query('INSERT INTO menu_categories (id, name, kind, main, hot, sort) VALUES (?, ?, ?, ?, ?, ?)', [
    id, name, kind, bool01(req.body.main), bool01(req.body.hot), maxSort + 1,
  ]);
  if (kind === 'porcion') {
    await pool.query("UPDATE menu_categories SET sort = sort + 1 WHERE kind <> 'porcion' AND sort >= ?", [maxSort + 1]);
  }
  invalidateMenu();
  res.status(201).json({ id });
}));

adminRouter.put('/categories/:id', express.json(), wrap(async (req, res) => {
  const fields = [];
  const vals = [];
  if ('name' in req.body) fields.push('name = ?'), vals.push(cleanName(req.body.name, 40));
  if ('main' in req.body) fields.push('main = ?'), vals.push(bool01(req.body.main));
  if ('hot' in req.body) fields.push('hot = ?'), vals.push(bool01(req.body.hot));
  if ('sort' in req.body) fields.push('sort = ?'), vals.push(Number(req.body.sort) | 0);
  if (!fields.length) throw fail(400, 'Nada que cambiar.');
  const [r] = await pool.query(`UPDATE menu_categories SET ${fields.join(', ')} WHERE id = ?`, [...vals, req.params.id]);
  if (!r.affectedRows) throw fail(404, 'Categoría no encontrada.');
  invalidateMenu();
  res.json({ ok: true });
}));

/** Mover una categoría arriba/abajo entre las de su mismo tipo. */
adminRouter.post('/categories/:id/move', express.json(), wrap(async (req, res) => {
  const dir = req.body.dir === 'up' ? -1 : 1;
  const [cats] = await pool.query('SELECT id, kind, sort FROM menu_categories ORDER BY sort, id');
  const me = cats.find((c) => c.id === req.params.id);
  if (!me) throw fail(404, 'Categoría no encontrada.');
  const same = cats.filter((c) => c.kind === me.kind);
  const i = same.indexOf(me);
  const other = same[i + dir];
  if (other) {
    await pool.query('UPDATE menu_categories SET sort = ? WHERE id = ?', [other.sort, me.id]);
    await pool.query('UPDATE menu_categories SET sort = ? WHERE id = ?', [me.sort === other.sort ? me.sort + dir : me.sort, other.id]);
  }
  invalidateMenu();
  res.json({ ok: true });
}));

adminRouter.delete('/categories/:id', wrap(async (req, res) => {
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM menu_items WHERE category_id = ?', [req.params.id]);
  if (n > 0) throw fail(409, `Primero mueve o borra sus ${n} productos.`);
  await pool.query('DELETE FROM menu_categories WHERE id = ?', [req.params.id]);
  invalidateMenu();
  res.json({ ok: true });
}));

// ------------------------------------------------------------
// Productos
// ------------------------------------------------------------
async function categoryOf(id) {
  const [[cat]] = await pool.query('SELECT id, kind FROM menu_categories WHERE id = ?', [id]);
  if (!cat) throw fail(400, 'Elige una categoría.');
  return cat;
}

adminRouter.post('/items', express.json(), wrap(async (req, res) => {
  const cat = await categoryOf(req.body.categoryId);
  const name = cleanName(req.body.name, 80);
  const id = await uniqueId('menu_items', slugify(name));
  const stock = cleanStock(req.body.stockTotal);
  const [[{ maxSort }]] = await pool.query('SELECT COALESCE(MAX(sort), 0) AS maxSort FROM menu_items WHERE category_id = ?', [cat.id]);
  // Sin foto todavía: queda oculto hasta que se suba la foto principal
  await pool.query(
    `INSERT INTO menu_items (id, category_id, name, price, icon, image, portion_image, color, serve, hot, stock_total, stock_left, available, sort)
     VALUES (?, ?, ?, ?, ?, '', NULL, ?, ?, ?, ?, ?, 0, ?)`,
    [
      id, cat.id, name, cleanPrice(req.body.price ?? 0), req.body.icon ? String(req.body.icon).slice(0, 16) : null,
      /^#[0-9a-f]{6}$/i.test(req.body.color || '') ? req.body.color : null,
      SERVES.includes(req.body.serve) ? req.body.serve : 'esparcido',
      req.body.hot == null ? null : bool01(req.body.hot), stock, stock, maxSort + 1,
    ],
  );
  invalidateMenu();
  res.status(201).json({ id });
}));

adminRouter.put('/items/:id', express.json(), wrap(async (req, res) => {
  const b = req.body;
  const fields = [];
  const vals = [];
  const set = (col, v) => (fields.push(`${col} = ?`), vals.push(v));
  if ('name' in b) set('name', cleanName(b.name, 80));
  if ('price' in b) set('price', cleanPrice(b.price));
  if ('categoryId' in b) set('category_id', (await categoryOf(b.categoryId)).id);
  if ('serve' in b) set('serve', SERVES.includes(b.serve) ? b.serve : 'esparcido');
  if ('hot' in b) set('hot', b.hot == null ? null : bool01(b.hot));
  if ('badge' in b) set('badge', BADGES.includes(b.badge) ? b.badge : null);
  if ('icon' in b) set('icon', b.icon ? String(b.icon).slice(0, 16) : null);
  if ('color' in b) set('color', /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : null);
  if ('sort' in b) set('sort', Number(b.sort) | 0);
  if ('available' in b) {
    if (b.available) {
      const [[row]] = await pool.query('SELECT image FROM menu_items WHERE id = ?', [req.params.id]);
      if (row && !row.image) throw fail(400, 'Sube primero la foto para poder mostrarlo.');
    }
    set('available', bool01(b.available));
  }
  if (!fields.length) throw fail(400, 'Nada que cambiar.');
  const [r] = await pool.query(`UPDATE menu_items SET ${fields.join(', ')} WHERE id = ?`, [...vals, req.params.id]);
  if (!r.affectedRows) throw fail(404, 'Producto no encontrado.');
  invalidateMenu();
  res.json({ ok: true });
}));

/** Porciones del día. total = null quita el límite. left opcional (por defecto = total). */
adminRouter.put('/items/:id/stock', express.json(), wrap(async (req, res) => {
  const total = cleanStock(req.body.total);
  const left = 'left' in req.body ? cleanStock(req.body.left) : total;
  if (total != null && left != null && left > total) throw fail(400, 'No pueden quedar más porciones de las que preparaste.');
  const [r] = await pool.query('UPDATE menu_items SET stock_total = ?, stock_left = ? WHERE id = ?', [total, left, req.params.id]);
  if (!r.affectedRows) throw fail(404, 'Producto no encontrado.');
  invalidateMenu();
  res.json({ ok: true });
}));

/** Nuevo día: todas las bandejas vuelven a llenarse con lo que se preparó. */
adminRouter.post('/stock/reset', wrap(async (req, res) => {
  const [r] = await pool.query('UPDATE menu_items SET stock_left = stock_total WHERE stock_total IS NOT NULL');
  invalidateMenu();
  res.json({ ok: true, items: r.affectedRows });
}));

adminRouter.delete('/items/:id', wrap(async (req, res) => {
  const [[row]] = await pool.query(
    'SELECT image, portion_image AS portionImage, level_medio, level_poco, level_vacio FROM menu_items WHERE id = ?',
    [req.params.id],
  );
  if (!row) throw fail(404, 'Producto no encontrado.');
  await pool.query('DELETE FROM menu_items WHERE id = ?', [req.params.id]);
  for (const url of [row.image, row.portionImage, row.level_medio, row.level_poco, row.level_vacio]) await removeUploaded(url);
  invalidateMenu();
  res.json({ ok: true });
}));

// ------------------------------------------------------------
// Fotos: se recortan solas, se guardan en WebP y, si es una bandeja, se crean sus niveles
// ------------------------------------------------------------
async function removeUploaded(url) {
  if (!url || !url.startsWith(PUBLIC_PREFIX)) return; // las del menú original no se tocan
  const file = path.join(MENU_DIR, path.basename(url));
  for (const f of [file, ...LEVELS.map((l) => levelPath(file, l))]) await unlink(f).catch(() => {});
}

adminRouter.post(
  '/items/:id/photo',
  express.raw({ type: ['image/*', 'application/octet-stream'], limit: '15mb' }),
  wrap(async (req, res) => {
    const kind = req.query.kind === 'porcion' ? 'porcion' : 'bandeja';
    if (!Buffer.isBuffer(req.body) || req.body.length < 100) throw fail(400, 'Sube una imagen (JPG, PNG o WebP).');
    const [[item]] = await pool.query(
      `SELECT i.id, i.image, i.portion_image AS portionImage, c.kind
         FROM menu_items i JOIN menu_categories c ON c.id = i.category_id WHERE i.id = ?`,
      [req.params.id],
    );
    if (!item) throw fail(404, 'Producto no encontrado.');

    let img;
    try {
      img = await cutout(req.body, { kind });
    } catch (err) {
      throw fail(400, err.message.includes('plato') ? err.message : 'No se pudo leer la imagen. Prueba con JPG o PNG.');
    }
    await mkdir(MENU_DIR, { recursive: true });
    const name = `${item.id}-${kind}-${Date.now().toString(36)}.webp`;
    const file = path.join(MENU_DIR, name);
    await writeFile(file, await toWebp(img));

    // Bandejas de porciones: versiones que se van vaciando
    const withLevels = kind === 'bandeja' && item.kind === 'porcion';
    if (withLevels) {
      const lv = trayLevels(img, item.id);
      for (const l of LEVELS) await writeFile(levelPath(file, l), await toWebp(lv[l]));
    }

    const url = PUBLIC_PREFIX + name;
    if (kind === 'bandeja') {
      // available va primero: MySQL evalúa el SET de izquierda a derecha y aquí necesita la foto anterior
      await pool.query("UPDATE menu_items SET available = IF(image = '', 1, available), image = ?, levels = ? WHERE id = ?", [
        url, bool01(withLevels), item.id,
      ]);
      await removeUploaded(item.image);
    } else {
      await pool.query('UPDATE menu_items SET portion_image = ? WHERE id = ?', [url, item.id]);
      await removeUploaded(item.portionImage);
    }
    invalidateMenu();

    // Aviso si el recorte parece haber fallado (casi nada o casi toda la foto)
    const c = img.info.coverage;
    const warning = c < 0.03
      ? 'Quedó muy poco de la foto: revisa que el plato no sea del mismo color que el fondo.'
      : c > 0.9
        ? 'No se pudo separar bien el fondo. Toma la foto sobre un fondo liso (blanco o de un solo color).'
        : null;
    res.json({ url, levels: withLevels ? LEVELS.map((l) => levelPath(url, l)) : [], warning });
  }),
);

// ------------------------------------------------------------
// Fotos propias de la bandeja a la mitad / casi vacía / acabada.
// Si el dueño no sube una, la tienda usa la que se genera sola.
// ------------------------------------------------------------
const LEVEL_NAMES = { medio: 'a la mitad', poco: 'casi vacía', vacio: 'acabada' };

async function trayItem(id) {
  const [[item]] = await pool.query(
    `SELECT i.id, i.image, i.levels, i.level_medio, i.level_poco, i.level_vacio, c.kind
       FROM menu_items i JOIN menu_categories c ON c.id = i.category_id WHERE i.id = ?`,
    [id],
  );
  if (!item) throw fail(404, 'Producto no encontrado.');
  if (item.kind !== 'porcion') throw fail(400, 'Solo las bandejas del bufé tienen fotos por nivel.');
  return item;
}

const autoLevel = (item, level) => (item.image && item.levels ? levelPath(item.image, level) : null);

adminRouter.post(
  '/items/:id/level/:level',
  express.raw({ type: ['image/*', 'application/octet-stream'], limit: '15mb' }),
  wrap(async (req, res) => {
    const level = req.params.level;
    if (!LEVELS.includes(level)) throw fail(400, 'Nivel no válido.');
    if (!Buffer.isBuffer(req.body) || req.body.length < 100) throw fail(400, 'Sube una imagen (JPG, PNG o WebP).');
    const item = await trayItem(req.params.id);
    if (!item.image) throw fail(400, 'Primero sube la foto de la bandeja llena.');

    let img;
    try {
      img = await cutout(req.body, { kind: 'bandeja' });
    } catch (err) {
      throw fail(400, err.message.includes('plato') ? err.message : 'No se pudo leer la imagen. Prueba con JPG o PNG.');
    }
    // Mismo tamaño que la bandeja llena, para que no "salte" al cambiar de nivel
    let out = sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length), { raw: { width: img.width, height: img.height, channels: 4 } });
    const full = await sharp(fileForUrl(item.image)).metadata().catch(() => null);
    if (full?.width) out = out.resize({ width: full.width, height: full.height, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
    await mkdir(MENU_DIR, { recursive: true });
    const name = `${item.id}-${level}-${Date.now().toString(36)}.webp`;
    await writeFile(path.join(MENU_DIR, name), await out.webp({ quality: 86, alphaQuality: 90, effort: 5 }).toBuffer());

    const url = PUBLIC_PREFIX + name;
    await pool.query(`UPDATE menu_items SET level_${level} = ? WHERE id = ?`, [url, item.id]);
    await removeUploaded(item[`level_${level}`]);
    invalidateMenu();
    const c = img.info.coverage;
    const warning = c > 0.9 ? 'No se pudo separar bien el fondo. Toma la foto sobre un fondo liso.' : null;
    res.json({ url, warning, message: `Foto de la bandeja ${LEVEL_NAMES[level]} guardada.` });
  }),
);

adminRouter.delete('/items/:id/level/:level', wrap(async (req, res) => {
  const level = req.params.level;
  if (!LEVELS.includes(level)) throw fail(400, 'Nivel no válido.');
  const item = await trayItem(req.params.id);
  await pool.query(`UPDATE menu_items SET level_${level} = NULL WHERE id = ?`, [item.id]);
  await removeUploaded(item[`level_${level}`]);
  invalidateMenu();
  res.json({ url: autoLevel(item, level) });
}));

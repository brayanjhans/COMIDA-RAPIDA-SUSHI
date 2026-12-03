// Cuentas de clientes: registrarse e iniciar sesión con usuario y contraseña para comprar más rápido.
// Si en el mismo formulario entra el usuario del dueño (ADMIN_USER + ADMIN_PASSWORD), se le da un
// token del panel y la tienda lo lleva a /admin.html.
import express from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { config } from './config.js';
import { pool } from './db.js';
import { checkAdminPassword, issueAdminToken } from './admin.js';
import { hashPassword, validateRegistration, verifyPassword } from './accountRules.js';
import { useResetToken } from './store.js';
import { limiter, lockout, waitText } from './rateLimit.js';

const SESSION_DAYS = 30;

export const accountsRouter = express.Router();
accountsRouter.use(express.json({ limit: '4kb' }));

// ------------------------------------------------------------
// Contraseñas y tokens
// ------------------------------------------------------------
const tokenHash = (t) => createHash('sha256').update(String(t)).digest('hex');
const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();

async function createSession(customerId) {
  const token = randomBytes(32).toString('hex');
  await pool.execute('INSERT INTO customer_sessions (token_hash, customer_id, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))', [
    tokenHash(token),
    customerId,
    SESSION_DAYS,
  ]);
  return token;
}

/** Cliente dueño del token (o null). La usan también los pedidos. */
export async function customerFromRequest(req) {
  const token = bearer(req);
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const [[row]] = await pool.execute(
    `SELECT c.id, c.username, c.name, c.phone, c.delivery_mode AS deliveryMode, c.location,
            c.address_ref AS addressRef, c.lat, c.lng, c.points
       FROM customer_sessions s JOIN customers c ON c.id = s.customer_id
      WHERE s.token_hash = ? AND s.expires_at > NOW()`,
    [tokenHash(token)],
  );
  return row || null;
}

/** Recuerda los datos del último pedido para que el siguiente sea más rápido. */
export async function rememberCheckout(customerId, { name, phone, deliveryMode, location, addressRef, lat, lng }) {
  if (deliveryMode === 'delivery') {
    // Se recuerda la dirección de entrega (con su referencia y ubicación) para el próximo pedido
    await pool.execute(
      'UPDATE customers SET name = ?, phone = ?, delivery_mode = ?, location = ?, address_ref = ?, lat = ?, lng = ? WHERE id = ?',
      [name, phone, deliveryMode, location, addressRef || null, lat ?? null, lng ?? null, customerId],
    );
  } else {
    await pool.execute('UPDATE customers SET name = ?, phone = ?, delivery_mode = ? WHERE id = ?', [name, phone, deliveryMode, customerId]);
  }
}

// Intentos fallidos de clientes por IP: 8 libres y después el bloqueo crece (el dueño tiene el suyo)
const loginLock = lockout({ free: 8, capMs: 15 * 60_000 });
// Crear cuentas: como máximo 5 por hora desde la misma IP (evita cuentas falsas en masa)
const registerLimit = limiter({ max: 5, windowMs: 60 * 60_000 });

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    console.error('Cuentas:', err.message);
    res.status(500).json({ error: 'No se pudo completar. Intenta de nuevo.' });
  }
};

const publicUser = (c) => ({
  username: c.username,
  name: c.name,
  phone: c.phone,
  deliveryMode: c.deliveryMode || c.delivery_mode,
  location: c.location, // última dirección de delivery
  addressRef: c.addressRef ?? c.address_ref ?? null,
  lat: c.lat == null ? null : Number(c.lat),
  lng: c.lng == null ? null : Number(c.lng),
  points: Number(c.points || 0), // puntos de cliente frecuente
});

// ------------------------------------------------------------
// Rutas
// ------------------------------------------------------------
accountsRouter.post(
  '/register',
  wrap(async (req, res) => {
    const lim = registerLimit.check(req.ip);
    if (!lim.ok) return res.status(429).set('Retry-After', String(lim.retryAfter)).json({ error: `Ya se crearon varias cuentas desde aquí. ${waitText(lim.retryAfter)}` });
    const v = validateRegistration(req.body, config.adminUser);
    if (v.error) return res.status(400).json({ error: v.error, field: v.field });
    const { username, password, name, phone } = v.value;
    const hash = await hashPassword(password);
    let id;
    try {
      const [r] = await pool.execute('INSERT INTO customers (username, password_hash, name, phone) VALUES (?, ?, ?, ?)', [username, hash, name, phone]);
      id = r.insertId;
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ese usuario ya existe. Elige otro o inicia sesión.', field: 'username' });
      throw err;
    }
    registerLimit.hit(req.ip); // solo cuentan las cuentas creadas
    const token = await createSession(id);
    res.status(201).json({ token, user: { username, name, phone, deliveryMode: 'pickup', location: null } });
  }),
);

// Cambiar la contraseña con el enlace que manda el local por WhatsApp (#clave=...)
accountsRouter.post(
  '/reset',
  wrap(async (req, res) => {
    const password = String(req.body?.password ?? '');
    if (password.length < 6 || password.length > 100) return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.', field: 'password' });
    let id;
    try {
      id = await useResetToken(req.body?.token);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
    await pool.execute('UPDATE customers SET password_hash = ? WHERE id = ?', [await hashPassword(password), id]);
    // El enlace sirve una vez y cierra las sesiones abiertas en otros celulares
    await pool.execute('DELETE FROM customer_resets WHERE customer_id = ?', [id]);
    await pool.execute('DELETE FROM customer_sessions WHERE customer_id = ?', [id]);
    const [[c]] = await pool.execute('SELECT * FROM customers WHERE id = ?', [id]);
    res.json({ token: await createSession(id), user: publicUser(c) });
  }),
);

accountsRouter.post(
  '/login',
  wrap(async (req, res) => {
    const username = String(req.body?.username ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    if (!username || !password) return res.status(400).json({ error: 'Escribe tu usuario y tu contraseña.' });

    // El dueño entra por el mismo formulario y va directo a su panel
    if (username === config.adminUser) {
      const r = checkAdminPassword(req.ip, password);
      if (!r.ok) return res.status(r.status).json({ error: r.error });
      return res.json({ admin: true, ...(await issueAdminToken()) });
    }

    const wait = loginLock.blocked(req.ip);
    if (wait) return res.status(429).json({ error: `Demasiados intentos. ${waitText(wait)}` });
    const [[c]] = await pool.execute('SELECT * FROM customers WHERE username = ?', [username]);
    // Se calcula el hash aunque el usuario no exista, para no revelar qué usuarios hay por el tiempo de respuesta
    const ok = await verifyPassword(password, c?.password_hash || 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '==');
    if (!c || !ok) {
      loginLock.fail(req.ip);
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }
    loginLock.success(req.ip);
    const token = await createSession(c.id);
    res.json({ token, user: publicUser(c) });
  }),
);

accountsRouter.get(
  '/me',
  wrap(async (req, res) => {
    const c = await customerFromRequest(req);
    if (!c) return res.status(401).json({ error: 'Inicia sesión otra vez.' });
    const [orders] = await pool.execute(
      `SELECT order_number AS number, order_kind AS kind, total, status, delivery_mode AS deliveryMode, created_at AS createdAt,
              scheduled_for AS scheduledFor, cart_json IS NOT NULL AS canRepeat
         FROM orders WHERE customer_id = ? ORDER BY id DESC LIMIT 10`,
      [c.id],
    );
    res.json({ user: publicUser(c), orders: orders.map((o) => ({ ...o, total: Number(o.total), canRepeat: Boolean(o.canRepeat) })) });
  }),
);

accountsRouter.post(
  '/logout',
  wrap(async (req, res) => {
    const token = bearer(req);
    if (token) await pool.execute('DELETE FROM customer_sessions WHERE token_hash = ?', [tokenHash(token)]);
    res.json({ ok: true });
  }),
);

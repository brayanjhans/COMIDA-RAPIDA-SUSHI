import express from 'express';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { ALLOWED_TIPS, ASSETS, DELIVERY_FEE, LOCATIONS } from './menu.js';
import { validateBufeOrder, validateCartOrder, validateOrder } from './orders.js';
import { indexMenu, invalidateMenu, loadMenu } from './catalog.js';
import { pingDb, saveOrder, StockError } from './db.js';
import { courierRouter, newToken, trackRouter } from './tracking.js';
import { adminRouter, UPLOADS_DIR } from './admin.js';
import { accountsRouter, customerFromRequest, rememberCheckout } from './accounts.js';
import { applyCoupon, couponLimit, getSettings, storeRouter } from './store.js';
import { limiter, waitText } from './rateLimit.js';
import { checkSchedule, storeStatus } from './storeRules.js';
import { cleanCart } from './repeatRules.js';
import { pointsFor, redeem } from './loyaltyRules.js';
import { maybeResetStock } from './store.js';
import { publicCombos } from './comboRules.js';

const app = express();
app.disable('x-powered-by');

// Cabeceras de seguridad en todas las respuestas de la API (JSON e imágenes: nada que ejecutar)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  // Solo por HTTPS: el navegador recuerda usar siempre HTTPS (no tiene efecto en http://localhost)
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  // Datos privados (panel, cuenta, seguimiento, repartidor): que no queden guardados en ningún caché
  if (/^\/api\/(admin|account|courier|orders)(\/|$)/.test(req.path)) res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '20kb' }));

// CORS solo para el origen del frontend
app.use((req, res, next) => {
  if (req.headers.origin === config.corsOrigin) {
    res.setHeader('Access-Control-Allow-Origin', config.corsOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/api/health', async (req, res) => {
  try {
    await pingDb();
    res.json({ ok: true, db: 'up' });
  } catch {
    res.status(503).json({ ok: false, db: 'down' });
  }
});

// Proxy de imágenes: el navegador solo ve /api/assets/<clave>; la URL real del CDN queda en el servidor.
// Cada imagen se descarga UNA vez y se guarda en backend/cache/assets; después se sirve desde el disco.
const ASSET_CACHE_DIR = fileURLToPath(new URL('../cache/assets/', import.meta.url));
const assetPending = new Map(); // clave -> promesa en curso (evita descargas duplicadas)

function assetPath(key) {
  return path.join(ASSET_CACHE_DIR, `${key}.webp`);
}

async function downloadAsset(key) {
  const asset = ASSETS[key];
  const cdnUrl = config.assetCdnBase + asset.file;
  const upstream = config.imageOptimizerUrl
    ? `${config.imageOptimizerUrl}?default=1&output=webp&url=${encodeURIComponent(cdnUrl)}&w=${asset.w}&q=86`
    : cdnUrl;
  const r = await fetch(upstream);
  if (!r.ok) throw new Error(`Upstream ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  await mkdir(ASSET_CACHE_DIR, { recursive: true });
  const tmp = `${assetPath(key)}.${process.pid}.tmp`;
  await writeFile(tmp, buf);
  await rename(tmp, assetPath(key));
  return buf;
}

async function getAsset(key) {
  try {
    return await readFile(assetPath(key));
  } catch {
    if (!assetPending.has(key)) {
      assetPending.set(key, downloadAsset(key).finally(() => assetPending.delete(key)));
    }
    return assetPending.get(key);
  }
}

app.get('/api/assets/:key', async (req, res) => {
  if (!Object.hasOwn(ASSETS, req.params.key)) return res.status(404).json({ error: 'Imagen no encontrada' });
  try {
    const buf = await getAsset(req.params.key);
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.send(buf);
  } catch (err) {
    console.error('Asset proxy error:', err.message);
    res.status(502).json({ error: 'Upstream image error' });
  }
});

// Menú del Bufé criollo (categorías, productos con precio e imágenes, y modelos de plato)
app.get('/api/menu', async (req, res) => {
  try {
    const menu = await loadMenu();
    const combos = publicCombos((await getSettings()).combos, indexMenu(menu));
    res.setHeader('Cache-Control', 'no-cache');
    res.json({ ...menu, combos, deliveryFee: DELIVERY_FEE, locations: LOCATIONS, tips: ALLOWED_TIPS });
  } catch (err) {
    console.error('Error leyendo el menú:', err.message);
    res.status(503).json({ error: 'No se pudo cargar el menú. Intenta de nuevo.' });
  }
});

// Fotos subidas desde el panel admin (nombres con fecha: se pueden guardar en caché mucho tiempo)
app.use('/api/uploads', express.static(UPLOADS_DIR, { maxAge: '30d', immutable: true, fallthrough: false }));
// Panel del dueño: categorías, platos, fotos y porciones del día
app.use('/api/store', storeRouter);
app.use('/api/admin', adminRouter);
// Cuentas de clientes (y entrada del dueño desde la tienda)
app.use('/api/account', accountsRouter);
// Seguimiento del pedido (cliente) y enlace del repartidor
app.use('/api/orders', trackRouter);
app.use('/api/courier', courierRouter);

// Pedidos: evita que un bot llene la cocina de pedidos falsos y vacíe las bandejas.
// - intentos (válidos o no): 30 cada 10 min por IP
// - pedidos creados: 6 cada 15 min por IP (una familia pidiendo varias veces sigue pudiendo)
const orderTries = limiter({ max: 30, windowMs: 10 * 60_000 });
const ordersMade = limiter({ max: 6, windowMs: 15 * 60_000 });
const tooMany = (res, lim, msg) => res.status(429).set('Retry-After', String(lim.retryAfter)).json({ error: `${msg} ${waitText(lim.retryAfter)}` });

app.post('/api/orders', async (req, res) => {
  const tries = orderTries.hit(req.ip);
  if (!tries.ok) return tooMany(res, tries, 'Demasiados intentos seguidos.');
  const made = ordersMade.check(req.ip);
  if (!made.ok) return tooMany(res, made, 'Ya hiciste varios pedidos hace poco. Si necesitas algo más, escríbenos por WhatsApp.');
  // Un cupón dentro del pedido cuenta como un intento de cupón (no se pueden probar códigos por aquí)
  if (req.body?.couponCode) {
    const lim = couponLimit.hit(req.ip);
    if (!lim.ok) return tooMany(res, lim, 'Demasiados intentos con cupones.');
  }
  // Fuera de horario o con la tienda en pausa no se reciben pedidos (salvo uno programado para cuando abramos)
  let scheduledFor = null;
  try {
    const settings = await getSettings();
    const st = storeStatus(settings);
    if (req.body?.scheduledFor) {
      if (st.reason === 'paused') return res.status(409).json({ error: st.message, closed: true });
      const sc = checkSchedule(settings, req.body.scheduledFor);
      if (!sc.ok) return res.status(400).json({ error: sc.error, schedule: true });
      scheduledFor = sc.at;
    } else if (!st.open) return res.status(409).json({ error: st.message, closed: true });
  } catch (err) {
    console.error('Error leyendo el horario:', err.message);
  }
  let result;
  if (req.body && (req.body.kind === 'bufe' || req.body.kind === 'pedido')) {
    try {
      const index = indexMenu(await loadMenu());
      result =
        req.body.kind === 'pedido'
          ? validateCartOrder(req.body, index, { combos: (await getSettings()).combos || [] })
          : validateBufeOrder(req.body, index);
    } catch (err) {
      console.error('Error leyendo el menú:', err.message);
      return res.status(503).json({ error: 'No se pudo validar el pedido. Intenta de nuevo.' });
    }
  } else {
    result = validateOrder(req.body);
  }
  if (!result.ok) return res.status(400).json({ error: result.error });
  try {
    const c = await applyCoupon(result.order, req.body.couponCode);
    if (!c.ok) return res.status(400).json({ error: c.error, coupon: true });
  } catch (err) {
    console.error('Error leyendo el cupón:', err.message);
    return res.status(503).json({ error: 'No se pudo revisar el cupón. Intenta de nuevo.' });
  }

  // Si el cliente inició sesión, el pedido queda en su cuenta
  let customer = null;
  try {
    customer = await customerFromRequest(req);
  } catch (err) {
    console.error('Error leyendo la sesión del cliente:', err.message);
  }
  result.order.customerId = customer?.id || null;
  result.order.scheduledFor = scheduledFor;
  // Puntos de cliente frecuente: canje al pagar y lo que gana al recibirlo
  const loyaltyOn = (await getSettings().catch(() => ({}))).loyalty !== false;
  if (Number(req.body.usePoints) > 0) {
    if (!customer) return res.status(400).json({ error: 'Inicia sesión para usar tus puntos.', points: true });
    if (!loyaltyOn) return res.status(400).json({ error: 'Los puntos no están activos ahora.', points: true });
    const o = result.order;
    const r = redeem(Number(req.body.usePoints), Number(customer.points || 0), o.subtotal - (o.discount || 0));
    if (!r.ok) return res.status(400).json({ error: r.error, points: true });
    o.pointsUsed = r.points;
    o.pointsValue = r.value;
    o.total = Math.round((o.total - r.value) * 100) / 100;
  }
  if (customer && loyaltyOn) result.order.pointsEarned = pointsFor(result.order);
  // Copia de cómo lo armó, para el botón "Pedir de nuevo"
  if (req.body.kind === 'pedido') result.order.cart = cleanCart(req.body.cart);
  // Código privado para seguir el pedido (sirve aunque el cliente no tenga cuenta); se guarda solo su hash
  const { token: trackToken, hash } = newToken();
  result.order.trackHash = hash;

  let orderNumber;
  try {
    orderNumber = await saveOrder(result.order);
    ordersMade.hit(req.ip);
    invalidateMenu(); // las bandejas se ven más vacías para el siguiente cliente
    if (customer) await rememberCheckout(customer.id, result.order).catch((e) => console.error('Cuentas:', e.message));
  } catch (err) {
    if (err instanceof StockError) {
      invalidateMenu();
      return res.status(409).json({ error: err.message, stock: true });
    }
    console.error('Error guardando el pedido:', err.message);
    return res.status(500).json({ error: 'No se pudo guardar tu pedido. Intenta de nuevo.' });
  }

  console.log(`Nuevo pedido ${orderNumber} (${result.order.kind}): S/ ${result.order.total.toFixed(2)} (${result.order.deliveryMode})`);
  res.status(201).json({
    orderNumber,
    trackToken,
    status: 'pending',
    total: result.order.total,
    deliveryMode: result.order.deliveryMode,
    location: result.order.location,
    tipPct: result.order.tipPct,
    discount: result.order.discount,
    paymentMethod: result.order.paymentMethod,
    scheduledFor,
    pointsUsed: result.order.pointsUsed || 0,
    pointsValue: result.order.pointsValue || 0,
    pointsEarned: result.order.pointsEarned || 0,
  });
});

app.listen(config.port, async () => {
  console.log(`Backend escuchando en http://localhost:${config.port}`);
  // Llenar las bandejas cada día a la hora que eligió el dueño (un solo temporizador para todo el servidor)
  setInterval(() => maybeResetStock().catch((e) => console.error('Stock del día:', e.message)), 60_000);
  // Precarga en segundo plano las imágenes que aún no están en el disco
  Promise.allSettled(Object.keys(ASSETS).map(getAsset)).then((r) => {
    const fallidas = r.filter((x) => x.status === 'rejected').length;
    if (fallidas) console.error(`No se pudieron precargar ${fallidas} imágenes de la escena`);
  });
  try {
    await pingDb();
    console.log(`Conectado a MySQL (${config.db.host}:${config.db.port}/${config.db.name})`);
  } catch (err) {
    console.error(`No se pudo conectar a MySQL: ${err.message}. Revisa DB_* en backend/.env y ejecuta "npm run db:init".`);
  }
});

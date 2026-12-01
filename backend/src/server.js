import express from 'express';
import { config } from './config.js';
import { ALLOWED_TIPS, ASSETS, DELIVERY_FEE, LOCATIONS } from './menu.js';
import { validateBufeOrder, validateOrder } from './orders.js';
import { indexMenu, loadMenu } from './catalog.js';
import { pingDb, saveOrder } from './db.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));

// CORS solo para el origen del frontend
app.use((req, res, next) => {
  if (req.headers.origin === config.corsOrigin) {
    res.setHeader('Access-Control-Allow-Origin', config.corsOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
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
app.get('/api/assets/:key', async (req, res) => {
  const asset = Object.hasOwn(ASSETS, req.params.key) ? ASSETS[req.params.key] : null;
  if (!asset) return res.status(404).json({ error: 'Imagen no encontrada' });

  const cdnUrl = config.assetCdnBase + asset.file;
  const upstream = config.imageOptimizerUrl
    ? `${config.imageOptimizerUrl}?default=1&output=webp&url=${encodeURIComponent(cdnUrl)}&w=${asset.w}&q=86`
    : cdnUrl;

  try {
    const r = await fetch(upstream);
    if (!r.ok) return res.status(502).json({ error: 'Upstream image error' });
    res.setHeader('Content-Type', r.headers.get('content-type') || 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(await r.arrayBuffer()));
  } catch (err) {
    console.error('Asset proxy error:', err.message);
    res.status(502).json({ error: 'Upstream image error' });
  }
});

// Menú del Bufé criollo (categorías, productos con precio e imágenes, y modelos de plato)
app.get('/api/menu', async (req, res) => {
  try {
    const menu = await loadMenu();
    res.setHeader('Cache-Control', 'no-cache');
    res.json({ ...menu, deliveryFee: DELIVERY_FEE, locations: LOCATIONS, tips: ALLOWED_TIPS });
  } catch (err) {
    console.error('Error leyendo el menú:', err.message);
    res.status(503).json({ error: 'No se pudo cargar el menú. Intenta de nuevo.' });
  }
});

app.post('/api/orders', async (req, res) => {
  let result;
  if (req.body && req.body.kind === 'bufe') {
    try {
      result = validateBufeOrder(req.body, indexMenu(await loadMenu()));
    } catch (err) {
      console.error('Error leyendo el menú:', err.message);
      return res.status(503).json({ error: 'No se pudo validar el pedido. Intenta de nuevo.' });
    }
  } else {
    result = validateOrder(req.body);
  }
  if (!result.ok) return res.status(400).json({ error: result.error });

  let orderNumber;
  try {
    orderNumber = await saveOrder(result.order);
  } catch (err) {
    console.error('Error guardando el pedido:', err.message);
    return res.status(500).json({ error: 'No se pudo guardar tu pedido. Intenta de nuevo.' });
  }

  console.log(`Nuevo pedido ${orderNumber} (${result.order.kind}): S/ ${result.order.total.toFixed(2)} (${result.order.deliveryMode})`);
  res.status(201).json({
    orderNumber,
    total: result.order.total,
    deliveryMode: result.order.deliveryMode,
    location: result.order.location,
    tipPct: result.order.tipPct,
  });
});

app.listen(config.port, async () => {
  console.log(`Backend escuchando en http://localhost:${config.port}`);
  try {
    await pingDb();
    console.log(`Conectado a MySQL (${config.db.host}:${config.db.port}/${config.db.name})`);
  } catch (err) {
    console.error(`No se pudo conectar a MySQL: ${err.message}. Revisa DB_* en backend/.env y ejecuta "npm run db:init".`);
  }
});

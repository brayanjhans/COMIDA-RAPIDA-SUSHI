import express from 'express';
import { config } from './config.js';
import { ASSETS } from './menu.js';
import { validateOrder } from './orders.js';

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

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

// Proxy de imágenes: el navegador solo ve /api/assets/<clave>; la URL real del CDN queda en el servidor.
app.get('/api/assets/:key', async (req, res) => {
  const asset = Object.hasOwn(ASSETS, req.params.key) ? ASSETS[req.params.key] : null;
  if (!asset) return res.status(404).json({ error: 'Asset not found' });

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

let orderCounter = 2481;

app.post('/api/orders', (req, res) => {
  const result = validateOrder(req.body);
  if (!result.ok) return res.status(400).json({ error: result.error });

  const orderNumber = `PP-${orderCounter++}`;
  console.log(`Nuevo pedido ${orderNumber}: $${result.order.total.toFixed(2)} (${result.order.deliveryMode})`);
  res.status(201).json({
    orderNumber,
    total: result.order.total,
    deliveryMode: result.order.deliveryMode,
    location: result.order.location,
    tipPct: result.order.tipPct,
  });
});

app.listen(config.port, () => {
  console.log(`Backend escuchando en http://localhost:${config.port}`);
});

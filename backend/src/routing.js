// Ruta por las calles y tiempo de llegada (para el seguimiento estilo Uber).
// Usa un servidor OSRM (ROUTING_URL). Si no responde o está apagado (ROUTING_URL=off),
// se estima con la distancia en línea recta y una velocidad promedio de moto en ciudad.
import { distanceKm } from './deliveryRules.js';

const ROUTING_URL = (process.env.ROUTING_URL ?? 'https://router.project-osrm.org').replace(/\/+$/, '');
const ENABLED = ROUTING_URL && !/^(off|false|0|no)$/i.test(ROUTING_URL);
const AVG_KMH = Number(process.env.DELIVERY_AVG_KMH) || 22; // moto en la ciudad, con tráfico
const STREET_FACTOR = 1.35; // las calles no van en línea recta
const CACHE_MAX = 500;
const TTL_MS = 60_000;

const cache = new Map(); // clave -> { at, value }
const key = (a, b) => [a.lat, a.lng, b.lat, b.lng].map((n) => n.toFixed(4)).join(','); // ~10 m

function estimate(from, to) {
  const km = distanceKm(from, to) * STREET_FACTOR;
  return { coords: [[from.lat, from.lng], [to.lat, to.lng]], km, minutes: (km / AVG_KMH) * 60, exact: false };
}

/** { coords: [[lat, lng], ...], km, minutes, exact } — nunca lanza error. */
export async function route(from, to) {
  const k = key(from, to);
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;

  let value = estimate(from, to);
  if (ENABLED) {
    try {
      const url = `${ROUTING_URL}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
      const res = await fetch(url, { signal: AbortSignal.timeout(2500), headers: { 'User-Agent': 'PokePal-delivery/1.0' } });
      if (res.ok) {
        const data = await res.json();
        const r = data.routes?.[0];
        if (r?.geometry?.coordinates?.length) {
          value = {
            coords: r.geometry.coordinates.map(([lng, lat]) => [Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5]),
            km: r.distance / 1000,
            // OSRM calcula para auto; una moto en Lima va algo más rápido entre el tráfico
            minutes: (r.duration / 60) * 0.9,
            exact: true,
          };
        }
      }
    } catch {
      /* sin servicio de rutas: se usa la estimación */
    }
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(k, { at: Date.now(), value });
  return value;
}

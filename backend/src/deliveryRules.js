// Reglas puras del delivery: dirección escrita por el cliente, ubicación en el mapa y zona de reparto.

/** Locales de recojo con su ubicación (para el mapa y para medir la zona de reparto). */
export const STORES = [
  { name: 'Poke Pal — Miraflores (listo en 15 min)', lat: -12.121948, lng: -77.029651 },
  { name: 'Poke Pal — San Isidro (listo en 20 min)', lat: -12.097573, lng: -77.036391 },
];

/** Hasta cuántos km del local más cercano se reparte. */
export const DELIVERY_RADIUS_KM = Number(process.env.DELIVERY_RADIUS_KM) || 10;

const clean = (v, max) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max + 1) : '');

/** Distancia en km entre dos puntos (fórmula del haversine). */
export function distanceKm(a, b) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function nearestStore(point, stores = STORES) {
  let best = null;
  for (const s of stores) {
    const km = distanceKm(point, s);
    if (!best || km < best.km) best = { store: s, km };
  }
  return best;
}

/** Latitud/longitud válidas o null. Se redondean a 6 decimales (~10 cm). */
export function cleanPoint(lat, lng) {
  const a = Number(lat);
  const b = Number(lng);
  if (lat == null || lng == null || lat === '' || lng === '') return null;
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  return { lat: Math.round(a * 1e6) / 1e6, lng: Math.round(b * 1e6) / 1e6 };
}

/**
 * Dirección de delivery escrita por el cliente.
 * body: { location, addressRef, lat, lng } — la ubicación del mapa es opcional pero, si viene, debe estar en la zona.
 * Devuelve { ok: true, value } o { ok: false, error }.
 */
export function validateDelivery(body, { radiusKm = DELIVERY_RADIUS_KM, stores = STORES } = {}) {
  const location = clean(body.location, 150);
  if (location.length < 6) return { ok: false, error: 'Escribe tu dirección (calle, número y distrito).' };
  if (location.length > 150) return { ok: false, error: 'La dirección es muy larga (máximo 150 letras).' };
  const addressRef = clean(body.addressRef, 150);
  if (addressRef.length > 150) return { ok: false, error: 'La referencia es muy larga (máximo 150 letras).' };

  const hasPoint = body.lat != null && body.lat !== '';
  const point = hasPoint ? cleanPoint(body.lat, body.lng) : null;
  if (hasPoint && !point) return { ok: false, error: 'La ubicación del mapa no es válida. Vuelve a marcarla.' };
  if (point) {
    const near = nearestStore(point, stores);
    if (near && near.km > radiusKm) {
      return { ok: false, error: `Esa ubicación está a ${near.km.toFixed(1)} km: por ahora repartimos hasta ${radiusKm} km de nuestros locales.` };
    }
  }
  return { ok: true, value: { location, addressRef: addressRef || null, lat: point?.lat ?? null, lng: point?.lng ?? null } };
}

/** Minutos que tarda la cocina: lo dice el local ("listo en 15 min") o PREP_MINUTES (15 por defecto). */
export function prepMinutes(location) {
  const m = /listo en (\d{1,3}) ?min/i.exec(String(location || ''));
  return m ? Number(m[1]) : Number(process.env.PREP_MINUTES) || 15;
}

/** Hora estimada en que la cocina termina (nunca antes de "ahora + 2 min" si aún no está listo). */
export function readyAt(createdAt, location, now = Date.now()) {
  const t = new Date(createdAt).getTime() + prepMinutes(location) * 60_000;
  return new Date(Math.max(t, now + 2 * 60_000));
}

// Mapas con Leaflet + OpenStreetMap (sin clave). Lo usan el checkout, el seguimiento y la página del repartidor.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export const LIMA = { lat: -12.1105, lng: -77.0335 };

/** Pin con un emoji (no depende de imágenes de Leaflet). kind: casa | moto | local */
export function pin(kind) {
  const emoji = { casa: '🏠', moto: '🛵', local: '🍽️' }[kind] || '📍';
  return L.divIcon({
    className: `map-pin pin-${kind}`,
    html: `<span><i>${emoji}</i></span>`,
    iconSize: [38, 38],
    iconAnchor: [19, 36],
  });
}

export function makeMap(el, { center = LIMA, zoom = 14, interactive = true } = {}) {
  const map = L.map(el, {
    center: [center.lat, center.lng],
    zoom,
    zoomControl: interactive,
    dragging: interactive,
    scrollWheelZoom: false, // no secuestra el scroll de la página
    touchZoom: interactive,
    doubleClickZoom: interactive,
    attributionControl: true,
  });
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);
  map.attributionControl.setPrefix(false);
  // Si el contenedor cambió de tamaño (overlay que se abre), Leaflet debe volver a medir
  const ro = new ResizeObserver(() => map.invalidateSize());
  ro.observe(el);
  map.on('unload', () => ro.disconnect());
  return map;
}

export function marker(map, point, kind, opts = {}) {
  return L.marker([point.lat, point.lng], { icon: pin(kind), keyboard: false, ...opts }).addTo(map);
}

/** Encuadra todos los puntos que existan. */
export function fit(map, points, maxZoom = 16) {
  const pts = points.filter(Boolean).map((p) => [p.lat, p.lng]);
  if (!pts.length) return;
  if (pts.length === 1) map.setView(pts[0], Math.min(maxZoom, 16));
  else map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom });
}

export const directionsUrl = (p) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;
export const placeUrl = (p) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;

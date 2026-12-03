// Mapas con Leaflet + OpenStreetMap (sin clave). Lo usan el checkout, el seguimiento y la página del repartidor.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export const LIMA = { lat: -12.1105, lng: -77.0335 };

// Íconos dibujados (SVG) para la casa del cliente y el local
const SVG = {
  casa: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2 2.8 11h2.7v9h5v-5.6h3v5.6h5v-9h2.7z" fill="currentColor"/></svg>',
  local:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11h18a9 9 0 0 1-18 0z" fill="currentColor"/><path d="M8 9.5c0-2 1.5-2.4 1.5-4.2M12 9.5c0-2 1.5-2.4 1.5-4.2M16 9.5c0-2 1.5-2.4 1.5-4.2" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>',
};
const MOTO_IMG = '/img/mapa/moto.webp';

/** Pin del mapa. kind: casa | local | moto (la moto es una foto vista desde arriba que gira con el rumbo). */
export function pin(kind, { label } = {}) {
  if (kind === 'moto') {
    return L.divIcon({
      className: 'map-moto',
      html: `<span class="mm-halo"></span><img class="mm-img" src="${MOTO_IMG}" alt="" draggable="false" />`,
      iconSize: [56, 56],
      iconAnchor: [28, 28],
    });
  }
  return L.divIcon({
    className: `map-pin pin-${kind}`,
    html: `${label ? `<b class="pin-label">${label}</b>` : ''}<span>${SVG[kind] || SVG.casa}</span>`,
    iconSize: [40, 48],
    iconAnchor: [20, 46],
  });
}

/** Gira la moto hacia su rumbo (grados desde el norte). */
export function setHeading(m, deg) {
  m.getElement()?.querySelector('.mm-img')?.style.setProperty('--deg', `${Math.round(deg)}deg`);
}

/** Rumbo en grados entre dos puntos. */
export function bearing(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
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
  // Mapa de OpenStreetMap (sin clave). En producción se puede cambiar con VITE_MAP_TILES.
  L.tileLayer(import.meta.env.VITE_MAP_TILES || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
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

export function marker(map, point, kind, { label, ...opts } = {}) {
  return L.marker([point.lat, point.lng], { icon: pin(kind, { label }), keyboard: false, ...opts }).addTo(map);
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

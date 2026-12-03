// Mapa del seguimiento con dos motores:
// - Google Maps, si hay clave (VITE_GOOGLE_MAPS_KEY en frontend/.env).
// - Leaflet + OpenStreetMap, si no hay clave o Google falla (clave mala, sin internet…).
// Ambos muestran lo mismo: casa, local, moto que gira con el rumbo y la ruta por las calles.
import L from 'leaflet';
import { bearing, makeMap, marker, pin, setHeading } from './mapa.js';

const GOOGLE_KEY = import.meta.env.VITE_GOOGLE_MAPS_KEY || '';
const GOOGLE_MAP_ID = import.meta.env.VITE_GOOGLE_MAP_ID || 'DEMO_MAP_ID';
const ROUTE = { casing: '#ffffff', line: '#0f3b3e', planned: '#0d6a6e' };

// ------------------------------------------------------------
// Carga de Google Maps (una sola vez para toda la página)
// ------------------------------------------------------------
let googleLoad = null;
let googleBroken = false;
const brokenListeners = new Set();
function loadGoogle() {
  if (!GOOGLE_KEY || googleBroken) return Promise.reject(new Error('sin Google Maps'));
  if (googleLoad) return googleLoad;
  googleLoad = new Promise((resolve, reject) => {
    // Google llama a esta función si la clave no sirve (no habilitada, sin facturación, dominio no permitido)
    window.gm_authFailure = () => {
      googleBroken = true;
      console.warn('Google Maps rechazó la clave: se usa OpenStreetMap.');
      brokenListeners.forEach((fn) => fn());
    };
    window.__ppGoogleReady = () => resolve(window.google);
    const s = document.createElement('script');
    s.src =
      `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GOOGLE_KEY)}` +
      '&v=weekly&libraries=marker&loading=async&language=es&region=PE&callback=__ppGoogleReady';
    s.async = true;
    s.onerror = () => {
      googleBroken = true;
      reject(new Error('no cargó Google Maps'));
    };
    document.head.appendChild(s);
  });
  return googleLoad;
}

// El mismo HTML de los pines en los dos motores (lo arma pin() de mapa.js; estilos en seguimiento.css)
function pinElement(kind, label) {
  const icon = pin(kind, { label }).options;
  const el = document.createElement('div');
  el.className = `${icon.className} gm`;
  el.innerHTML = icon.html;
  return el;
}

// ------------------------------------------------------------
// Motor Leaflet
// ------------------------------------------------------------
function leafletEngine(el, { center, zoom, controlsRight }) {
  const map = makeMap(el, { center, zoom });
  map.zoomControl.setPosition(controlsRight ? 'topright' : 'topleft');
  const marks = {};
  let lines = [];
  return {
    kind: 'leaflet',
    onUserMove(fn) {
      map.on('dragstart', fn);
    },
    place(kind, p, label, z) {
      const m = marks[kind];
      if (m && (!p || m._lab !== label)) {
        m.remove();
        delete marks[kind];
      }
      if (p && !marks[kind]) {
        marks[kind] = marker(map, p, kind, { label, zIndexOffset: z });
        marks[kind]._lab = label;
      }
    },
    courierCreate(p) {
      marks.moto = marker(map, p, 'moto', { zIndexOffset: 1000 });
    },
    courierPos: () => marks.moto && marks.moto.getLatLng(),
    courierSet(p) {
      marks.moto?.setLatLng([p.lat, p.lng]);
    },
    courierHeading(deg) {
      if (marks.moto) setHeading(marks.moto, deg);
    },
    courierRemove() {
      marks.moto?.remove();
      delete marks.moto;
    },
    route(coords, planned) {
      lines.forEach((l) => l.remove());
      lines = [];
      if (!coords?.length) return;
      lines = [
        L.polyline(coords, { color: ROUTE.casing, weight: 11, opacity: 1, interactive: false }).addTo(map),
        L.polyline(coords, {
          color: planned ? ROUTE.planned : ROUTE.line,
          weight: 6,
          opacity: 1,
          interactive: false,
          lineCap: 'round',
          dashArray: planned ? '2 11' : null,
        }).addTo(map),
      ];
    },
    frame(points, pad) {
      if (points.length === 1) return map.setView(points[0], 16, { animate: true });
      map.fitBounds(L.latLngBounds(points), {
        paddingTopLeft: [pad.left, pad.top],
        paddingBottomRight: [pad.right, pad.bottom],
        maxZoom: 16,
        animate: true,
      });
    },
    destroy() {
      map.remove();
    },
  };
}

// ------------------------------------------------------------
// Motor Google Maps
// ------------------------------------------------------------
function googleEngine(el, g, { center, zoom, controlsRight, full }) {
  el.innerHTML = '';
  const map = new g.maps.Map(el, {
    center,
    zoom,
    mapId: GOOGLE_MAP_ID,
    disableDefaultUI: true,
    zoomControl: true,
    zoomControlOptions: { position: controlsRight ? g.maps.ControlPosition.RIGHT_TOP : g.maps.ControlPosition.LEFT_TOP },
    clickableIcons: false,
    gestureHandling: full ? 'greedy' : 'cooperative',
  });
  const { AdvancedMarkerElement } = g.maps.marker;
  const marks = {};
  let lines = [];
  const add = (p, content, z) => new AdvancedMarkerElement({ map, position: p, content, zIndex: z });
  return {
    kind: 'google',
    onUserMove(fn) {
      map.addListener('dragstart', fn);
    },
    place(kind, p, label, z) {
      const m = marks[kind];
      if (m && (!p || m._lab !== label)) {
        m.map = null;
        delete marks[kind];
      }
      if (p && !marks[kind]) {
        const content = pinElement(kind, label);
        marks[kind] = add(p, content, z);
        marks[kind]._lab = label;
      }
    },
    courierCreate(p) {
      marks.moto = add(p, pinElement('moto'), 1000);
    },
    courierPos() {
      const pos = marks.moto?.position;
      if (!pos) return null;
      return typeof pos.lat === 'function' ? { lat: pos.lat(), lng: pos.lng() } : pos;
    },
    courierSet(p) {
      if (marks.moto) marks.moto.position = p;
    },
    courierHeading(deg) {
      marks.moto?.content?.querySelector('.mm-img')?.style.setProperty('--deg', `${Math.round(deg)}deg`);
    },
    courierRemove() {
      if (marks.moto) marks.moto.map = null;
      delete marks.moto;
    },
    route(coords, planned) {
      lines.forEach((l) => l.setMap(null));
      lines = [];
      if (!coords?.length) return;
      const path = coords.map(([lat, lng]) => ({ lat, lng }));
      lines.push(new g.maps.Polyline({ map, path, strokeColor: ROUTE.casing, strokeOpacity: 1, strokeWeight: 11, clickable: false, zIndex: 1 }));
      if (planned) {
        lines.push(
          new g.maps.Polyline({
            map,
            path,
            strokeOpacity: 0,
            clickable: false,
            zIndex: 2,
            icons: [{ icon: { path: g.maps.SymbolPath.CIRCLE, scale: 3, fillColor: ROUTE.planned, fillOpacity: 1, strokeOpacity: 0 }, offset: '0', repeat: '12px' }],
          }),
        );
      } else {
        lines.push(new g.maps.Polyline({ map, path, strokeColor: ROUTE.line, strokeOpacity: 1, strokeWeight: 6, clickable: false, zIndex: 2 }));
      }
    },
    frame(points, pad) {
      if (points.length === 1) {
        map.panTo({ lat: points[0][0], lng: points[0][1] });
        map.setZoom(16);
        return;
      }
      const b = new g.maps.LatLngBounds();
      points.forEach(([lat, lng]) => b.extend({ lat, lng }));
      map.fitBounds(b, pad);
      g.maps.event.addListenerOnce(map, 'idle', () => {
        if (map.getZoom() > 16) map.setZoom(16);
      });
    },
    destroy() {
      Object.values(marks).forEach((m) => (m.map = null));
      lines.forEach((l) => l.setMap(null));
      g.maps.event.clearInstanceListeners(map);
      el.innerHTML = '';
    },
  };
}

// ------------------------------------------------------------
// Mapa del seguimiento: guarda lo que muestra para poder cambiar de motor sin perder nada
// ------------------------------------------------------------
export function createTrackMap(el, { center, zoom = 15, controlsRight = false, full = false }) {
  const opts = { center, zoom, controlsRight, full };
  const state = { places: {}, courier: null, heading: 0, route: null, planned: false, frame: null };
  const moveFns = [];
  let anim = 0;
  let alive = true;
  let eng = leafletEngine(el, opts);

  function replay() {
    moveFns.forEach((fn) => eng.onUserMove(fn));
    for (const [kind, v] of Object.entries(state.places)) eng.place(kind, v.p, v.label, v.z);
    if (state.courier) {
      eng.courierCreate(state.courier);
      eng.courierHeading(state.heading);
    }
    eng.route(state.route, state.planned);
    if (state.frame) eng.frame(...state.frame);
  }
  function swap(next) {
    cancelAnimationFrame(anim);
    eng.destroy();
    eng = next();
    replay();
  }

  // Si hay clave, se pasa a Google en cuanto carga (mientras tanto se ve OpenStreetMap)
  loadGoogle()
    .then((g) => {
      if (!alive || googleBroken) return;
      swap(() => googleEngine(el, g, opts));
      el.classList.add('is-google');
    })
    .catch(() => {});
  const onBroken = () => {
    if (!alive || eng.kind !== 'google') return;
    el.classList.remove('is-google');
    swap(() => leafletEngine(el, opts));
  };
  brokenListeners.add(onBroken);

  return {
    get engine() {
      return eng.kind;
    },
    onUserMove(fn) {
      moveFns.push(fn);
      eng.onUserMove(fn);
    },
    /** kind: casa | local. p null = quitar. */
    place(kind, p, label = '', z = 0) {
      if (p) state.places[kind] = { p, label, z };
      else delete state.places[kind];
      eng.place(kind, p, label, z);
    },
    /** Posición del repartidor (null = quitar). La primera vez apunta hacia `toward`; luego se desliza y gira. */
    courier(p, toward) {
      if (!p) {
        cancelAnimationFrame(anim);
        state.courier = null;
        eng.courierRemove();
        return;
      }
      if (!state.courier) {
        state.courier = p;
        eng.courierCreate(p);
        if (toward) state.heading = bearing(p, toward);
        eng.courierHeading(state.heading);
        return;
      }
      const from = eng.courierPos() || state.courier;
      if (L.latLng(from.lat, from.lng).distanceTo([p.lat, p.lng]) <= 3) return;
      state.heading = bearing(from, p);
      state.courier = p;
      eng.courierHeading(state.heading);
      cancelAnimationFrame(anim);
      const t0 = performance.now();
      const ms = 3200;
      const step = (t) => {
        const k = Math.min(1, (t - t0) / ms);
        const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
        eng.courierSet({ lat: from.lat + (p.lat - from.lat) * e, lng: from.lng + (p.lng - from.lng) * e });
        if (k < 1) anim = requestAnimationFrame(step);
      };
      anim = requestAnimationFrame(step);
    },
    /** planned = ruta que aún no empieza (punteada); si no, la ruta en curso (línea llena). */
    route(coords, planned = false) {
      state.route = coords?.length ? coords : null;
      state.planned = planned;
      eng.route(state.route, planned);
    },
    /** points: [[lat, lng], ...]; pad: { top, right, bottom, left } en píxeles */
    frame(points, pad) {
      if (!points.length) return;
      state.frame = [points, pad];
      eng.frame(points, pad);
    },
    destroy() {
      alive = false;
      cancelAnimationFrame(anim);
      brokenListeners.delete(onBroken);
      eng.destroy();
    },
  };
}

// Seguimiento del pedido para el cliente: pasos en vivo y, en delivery, el mapa con su casa y el repartidor.
// Funciona aunque el cliente no tenga cuenta: al pedir recibe un código privado que se guarda en este navegador.
import { directionsUrl, fit, makeMap, marker } from './mapa.js';

const KEY = 'pp_pedidos';
const FINAL = ['delivered', 'cancelled'];
const KEEP_FINISHED_MS = 30 * 60 * 1000; // un pedido entregado se deja de mostrar a la media hora

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let api = '/api';
let auth = () => ({});
let notify = () => {};

// ------------------------------------------------------------
// Pedidos que sigue este navegador
// ------------------------------------------------------------
function readTracked() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    const now = Date.now();
    return Array.isArray(list) ? list.filter((o) => o?.number && (!o.finishedAt || now - o.finishedAt < KEEP_FINISHED_MS)) : [];
  } catch {
    return [];
  }
}
function writeTracked(list) {
  localStorage.setItem(KEY, JSON.stringify(list.slice(0, 5)));
}
export function saveTracked({ number, token, deliveryMode }) {
  writeTracked([{ number, token, deliveryMode, status: 'pending' }, ...readTracked().filter((o) => o.number !== number)]);
  refreshPill();
}
function patchTracked(number, patch) {
  const list = readTracked();
  const o = list.find((x) => x.number === number);
  if (!o) return;
  Object.assign(o, patch);
  if (FINAL.includes(o.status) && !o.finishedAt) o.finishedAt = Date.now();
  writeTracked(list);
}
const tokenFor = (number) => readTracked().find((o) => o.number === number)?.token || '';

// ------------------------------------------------------------
// Textos
// ------------------------------------------------------------
function steps(mode) {
  return [
    ['pending', 'Recibido'],
    ['preparing', 'Preparando'],
    ['ready', mode === 'delivery' ? 'En camino' : 'Listo'],
    ['delivered', 'Entregado'],
  ];
}
export function statusLabel(status, mode) {
  if (status === 'cancelled') return 'Cancelado';
  return Object.fromEntries(steps(mode))[status] || status;
}
function message(o) {
  const delivery = o.deliveryMode === 'delivery';
  switch (o.status) {
    case 'pending':
      return 'Recibimos tu pedido. En un momento empezamos a prepararlo.';
    case 'preparing':
      return 'Estamos preparando tu plato en la cocina. 🍳';
    case 'ready':
      if (!delivery) return `¡Tu pedido está listo! Ya puedes recogerlo en ${esc(o.location)}.`;
      return o.courier ? '¡Tu pedido va en camino! Mira en el mapa por dónde va. 🛵' : '¡Tu pedido salió! Verás al repartidor en el mapa cuando comparta su ubicación.';
    case 'delivered':
      return delivery ? 'Pedido entregado. ¡Buen provecho! 🎉' : 'Pedido recogido. ¡Buen provecho! 🎉';
    case 'cancelled':
      return 'Tu pedido fue cancelado. Si tienes dudas, llámanos.';
    default:
      return '';
  }
}

// ------------------------------------------------------------
// Widget de seguimiento (se monta en la confirmación y en la ventana "Mi pedido")
// ------------------------------------------------------------
export function mountTracker(container, number, { onStatus } = {}) {
  let alive = true;
  let timer = null;
  let map = null;
  let marks = {};
  let last = null;
  let fails = 0;

  container.innerHTML = `<div class="trk" aria-live="polite">
      <ol class="trk-steps"></ol>
      <p class="trk-msg">Buscando tu pedido…</p>
      <div class="trk-map-wrap" hidden><div class="trk-map" role="img" aria-label="Mapa del pedido"></div></div>
      <p class="trk-foot"><span class="trk-dot"></span><span class="trk-when">En vivo</span><a class="trk-dir" target="_blank" rel="noopener" hidden>Cómo llegar ↗</a></p>
    </div>`;
  const $ = (s) => container.querySelector(s);

  function paint(o) {
    const list = steps(o.deliveryMode);
    const idx = list.findIndex(([s]) => s === o.status);
    $('.trk').classList.toggle('cancelled', o.status === 'cancelled');
    $('.trk-steps').innerHTML = list
      .map(([s, label], i) => {
        const done = o.status !== 'cancelled' && (i < idx || o.status === 'delivered');
        const now = i === idx && o.status !== 'delivered';
        return `<li class="${done ? 'done' : ''}${now ? ' now' : ''}"><span class="trk-bullet">${done ? '✓' : i + 1}</span><span>${label}</span></li>`;
      })
      .join('');
    $('.trk-msg').innerHTML = message(o);

    // Mapa: delivery = casa (+ repartidor); recojo = el local
    const target = o.deliveryMode === 'delivery' ? o.dest : o.store;
    const wrap = $('.trk-map-wrap');
    const dir = $('.trk-dir');
    if (o.deliveryMode === 'pickup' && o.store) {
      dir.href = directionsUrl(o.store);
      dir.hidden = FINAL.includes(o.status);
    }
    if (!target || o.status === 'cancelled') {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    if (!map) {
      map = makeMap($('.trk-map'), { center: target, zoom: 15 });
    }
    const want = o.deliveryMode === 'delivery' ? { casa: o.dest, moto: o.courier } : { local: o.store };
    for (const [kind, p] of Object.entries(want)) {
      if (!p) {
        marks[kind]?.remove();
        delete marks[kind];
      } else if (marks[kind]) marks[kind].setLatLng([p.lat, p.lng]);
      else marks[kind] = marker(map, p, kind);
    }
    if (!last || Boolean(last.courier) !== Boolean(o.courier)) fit(map, Object.values(want));
    else if (o.courier) fit(map, [o.dest, o.courier]); // sigue al repartidor
  }

  async function poll() {
    if (!alive) return;
    try {
      const token = tokenFor(number);
      const r = await fetch(`${api}/orders/${encodeURIComponent(number)}/track`, {
        headers: { ...(token ? { 'X-Track-Token': token } : {}), ...auth() },
        cache: 'no-store',
      });
      if (r.status === 404) {
        $('.trk-msg').textContent = 'No encontramos este pedido en este navegador.';
        return;
      }
      if (!r.ok) throw new Error(String(r.status));
      const o = await r.json();
      fails = 0;
      $('.trk-foot').classList.remove('off');
      $('.trk-when').textContent = FINAL.includes(o.status) ? 'Seguimiento terminado' : 'En vivo · se actualiza solo';
      if (last && last.status !== o.status) onStatus?.(o, last.status);
      patchTracked(number, { status: o.status, deliveryMode: o.deliveryMode });
      paint(o);
      last = o;
      if (FINAL.includes(o.status)) return; // ya no hace falta seguir preguntando
    } catch {
      fails++;
      $('.trk-foot').classList.add('off');
      $('.trk-when').textContent = 'Sin conexión, reintentando…';
    }
    // Más seguido cuando el repartidor está en camino
    const ms = last?.status === 'ready' && last?.deliveryMode === 'delivery' ? 4000 : 8000;
    timer = setTimeout(poll, document.hidden ? ms * 4 : Math.min(ms * (1 + fails), 30000));
  }
  const onVisible = () => {
    if (!document.hidden && alive && last && !FINAL.includes(last.status)) {
      clearTimeout(timer);
      poll();
    }
  };
  document.addEventListener('visibilitychange', onVisible);
  poll();

  return {
    destroy() {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      map?.remove();
      map = null;
    },
  };
}

// ------------------------------------------------------------
// Botón flotante "Mi pedido" + ventana con el seguimiento
// ------------------------------------------------------------
let pill = null;
let overlay = null;
let current = null;
let pillTimer = null;

function onStatusChange(o) {
  notify(`Tu pedido #${o.number}: ${statusLabel(o.status, o.deliveryMode)}`);
  navigator.vibrate?.(180);
  refreshPill();
}

export function openTracker(number) {
  if (!overlay) return;
  current?.destroy();
  overlay.querySelector('.trk-title').textContent = `Pedido #${number}`;
  current = mountTracker(overlay.querySelector('.trk-body'), number, { onStatus: onStatusChange });
  overlay.classList.add('show');
  overlay.setAttribute('aria-hidden', 'false');
  overlay.querySelector('.trk-close').focus();
}
function closeTracker() {
  overlay.classList.remove('show');
  overlay.setAttribute('aria-hidden', 'true');
  current?.destroy();
  current = null;
  refreshPill();
}
export const trackerOpen = () => Boolean(overlay?.classList.contains('show'));

/** Muestra el pedido más reciente que aún no se entrega (y consulta su estado de vez en cuando). */
export async function refreshPill() {
  if (!pill) return;
  const active = readTracked().find((o) => !FINAL.includes(o.status));
  if (!active) {
    pill.hidden = true;
    return;
  }
  pill.hidden = false;
  pill.dataset.number = active.number;
  pill.querySelector('.tp-num').textContent = `#${active.number}`;
  pill.querySelector('.tp-status').textContent = statusLabel(active.status, active.deliveryMode);
  pill.dataset.status = active.status;
}

async function checkPill() {
  const active = readTracked().find((o) => !FINAL.includes(o.status));
  if (active && !trackerOpen()) {
    try {
      const r = await fetch(`${api}/orders/${encodeURIComponent(active.number)}/track`, {
        headers: { ...(active.token ? { 'X-Track-Token': active.token } : {}), ...auth() },
        cache: 'no-store',
      });
      if (r.status === 404) patchTracked(active.number, { status: 'cancelled' });
      else if (r.ok) {
        const o = await r.json();
        if (o.status !== active.status) onStatusChange(o);
        patchTracked(active.number, { status: o.status });
      }
    } catch {
      /* sin conexión: se reintenta luego */
    }
    refreshPill();
  }
  clearTimeout(pillTimer);
  pillTimer = setTimeout(checkPill, document.hidden ? 60000 : 15000);
}

export function initSeguimiento({ apiBase = '/api', authHeaders = () => ({}), toast = () => {} } = {}) {
  api = apiBase;
  auth = authHeaders;
  notify = toast;

  pill = document.createElement('button');
  pill.type = 'button';
  pill.id = 'track-pill';
  pill.hidden = true;
  pill.innerHTML = '<span class="tp-ico" aria-hidden="true">🧾</span><span class="tp-txt">Mi pedido <b class="tp-num"></b></span><span class="tp-status"></span>';
  pill.addEventListener('click', () => openTracker(pill.dataset.number));
  document.body.appendChild(pill);

  overlay = document.createElement('div');
  overlay.id = 'track-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.setAttribute('aria-labelledby', 'trk-title');
  overlay.innerHTML = `<div class="trk-card">
      <button type="button" class="trk-close" aria-label="Cerrar">×</button>
      <p class="trk-kicker">Seguimiento en vivo</p>
      <h2 class="trk-title" id="trk-title">Mi pedido</h2>
      <div class="trk-body"></div>
    </div>`;
  overlay.querySelector('.trk-close').addEventListener('click', closeTracker);
  overlay.addEventListener('click', (e) => e.target === overlay && closeTracker());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && trackerOpen() && closeTracker());
  document.body.appendChild(overlay);

  refreshPill();
  checkPill();
}

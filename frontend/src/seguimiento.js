// Seguimiento del pedido para el cliente: pasos en vivo y, en delivery, el mapa con su casa y el repartidor.
// Funciona aunque el cliente no tenga cuenta: al pedir recibe un código privado que se guarda en este navegador.
import { directionsUrl } from './mapa.js';
import { createTrackMap } from './trackMap.js';

const KEY = 'pp_pedidos';
const FINAL = ['delivered', 'cancelled'];
const KEEP_FINISHED_MS = 30 * 60 * 1000; // un pedido terminado se deja de mostrar a la media hora…
const KEEP_TO_RATE_MS = 12 * 60 * 60 * 1000; // …salvo uno entregado sin calificar (12 h para calificar)
const toRate = (o) => o.status === 'delivered' && !o.rated;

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
    return Array.isArray(list) ? list.filter((o) => o?.number && (!o.finishedAt || now - o.finishedAt < (toRate(o) ? KEEP_TO_RATE_MS : KEEP_FINISHED_MS))) : [];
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
  // Pide permiso una sola vez para avisar cuando cambie el estado del pedido
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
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
/** Últimos pedidos de este navegador (para "Pedir de nuevo" sin cuenta). */
export const trackedOrders = () => readTracked().map((o) => ({ number: o.number, token: o.token || '' }));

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
const hhmm = (d) => new Date(d).toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit' });
const firstName = (s) => String(s || '').trim().split(/\s+/)[0];

/** Titular grande (como "Llega en 7 min") y la línea de abajo. */
function headline(o) {
  const delivery = o.deliveryMode === 'delivery';
  const eta = o.eta;
  switch (o.status) {
    case 'pending':
    case 'preparing': {
      if (eta?.scheduled) {
        return {
          title: `⏰ ${eta.kind === 'arrive' ? 'Llega' : 'Listo'} a las ${hhmm(eta.at)}`,
          sub: o.status === 'pending' ? 'Pedido programado: lo empezamos a preparar a tiempo' : 'Estamos preparando tu pedido 🍳',
        };
      }
      const title = eta ? (eta.kind === 'arrive' ? `Llega aprox. ${hhmm(eta.at)}` : `Listo aprox. ${hhmm(eta.at)}`) : 'Recibimos tu pedido';
      const sub = o.status === 'pending' ? 'El local está confirmando tu pedido' : 'Estamos preparando tu pedido 🍳';
      return { title, sub };
    }
    case 'ready':
      if (!delivery) return { title: '¡Listo para recoger!', sub: esc(o.location) };
      if (eta?.minutes != null) {
        const who = o.courierName ? `${esc(firstName(o.courierName))} va en camino` : 'Tu pedido va en camino';
        return {
          title: eta.minutes <= 1 ? 'Llegando ahora' : `Llega en ${eta.minutes} min`,
          sub: eta.live ? `${who} · ${eta.km < 0.1 ? 'muy cerca' : `${eta.km} km`} · llega ${hhmm(eta.at)}` : `Tu pedido salió del local · llega aprox. ${hhmm(eta.at)}`,
        };
      }
      return { title: 'Tu pedido va en camino', sub: 'Verás al repartidor cuando comparta su ubicación' };
    case 'delivered':
      return { title: delivery ? '¡Entregado!' : '¡Recogido!', sub: 'Buen provecho 🎉 Gracias por pedir en Poke Pal' };
    case 'cancelled':
      return { title: 'Pedido cancelado', sub: 'Si tienes dudas, llámanos' };
    default:
      return { title: '', sub: '' };
  }
}

// ------------------------------------------------------------
// Widget de seguimiento. layout: 'full' (pantalla completa, estilo Uber) o 'compact' (en la confirmación)
// ------------------------------------------------------------
export function mountTracker(container, number, { onStatus, layout = 'compact', onExpand } = {}) {
  let alive = true;
  let timer = null;
  let map = null;
  let last = null;
  let fails = 0;
  let userMoved = false;
  const full = layout === 'full';

  container.innerHTML = `<div class="ub ${full ? 'ub-full' : 'ub-compact'}" aria-live="polite">
      <div class="ub-map-wrap"><div class="ub-map" role="img" aria-label="Mapa del pedido"></div>
        <button type="button" class="ub-recenter" hidden aria-label="Centrar el mapa">◎</button></div>
      <section class="ub-sheet">
        <span class="ub-grip" aria-hidden="true"></span>
        <h3 class="ub-title">Buscando tu pedido…</h3>
        <p class="ub-sub"></p>
        <div class="ub-bars" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
        <p class="ub-stage"></p>
        <div class="ub-courier" hidden>
          <span class="ub-ava" aria-hidden="true"><img src="/img/mapa/moto.webp" alt="" /></span>
          <div><strong class="ub-cname">Tu repartidor</strong><small>Moto de Poke Pal</small></div>
          <span class="ub-live" hidden>En vivo</span>
        </div>
        <form class="ub-rate" hidden>
          <strong class="ub-rate-q">¿Qué tal estuvo tu pedido?</strong>
          <div class="ub-stars" role="radiogroup" aria-label="Calificación">
            ${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" aria-checked="false" data-star="${n}" aria-label="${n} estrella${n > 1 ? 's' : ''}">★</button>`).join('')}
          </div>
          <div class="ub-rate-more" hidden>
            <textarea maxlength="300" rows="2" placeholder="Cuéntanos algo (opcional)" aria-label="Comentario"></textarea>
            <button type="submit" class="ub-rate-send">Enviar</button>
          </div>
          <p class="ub-rate-msg" role="status"></p>
        </form>
        <dl class="ub-details"></dl>
        <p class="ub-foot"><span class="ub-dot"></span><span class="ub-when">En vivo</span>
          <a class="ub-dir" target="_blank" rel="noopener" hidden>Cómo llegar ↗</a>
          ${onExpand ? '<button type="button" class="ub-expand">Ver en pantalla completa ↗</button>' : ''}</p>
      </section>
    </div>`;
  const $ = (s) => container.querySelector(s);
  // Calificación con estrellas cuando el pedido ya llegó
  let stars = 0;
  const paintStars = (n) => container.querySelectorAll('.ub-stars button').forEach((b) => {
    b.classList.toggle('on', Number(b.dataset.star) <= n);
    b.setAttribute('aria-checked', String(Number(b.dataset.star) === n));
  });
  $('.ub-stars').addEventListener('click', (e) => {
    const b = e.target.closest('[data-star]');
    if (!b) return;
    stars = Number(b.dataset.star);
    paintStars(stars);
    $('.ub-rate-more').hidden = false;
    $('.ub-rate textarea').focus();
  });
  $('.ub-rate').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!stars) return;
    const btn = $('.ub-rate-send');
    btn.disabled = true;
    try {
      const token = tokenFor(number);
      const r = await fetch(`${api}/orders/${encodeURIComponent(number)}/rate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Track-Token': token } : {}), ...auth() },
        body: JSON.stringify({ stars, comment: $('.ub-rate textarea').value }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok && r.status !== 409) throw new Error(j.error || 'No se pudo enviar.');
      rated(stars);
    } catch (err) {
      $('.ub-rate-msg').textContent = err.message || 'No se pudo enviar. Intenta de nuevo.';
      btn.disabled = false;
    }
  });
  function rated(n) {
    paintStars(n);
    $('.ub-rate').classList.add('done');
    $('.ub-rate-more').hidden = true;
    $('.ub-rate-q').textContent = '¡Gracias por tu opinión!';
    container.querySelectorAll('.ub-stars button').forEach((b) => (b.disabled = true));
    patchTracked(number, { rated: true });
  }
  $('.ub-expand')?.addEventListener('click', () => onExpand?.());
  $('.ub-recenter').addEventListener('click', () => {
    userMoved = false;
    $('.ub-recenter').hidden = true;
    frame(last);
  });

  // Encuadre: deja libre la parte que tapa la tarjeta
  function frame(o) {
    if (!map || !o) return;
    const pts = [];
    if (o.deliveryMode === 'delivery') {
      if (o.dest) pts.push(o.dest);
      if (o.status === 'ready') pts.push(o.courier || o.store);
      else if (o.store && o.status !== 'delivered') pts.push(o.store);
    } else if (o.store) pts.push(o.store);
    const ll = pts.filter(Boolean).map((p) => [p.lat, p.lng]);
    // La ruta completa también entra en el encuadre
    if (o.route?.length) ll.push(...o.route.filter((_, i) => i % 5 === 0));
    const sheet = $('.ub-sheet');
    const desktop = full && window.innerWidth > 760;
    const pad = full
      ? desktop
        ? { top: 70, left: sheet.offsetWidth + 60, right: 60, bottom: 50 }
        : { top: 90, left: 40, right: 40, bottom: sheet.offsetHeight + 30 }
      : { top: 50, left: 30, right: 30, bottom: 30 };
    map.frame(ll, pad);
  }

  function paint(o) {
    const delivery = o.deliveryMode === 'delivery';
    const list = steps(o.deliveryMode);
    const idx = list.findIndex(([s]) => s === o.status);
    const ub = $('.ub');
    ub.dataset.status = o.status;
    const h = headline(o);
    $('.ub-title').textContent = h.title;
    $('.ub-sub').innerHTML = h.sub;
    container.querySelectorAll('.ub-bars i').forEach((bar, i) => {
      bar.className = o.status === 'cancelled' ? '' : i < idx || o.status === 'delivered' ? 'done' : i === idx ? 'now' : '';
    });
    $('.ub-stage').textContent = o.status === 'cancelled' ? '' : `${idx + 1} de 4 · ${list[idx]?.[1] || ''}`;

    const rateBox = $('.ub-rate');
    rateBox.hidden = o.status !== 'delivered';
    if (o.status === 'delivered' && o.rating && !rateBox.classList.contains('done')) rated(o.rating);

    const showCourier = delivery && o.status === 'ready' && (o.courierName || o.courier);
    $('.ub-courier').hidden = !showCourier;
    if (showCourier) $('.ub-cname').textContent = o.courierName ? firstName(o.courierName) : 'Tu repartidor';
    $('.ub-live').hidden = !o.courier;

    $('.ub-details').innerHTML = full
      ? `<div><dt>${delivery ? 'Entregar en' : 'Recoger en'}</dt><dd>${esc(o.location)}${o.addressRef ? `<small>${esc(o.addressRef)}</small>` : ''}</dd></div>
         <div><dt>Pedido</dt><dd>#${esc(o.number)} · S/ ${Number(o.total).toFixed(2)}</dd></div>`
      : '';
    const dir = $('.ub-dir');
    if (!delivery && o.store && !FINAL.includes(o.status)) {
      dir.href = directionsUrl(o.store);
      dir.hidden = false;
    } else dir.hidden = true;

    // Mapa
    const hasPlace = delivery ? o.dest : o.store;
    $('.ub-map-wrap').hidden = !hasPlace || o.status === 'cancelled';
    if (!hasPlace || o.status === 'cancelled') return;
    if (!map) {
      map = createTrackMap($('.ub-map'), { center: hasPlace, zoom: 15, controlsRight: full, full });
      map.onUserMove(() => {
        userMoved = true;
        $('.ub-recenter').hidden = false;
      });
    }
    const showStore = o.store && (!delivery || ['pending', 'preparing'].includes(o.status) || (o.status === 'ready' && !o.courier));
    const label = delivery && o.eta?.kind === 'arrive' && !FINAL.includes(o.status) ? `Llega ${hhmm(o.eta.at)}` : '';
    map.place('casa', delivery ? o.dest : null, label, 500);
    map.place('local', showStore ? o.store : null, '', 0);
    // Repartidor: aparece mirando hacia el siguiente tramo de la ruta y luego se desliza
    const onTheWay = delivery && o.status === 'ready';
    const next = o.route?.length > 1 ? { lat: o.route[1][0], lng: o.route[1][1] } : o.dest;
    map.courier(onTheWay && o.courier ? o.courier : null, next);
    // Ruta: punteada mientras cocinan (local → casa), llena cuando va en camino
    map.route(delivery && !FINAL.includes(o.status) ? o.route : null, !onTheWay);
    if (!userMoved && (!last || last.status !== o.status || Boolean(last.courier) !== Boolean(o.courier) || o.courier)) frame(o);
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
        $('.ub-title').textContent = 'No encontramos este pedido';
        $('.ub-sub').textContent = 'Este pedido no está guardado en este navegador.';
        return;
      }
      if (!r.ok) throw new Error(String(r.status));
      const o = await r.json();
      fails = 0;
      $('.ub-foot').classList.remove('off');
      $('.ub-when').textContent = FINAL.includes(o.status) ? 'Seguimiento terminado' : 'En vivo';
      if (last && last.status !== o.status) onStatus?.(o, last.status);
      patchTracked(number, { status: o.status, deliveryMode: o.deliveryMode });
      paint(o);
      last = o;
      if (FINAL.includes(o.status)) return;
    } catch {
      fails++;
      $('.ub-foot').classList.add('off');
      $('.ub-when').textContent = 'Sin conexión, reintentando…';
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
      map?.destroy();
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
  // Aviso del sistema si el cliente está en otra pestaña o con el celular bloqueado
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    const title = `Poke Pal · Pedido #${o.number}`;
    const opts = { body: headline(o).title, icon: '/icons/icon-192.png', badge: '/icons/favicon-48.png', tag: `pp-${o.number}` };
    try {
      new Notification(title, opts);
    } catch {
      // En Android (y en la app instalada) los avisos salen desde el service worker
      navigator.serviceWorker?.ready.then((reg) => reg.showNotification(title, opts)).catch(() => {});
    }
  }
  navigator.vibrate?.(180);
  refreshPill();
}

export function openTracker(number) {
  if (!overlay) return;
  current?.destroy();
  overlay.querySelector('.trk-title').textContent = `Pedido #${number}`;
  current = mountTracker(overlay.querySelector('.trk-body'), number, { onStatus: onStatusChange, layout: 'full' });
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
  const list = readTracked();
  const active = list.find((o) => !FINAL.includes(o.status)) || list.find(toRate);
  if (!active) {
    pill.hidden = true;
    return;
  }
  pill.hidden = false;
  pill.dataset.number = active.number;
  pill.querySelector('.tp-num').textContent = `#${active.number}`;
  pill.querySelector('.tp-status').textContent = toRate(active) ? 'Califica ★' : statusLabel(active.status, active.deliveryMode);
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
  pill.innerHTML = '<span class="tp-ico" aria-hidden="true">🛵</span><span class="tp-txt">Seguir pedido <b class="tp-num"></b></span><span class="tp-status"></span>';
  pill.addEventListener('click', () => openTracker(pill.dataset.number));
  document.body.appendChild(pill);

  overlay = document.createElement('div');
  overlay.id = 'track-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.setAttribute('aria-labelledby', 'trk-title');
  overlay.innerHTML = `<div class="trk-card">
      <header class="trk-top">
        <button type="button" class="trk-close" aria-label="Cerrar">←</button>
        <h2 class="trk-title" id="trk-title">Mi pedido</h2>
      </header>
      <div class="trk-body"></div>
    </div>`;
  overlay.querySelector('.trk-close').addEventListener('click', closeTracker);
  overlay.addEventListener('click', (e) => e.target === overlay && closeTracker());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && trackerOpen() && closeTracker());
  document.body.appendChild(overlay);

  refreshPill();
  checkPill();
}

// Página del repartidor: abre el enlace que le pasa el dueño (/repartidor.html#PP-2489.<código>),
// ve a dónde va y comparte su ubicación para que el cliente lo siga en el mapa.
import { bearing, directionsUrl, fit, makeMap, marker, setHeading } from './mapa.js';

const API = '/api/courier';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const soles = (n) => `S/ ${Number(n || 0).toFixed(2)}`;
const STATUS = { pending: 'Recibido', preparing: 'Preparando', ready: 'Listo para salir', delivered: 'Entregado', cancelled: 'Cancelado' };
const SEND_EVERY_MS = 5000;
const NAME_KEY = 'pp_repartidor_nombre';

const [number, token] = decodeURIComponent(location.hash.slice(1)).split('.');
// El código no se queda en el historial ni se envía a otros sitios
const headers = { 'X-Courier-Token': token || '', 'Content-Type': 'application/json' };

let order = null;
let map = null;
let marks = {};
let watchId = null;
let lastSent = 0;
let lastPos = null;
let wakeLock = null;

function msg(text, bad = false) {
  const el = $('#rp-msg');
  el.hidden = !text;
  el.textContent = text || '';
  el.classList.toggle('bad', bad);
}

async function load() {
  if (!number || !token) return msg('Este enlace no es válido. Pide al local que te lo vuelva a enviar.', true);
  try {
    const r = await fetch(`${API}/${encodeURIComponent(number)}`, { headers, cache: 'no-store' });
    if (r.status === 404) return msg('Este enlace ya no sirve. Pide al local uno nuevo.', true);
    if (!r.ok) throw new Error();
    order = await r.json();
    paint();
  } catch {
    msg('Sin conexión. Reintentando…', true);
  }
  setTimeout(load, watchId != null ? 15000 : 10000);
}

function paint() {
  msg('');
  $('#rp-order').hidden = false;
  $('#rp-actions').hidden = false;
  $('#rp-num').textContent = `#${order.number}`;
  const st = $('#rp-status');
  st.textContent = watchId != null && order.status === 'ready' ? 'En camino' : STATUS[order.status] || order.status;
  st.dataset.status = order.status;
  $('#rp-name').textContent = order.name;
  const digits = String(order.phone).replace(/\D/g, '');
  $('#rp-call').href = `tel:${order.phone}`;
  $('#rp-wa').href = `https://wa.me/${digits.length === 9 ? '51' + digits : digits}`;
  $('#rp-address').textContent = order.location;
  $('#rp-ref').hidden = !order.addressRef;
  $('#rp-ref').textContent = order.addressRef ? `Referencia: ${order.addressRef}` : '';
  $('#rp-total').textContent = soles(order.total);
  $('#rp-items').innerHTML = order.items
    .filter((i) => i.type !== 'plate')
    .map((i) => `<li>${i.quantity > 1 ? `<b>${i.quantity}×</b> ` : ''}${esc(i.name)}</li>`)
    .join('');

  const nav = $('#rp-nav');
  nav.hidden = !order.dest;
  if (order.dest) nav.href = directionsUrl(order.dest);

  if (!map) map = makeMap($('#rp-map'), { center: order.dest || order.store, zoom: 15 });
  if (order.dest && !marks.casa) marks.casa = marker(map, order.dest, 'casa');
  if (!order.dest && order.store && !marks.local) marks.local = marker(map, order.store, 'local');
  if (!marks.fitted) {
    fit(map, [order.dest, order.store]);
    marks.fitted = true;
  }

  const closed = order.status === 'delivered' || order.status === 'cancelled';
  $('#rp-share').hidden = closed;
  $('#rp-done').hidden = closed || order.status !== 'ready';
  if (closed) {
    stopSharing();
    $('#rp-share-info').textContent = order.status === 'delivered' ? '¡Pedido entregado! Ya puedes cerrar esta página.' : 'Este pedido se canceló.';
  } else if (order.status !== 'ready' && watchId == null) {
    $('#rp-share-info').textContent = 'El pedido aún se está preparando. Cuando salgas, toca el botón para compartir tu ubicación.';
  }
}

// ------------------------------------------------------------
// Compartir ubicación
// ------------------------------------------------------------
async function send(pos, force = false) {
  lastPos = pos;
  const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
  const name = $('#rp-name-input').value.trim();
  if (marks.moto) {
    const prev = marks.moto.getLatLng();
    if (prev.distanceTo([p.lat, p.lng]) > 3) setHeading(marks.moto, bearing({ lat: prev.lat, lng: prev.lng }, p));
    marks.moto.setLatLng([p.lat, p.lng]);
  }
  else if (map) {
    marks.moto = marker(map, p, 'moto');
    fit(map, [order?.dest, p]);
  }
  if (!force && Date.now() - lastSent < SEND_EVERY_MS) return;
  lastSent = Date.now();
  try {
    const r = await fetch(`${API}/${encodeURIComponent(number)}/location`, { method: 'POST', headers, body: JSON.stringify({ ...p, name }) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 409) {
      $('#rp-share-info').textContent = j.error || 'El pedido aún no está listo para salir.';
      if (j.status === 'delivered' || j.status === 'cancelled') load();
      return;
    }
    if (!r.ok) throw new Error();
    const t = new Date().toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    $('#rp-share-info').textContent = `✓ Compartiendo tu ubicación (última: ${t}). Deja esta página abierta.`;
  } catch {
    $('#rp-share-info').textContent = 'Sin señal: seguimos intentando enviar tu ubicación…';
  }
}

async function startSharing() {
  if (!navigator.geolocation) return ($('#rp-share-info').textContent = 'Este celular no comparte la ubicación.');
  $('#rp-share').textContent = 'Buscando tu ubicación…';
  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      $('#rp-share').textContent = '⏸ Dejar de compartir';
      $('#rp-share').classList.add('on');
      $('#rp-status').textContent = order?.status === 'ready' ? 'En camino' : $('#rp-status').textContent;
      send(pos);
    },
    (err) => {
      stopSharing();
      $('#rp-share-info').textContent =
        err.code === err.PERMISSION_DENIED
          ? 'No diste permiso de ubicación. Actívalo en el navegador para que el cliente te vea.'
          : 'No pudimos leer tu ubicación. Revisa que el GPS esté encendido.';
    },
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 },
  );
  // Que la pantalla no se apague mientras reparte (si el celular lo permite)
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
  } catch {
    wakeLock = null;
  }
}

function stopSharing() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  wakeLock?.release?.().catch(() => {});
  wakeLock = null;
  $('#rp-share').textContent = '🛵 Salí: compartir mi ubicación';
  $('#rp-share').classList.remove('on');
}

const nameInput = $('#rp-name-input');
nameInput.value = localStorage.getItem(NAME_KEY) || '';
nameInput.addEventListener('change', () => {
  localStorage.setItem(NAME_KEY, nameInput.value.trim());
  if (watchId != null && lastPos) send(lastPos, true);
});
$('#rp-share').addEventListener('click', () => (watchId == null ? startSharing() : stopSharing()));
// Al volver a la página se reenvía la última posición (el celular pudo pausar la página)
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return;
  if (watchId != null && lastPos) send(lastPos, true);
  if (watchId != null) {
    try {
      wakeLock = await navigator.wakeLock?.request('screen');
    } catch {
      /* sin bloqueo de pantalla */
    }
  }
});

// ------------------------------------------------------------
// Entregado
// ------------------------------------------------------------
$('#rp-done').addEventListener('click', () => {
  $('#rp-confirm').hidden = false;
  $('#rp-done').hidden = true;
});
$('#rp-confirm-no').addEventListener('click', () => {
  $('#rp-confirm').hidden = true;
  $('#rp-done').hidden = false;
});
$('#rp-confirm-yes').addEventListener('click', async () => {
  $('#rp-confirm-yes').disabled = true;
  try {
    const r = await fetch(`${API}/${encodeURIComponent(number)}/delivered`, { method: 'POST', headers });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'No se pudo marcar. Intenta de nuevo.');
    $('#rp-confirm').hidden = true;
    stopSharing();
    order.status = 'delivered';
    paint();
  } catch (err) {
    $('#rp-share-info').textContent = err.message;
  } finally {
    $('#rp-confirm-yes').disabled = false;
  }
});

load();

// Panel del dueño: pantalla de pedidos (tablero en vivo con aviso de pedidos nuevos).
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const PAY = { cash: '💵 Efectivo', yape: '📱 Yape / Plin', card: '💳 Tarjeta' };
const soles = (n) => `S/ ${Number(n || 0).toFixed(2)}`;

const COLUMNS = [
  { status: 'pending', title: 'Recibidos', hint: 'Por empezar', next: 'preparing', nextLabel: 'Empezar a preparar' },
  { status: 'preparing', title: 'Preparando', hint: 'En la cocina', next: 'ready', nextLabel: 'Marcar listo' },
  { status: 'ready', title: 'Listos', hint: 'Para recoger o en camino', next: 'delivered', nextLabel: 'Entregado' },
];
const BACK = { preparing: 'pending', ready: 'preparing', delivered: 'ready' };
const STATUS_LABEL = { pending: 'Recibido', preparing: 'Preparando', ready: 'Listo', delivered: 'Entregado', cancelled: 'Cancelado' };
const TYPE_LABEL = {
  portion: 'Porciones',
  crema: 'Cremas',
  extra: 'Para acompañar',
  ingredient: 'Ingredientes',
  sauce: 'Salsas',
  side: 'Acompañamiento',
  drink: 'Bebidas',
  garnish: 'Decoración ✨',
  combo: 'Menú',
};
const POLL_MS = 6000;
const LATE_MIN = 15; // un pedido recibido hace más de esto se marca en rojo

// Pedidos programados: la cocina empieza un rato antes de la hora que eligió el cliente
const LEAD_MIN = { pickup: 20, delivery: 45 };
const hm = (d) => new Date(d).toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit' });
const startAt = (o) => (o.scheduledFor ? new Date(o.scheduledFor).getTime() - (LEAD_MIN[o.deliveryMode] || 20) * 60_000 : null);
/** Programado y todavía no es hora de empezar. */
const waiting = (o) => o.status === 'pending' && startAt(o) != null && Date.now() < startAt(o);
const sortTime = (o) => startAt(o) ?? new Date(o.createdAt).getTime();
const schedHtml = (o) =>
  o.scheduledFor
    ? `<p class="oc-sched${waiting(o) ? ' wait' : ''}">⏰ Programado: <b>${o.deliveryMode === 'delivery' ? 'entregar' : 'listo'} a las ${hm(o.scheduledFor)}</b>${
        o.status === 'pending' ? ` · ${waiting(o) ? `empezar a las ${hm(startAt(o))}` : '¡ya es hora de empezar!'}` : ''
      }</p>`
    : '';

let deps = null; // { api, toast, confirmBox }
let state = { date: today(), data: null, version: '', lastId: null, kind: 'all', q: '', fresh: new Set(), links: new Map() };
let timer = null;
let tick = null;
let busy = false;
let audio = null;
let sound = localStorage.getItem('pp_admin_sound') !== 'off';

function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
const isToday = () => state.date === today();

function minutesAgo(ts) {
  return Math.max(0, Math.round((Date.now() - new Date(ts).getTime()) / 60000));
}
function agoText(ts) {
  const m = minutesAgo(ts);
  if (m < 1) return 'ahora';
  if (m < 60) return `hace ${m} min`;
  return new Date(ts).toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit' });
}
const waLink = (phone) => {
  const digits = String(phone).replace(/\D/g, '');
  return `https://wa.me/${digits.length === 9 ? '51' + digits : digits}`;
};

// ------------------------------------------------------------
// Sonido de pedido nuevo (se habilita con el primer clic: lo exige el navegador)
// ------------------------------------------------------------
function unlockAudio() {
  if (audio) return;
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
  } catch {
    audio = null;
  }
}
function chime() {
  if (!sound || !audio) return;
  audio.resume?.();
  const t0 = audio.currentTime;
  [880, 1175, 1568].forEach((f, i) => {
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0 + i * 0.16);
    g.gain.exponentialRampToValueAtTime(0.25, t0 + i * 0.16 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.16 + 0.45);
    o.connect(g).connect(audio.destination);
    o.start(t0 + i * 0.16);
    o.stop(t0 + i * 0.16 + 0.5);
  });
}

// ------------------------------------------------------------
// Carga y sondeo
// ------------------------------------------------------------
async function fetchOrders({ force = false } = {}) {
  if (busy) return;
  busy = true;
  try {
    const v = force ? '' : state.version;
    const r = await deps.api(`/orders?date=${state.date}${v ? `&v=${encodeURIComponent(v)}` : ''}`);
    $('#ord-live')?.classList.remove('off');
    if (r.unchanged) return;
    const prevLast = state.lastId;
    state.version = r.version;
    state.data = r;
    if (prevLast != null && isToday() && r.lastId > prevLast) {
      const nuevos = r.orders.filter((o) => o.id > prevLast);
      nuevos.forEach((o) => state.fresh.add(o.id));
      chime();
      deps.toast(nuevos.length === 1 ? `🛎️ Nuevo pedido ${nuevos[0].number} · ${soles(nuevos[0].total)}` : `🛎️ ${nuevos.length} pedidos nuevos`);
    }
    state.lastId = r.lastId;
    render();
    // Programados que ya estaban pasados al abrir el panel: se marcan sin sonar (ya se ven en rojo/aviso)
    if (prevLast == null) for (const o of r.orders) if (o.scheduledFor && !waiting(o)) reminded.add(o.id);
    remindScheduled();
  } catch (err) {
    $('#ord-live')?.classList.add('off');
    if (err.message !== 'sesión') console.warn('Pedidos:', err.message);
  } finally {
    busy = false;
  }
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    await fetchOrders();
    schedule();
  }, document.hidden ? POLL_MS * 5 : POLL_MS);
}

export function startOrders(d) {
  deps = d;
  state = { ...state, data: null, version: '', lastId: null };
  fetchOrders({ force: true });
  schedule();
  clearInterval(tick);
  tick = setInterval(updateClock, 30000);
}

export function stopOrders() {
  clearTimeout(timer);
  clearInterval(tick);
  timer = tick = null;
  document.title = 'Panel del dueño — Poke Pal';
}

// ------------------------------------------------------------
// Pintar
// ------------------------------------------------------------
function visibleOrders() {
  const q = state.q.trim().toLowerCase();
  return (state.data?.orders || []).filter((o) => {
    if (state.kind !== 'all' && o.kind !== state.kind) {
      // Un pedido con varios platos aparece en Bufé y/o Nikkei según lo que lleve
      const want = state.kind === 'bufe' ? 'plate' : 'base';
      if (!(isMulti(o) && o.items.some((i) => i.type === want))) return false;
    }
    if (!q) return true;
    return [o.number, o.name, o.phone, o.username].some((v) => String(v || '').toLowerCase().includes(q));
  });
}

/** Platos del pedido (1, 2, 3…) con sus líneas; lo que no es de un plato va en "Para la mesa". */
function dishesOf(o) {
  const map = new Map();
  const loose = [];
  for (const it of o.items) {
    if (it.dish == null) loose.push(it);
    else {
      if (!map.has(it.dish)) map.set(it.dish, []);
      map.get(it.dish).push(it);
    }
  }
  const n = { Plato: 0, Bowl: 0 };
  const dishes = [...map]
    .sort((a, b) => a[0] - b[0])
    .map(([num, items]) => {
      const head = items.find((i) => i.type === 'plate' || i.type === 'base');
      const combo = items.find((i) => i.type === 'combo');
      const kind = head?.type === 'base' ? 'Bowl' : 'Plato';
      const sub = combo ? `${combo.name} (${head?.name || 'plato'})` : head?.type === 'plate' ? head.name : 'Poke bowl';
      return { num, kind, title: `${kind} ${++n[kind]}`, sub, note: head?.note || '', items: items.filter((i) => i !== combo && (i !== head || i.type === 'base')) };
    });
  return { dishes, loose };
}
const itemLine = (it) => `${it.type === 'garnish' ? '✨ ' : ''}${it.quantity > 1 ? `<b>${it.quantity}×</b> ` : ''}${esc(it.name)}`;
const isMulti = (o) => o.items.some((i) => i.dish != null);
// Con un solo plato no hay que marcarlo aparte (igual que el servidor: solo con 2 o más)
const pendingDishes = (o) => {
  if (!isMulti(o)) return 0;
  const list = dishesOf(o).dishes;
  return list.length > 1 ? list.filter((d) => !(o.readyDishes || []).includes(d.num)).length : 0;
};

function multiItemsHtml(o) {
  const { dishes, loose } = dishesOf(o);
  const open = o.status === 'pending' || o.status === 'preparing';
  return `${dishes
    .map((d) => {
      const done = (o.readyDishes || []).includes(d.num);
      return `<div class="oc-dish${done ? ' done' : ''}">
        <label class="oc-dish-head">${open && dishes.length > 1 ? `<input type="checkbox" data-dish="${d.num}" ${done ? 'checked' : ''} aria-label="${esc(d.title)} listo" />` : ''}
          <span>${d.kind === 'Bowl' ? '🥗' : '🍛'} <b>${esc(d.title)}</b> · ${esc(d.sub)}</span></label>
        ${d.note ? `<p class="oc-note">📝 ${esc(d.note)}</p>` : ''}
        <ul>${d.items.map((it) => `<li>${itemLine(it)}</li>`).join('')}</ul>
      </div>`;
    })
    .join('')}
    ${loose.length ? `<div class="oc-dish loose"><span class="oc-dish-head"><span>🥤 <b>Para la mesa</b></span></span><ul>${loose.map((it) => `<li>${itemLine(it)}</li>`).join('')}</ul></div>` : ''}`;
}

/** Comanda para la cocina: plato por plato, en una ventana lista para imprimir. */
function printTicket(o) {
  const { dishes, loose } = isMulti(o) ? dishesOf(o) : { dishes: [{ title: o.kind === 'nikkei' ? 'Bowl 1' : 'Plato 1', sub: '', items: o.items }], loose: [] };
  const block = (title, items) =>
    `<h2>${esc(title)}</h2><ul>${items.map((it) => `<li>${it.type === 'garnish' ? 'Decorar: ' : ''}${it.quantity > 1 ? `${it.quantity}× ` : ''}${esc(it.name)}</li>`).join('')}</ul>`;
  const w = window.open('', '_blank', 'width=420,height=640');
  if (!w) return deps.toast('Permite las ventanas emergentes para imprimir la comanda.', true);
  w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Comanda ${esc(o.number)}</title>
    <style>body{font:15px/1.35 'Courier New',monospace;margin:16px;color:#000}h1{font-size:20px;margin:0}h2{font-size:16px;margin:14px 0 4px;border-top:1px dashed #000;padding-top:8px}
    ul{margin:0;padding-left:18px}.note{margin:6px 0 0;padding:4px 6px;border:2px solid #000;font-weight:700;font-size:16px}p{margin:2px 0}.big{font-size:18px;font-weight:700}@media print{button{display:none}}</style></head><body>
    <h1>POKE PAL · ${esc(o.number)}</h1>
    <p class="big">${esc(o.name)}</p>
    <p>${o.deliveryMode === 'delivery' ? 'DELIVERY' : 'RECOJO'} · ${esc(o.location)}</p>
    ${o.scheduledFor ? `<p class="note">PROGRAMADO: ${o.deliveryMode === 'delivery' ? 'ENTREGAR' : 'LISTO'} A LAS ${esc(hm(o.scheduledFor))}</p>` : ''}
    <p>${esc(new Date(o.createdAt).toLocaleString('es-PE'))} · ${dishes.length} plato${dishes.length === 1 ? '' : 's'}</p>
    ${dishes.map((d) => block(`${d.title}${d.sub ? ` · ${d.sub}` : ''}`, d.items) + (d.note ? `<p class="note">NOTA: ${esc(d.note)}</p>` : '')).join('')}
    ${loose.length ? block('Para la mesa', loose) : ''}
    <h2>Total S/ ${Number(o.total).toFixed(2)} · ${esc((PAY[o.paymentMethod] || PAY.cash).replace(/^\S+\s/, ''))}</h2>
    <button onclick="print()">Imprimir</button>
    <script>setTimeout(()=>print(),300)<\/script></body></html>`);
  w.document.close();
}

function itemsHtml(o) {
  if (isMulti(o)) return multiItemsHtml(o);
  const plate = o.items.find((i) => i.type === 'plate' || i.type === 'base');
  const groups = new Map();
  for (const it of o.items) {
    if (it === plate) continue;
    const label = TYPE_LABEL[it.type] || 'Otros';
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(it);
  }
  return `${plate ? `<p class="oc-plate">🍽️ ${esc(plate.name)}</p>` : ''}
    ${[...groups]
      .map(([label, list]) => `<div class="oc-group"><span class="oc-glabel">${esc(label)}</span><ul>${list
        .map((it) => `<li>${it.quantity > 1 ? `<b>${it.quantity}×</b> ` : ''}${esc(it.name)}</li>`)
        .join('')}</ul></div>`)
      .join('')}`;
}

const courierLive = (o) => o.status === 'ready' && o.courierAt && Date.now() - new Date(o.courierAt).getTime() < 15 * 60000;

/** Enlace para el repartidor: lo abre en su celular y comparte su ubicación con el cliente. */
function courierHtml(o) {
  const url = state.links.get(o.id);
  if (!url) {
    return `<button type="button" class="btn ghost small oc-courier" data-courier>🛵 Enlace para el repartidor</button>`;
  }
  const text = `Pedido ${o.number} para ${o.name}: ${o.location}. Abre este enlace y toca "Salí" para compartir tu ubicación: ${url}`;
  return `<div class="oc-link">
      <input type="text" readonly value="${esc(url)}" aria-label="Enlace del repartidor" />
      <div>
        <button type="button" class="btn ghost small" data-copy>Copiar</button>
        <a class="btn primary small" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">Enviar por WhatsApp ↗</a>
      </div>
      <small>Cualquiera con este enlace ve la dirección del cliente: envíalo solo a tu repartidor. Si creas otro, este deja de servir.</small>
    </div>`;
}

function cardHtml(o) {
  const col = COLUMNS.find((c) => c.status === o.status);
  const late = o.status === 'pending' && isToday() && (o.scheduledFor ? Date.now() >= startAt(o) + 5 * 60_000 : minutesAgo(o.createdAt) >= LATE_MIN);
  const back = BACK[o.status];
  const closed = o.status === 'delivered' || o.status === 'cancelled';
  return `<article class="oc${state.fresh.has(o.id) ? ' fresh' : ''}${late ? ' late' : ''}${waiting(o) ? ' waiting' : ''}${o.status === 'cancelled' ? ' cancelled' : ''}" data-id="${o.id}" data-status="${o.status}">
      <header class="oc-head">
        <span class="oc-num">#${esc(o.number)}</span>
        <span class="oc-kind k-${esc(o.kind)}">${isMulti(o) ? `${dishesOf(o).dishes.length} plato${dishesOf(o).dishes.length === 1 ? '' : 's'}` : o.kind === 'bufe' ? 'Bufé' : 'Nikkei'}</span>
        <span class="oc-ago" data-ts="${esc(o.createdAt)}" title="${esc(new Date(o.createdAt).toLocaleString('es-PE'))}">${agoText(o.createdAt)}</span>
      </header>
      ${schedHtml(o)}
      <div class="oc-who">
        <p class="oc-name">${esc(o.name)}${o.username ? ` <small>@${esc(o.username)}</small>` : ''}</p>
        <p class="oc-contact">
          <a href="tel:${esc(o.phone)}">📞 ${esc(o.phone)}</a>
          <a href="${esc(waLink(o.phone))}" target="_blank" rel="noopener">WhatsApp ↗</a>
        </p>
        <p class="oc-where ${o.deliveryMode}">${o.deliveryMode === 'delivery' ? '🛵 Delivery' : '🛍️ Recoge'} · ${esc(o.location)}</p>
        ${o.addressRef ? `<p class="oc-ref">Ref.: ${esc(o.addressRef)}</p>` : ''}
        ${o.destLat != null ? `<p class="oc-maplink"><a href="https://www.google.com/maps/search/?api=1&query=${o.destLat},${o.destLng}" target="_blank" rel="noopener">📍 Ver en el mapa ↗</a>${
          courierLive(o) ? ' <span class="oc-live">🛵 Repartidor compartiendo ubicación</span>' : ''}</p>` : ''}
      </div>
      <div class="oc-items">${itemsHtml(o)}</div>
      <footer class="oc-foot">
        <div class="oc-total"><span>Total</span><strong>${soles(o.total)}</strong>
          ${o.deliveryFee ? `<small>incl. delivery ${soles(o.deliveryFee)}</small>` : ''}${o.tip ? `<small>propina ${soles(o.tip)}</small>` : ''}
          ${Number(o.discount) ? `<small>cupón ${esc(o.couponCode || '')} −${soles(o.discount)}</small>` : ''}
          ${Number(o.pointsValue) ? `<small>⭐ ${o.pointsUsed} puntos −${soles(o.pointsValue)}</small>` : ''}</div>
        <div class="oc-pay">${PAY[o.paymentMethod] || PAY.cash}${o.rating ? ` <span class="oc-rate" title="${esc(o.ratingComment || 'Sin comentario')}">${'★'.repeat(o.rating)}</span>` : ''}</div>
        ${closed ? `<span class="oc-state s-${o.status}">${STATUS_LABEL[o.status]}</span>` : ''}
        <div class="oc-actions">
          ${
            col
              ? col.next === 'ready' && pendingDishes(o)
                ? `<button type="button" class="btn primary small" disabled title="Marca cada plato cuando esté listo">Faltan ${pendingDishes(o)} plato${pendingDishes(o) === 1 ? '' : 's'}</button>`
                : `<button type="button" class="btn primary small" data-move="${col.next}">${col.nextLabel}</button>`
              : ''
          }
          <button type="button" class="btn ghost small icon" data-print title="Imprimir comanda" aria-label="Imprimir comanda">🖨</button>
          ${back ? `<button type="button" class="btn ghost small icon" data-move="${back}" title="Volver a “${STATUS_LABEL[back]}”" aria-label="Volver a ${STATUS_LABEL[back]}">↩</button>` : ''}
          ${!closed ? `<button type="button" class="btn danger ghost small" data-cancel>Cancelar</button>` : ''}
        </div>
        ${o.deliveryMode === 'delivery' && !closed ? courierHtml(o) : ''}
      </footer>
    </article>`;
}

function render() {
  const root = $('#view-orders');
  if (!root || !state.data) return;
  const s = state.data.summary;
  $('#ord-stats').innerHTML = `
    <div class="stat"><span>Pedidos</span><strong>${s.count}</strong></div>
    <div class="stat"><span>Ventas</span><strong>${soles(s.sales)}</strong><small>sin cancelados</small></div>
    <div class="stat"><span>Ticket promedio</span><strong>${soles(s.avgTicket)}</strong></div>
    <div class="stat hot"><span>Por atender</span><strong>${s.active}</strong></div>`;

  const list = visibleOrders();
  $('#ord-board').innerHTML = COLUMNS.map((c) => {
    // El más antiguo primero; los programados, por la hora en que hay que empezarlos
    const items = list.filter((o) => o.status === c.status).sort((a, b) => sortTime(a) - sortTime(b) || a.id - b.id);
    return `<section class="col col-${c.status}" aria-label="${c.title}">
        <header class="col-head"><h3>${c.title}</h3><span class="col-n">${items.length}</span><small>${c.hint}</small></header>
        <div class="col-body">${items.length ? items.map(cardHtml).join('') : `<p class="col-empty">${c.status === 'pending' ? 'Sin pedidos nuevos' : 'Nada por aquí'}</p>`}</div>
      </section>`;
  }).join('');

  const closed = list.filter((o) => o.status === 'delivered' || o.status === 'cancelled');
  const done = $('#ord-done');
  done.hidden = closed.length === 0;
  $('#ord-done-n').textContent = `${s.byStatus.delivered} entregados · ${s.byStatus.cancelled} cancelados`;
  $('#ord-done-list').innerHTML = closed.map(cardHtml).join('');

  paintKitchen();
  $('#ord-empty').hidden = s.count > 0;
  const n = s.byStatus.pending;
  const badge = $('#orders-badge');
  badge.textContent = s.active || '';
  badge.hidden = !isToday() || !s.active;
  document.title = isToday() && n ? `(${n}) Pedidos — Poke Pal` : 'Panel del dueño — Poke Pal';
}

function updateClock() {
  document.querySelectorAll('.oc-ago[data-ts]').forEach((el) => (el.textContent = agoText(el.dataset.ts)));
  if (isToday()) render(); // los atrasados cambian de color
  remindScheduled();
}
/** Avisa (con sonido) cuando llega la hora de empezar un pedido programado. */
const reminded = new Set();
function remindScheduled() {
  if (!isToday() || !state.data) return;
  for (const o of state.data.orders || []) {
    if (o.status !== 'pending' || !o.scheduledFor || waiting(o) || reminded.has(o.id)) continue;
    reminded.add(o.id);
    chime();
    deps.toast(`⏰ Hora de preparar #${o.number}: ${o.deliveryMode === 'delivery' ? 'se entrega' : 'lo recogen'} a las ${hm(o.scheduledFor)}.`);
  }
}

// ------------------------------------------------------------
// Acciones
// ------------------------------------------------------------
async function move(id, to, from) {
  try {
    await deps.api(`/orders/${id}/status`, { method: 'PUT', body: { status: to, from } });
    state.fresh.delete(id);
    const o = state.data.orders.find((x) => x.id === id);
    deps.toast(to === 'cancelled' ? `Pedido ${o?.number} cancelado. Sus porciones volvieron a las bandejas.` : `${o?.number}: ${STATUS_LABEL[to]}.`);
  } catch (err) {
    if (err.message !== 'sesión') deps.toast(err.message, true);
  }
  await fetchOrders({ force: true });
}

// ============================================================
// Pantalla de cocina: tickets grandes con temporizador, solo lo que hay que preparar
// ============================================================
const KT_WARN = 10; // minutos: amarillo
/** Minutos que lleva esperando (los programados cuentan desde la hora de empezar). */
const waitMin = (o) => Math.max(0, Math.floor((Date.now() - (startAt(o) ?? new Date(o.createdAt).getTime())) / 60000));
function kitchenTicket(o) {
  const m = waitMin(o);
  const level = m >= LATE_MIN ? 'late' : m >= KT_WARN ? 'warn' : 'ok';
  const { dishes, loose } = isMulti(o)
    ? dishesOf(o)
    : { dishes: [{ num: 1, title: o.kind === 'nikkei' ? 'Bowl' : 'Plato', sub: '', note: '', items: o.items }], loose: [] };
  const multi = dishes.length > 1;
  const done = o.readyDishes || [];
  const left = pendingDishes(o);
  const preparing = o.status === 'preparing';
  return `<article class="kt-ticket ${level} s-${o.status}" data-id="${o.id}" data-status="${o.status}">
    <header>
      <span class="kt-num">#${esc(o.number.replace(/^PP-/, ''))}</span>
      <span class="kt-who">${esc(o.name)}<small>${o.deliveryMode === 'delivery' ? '🛵 Delivery' : '🛍️ Recoge'}${o.scheduledFor ? ` · ⏰ ${hm(o.scheduledFor)}` : ''}</small></span>
      <span class="kt-timer" title="Minutos esperando">${m}<small>min</small></span>
    </header>
    <div class="kt-dishes">${dishes
      .map((d) => {
        const ok = done.includes(d.num);
        return `<section class="kt-dish${ok ? ' done' : ''}">
          <h4>${esc(d.title)}${d.sub ? ` <small>${esc(d.sub)}</small>` : ''}${
            multi && preparing ? `<button type="button" class="kt-dish-btn" data-kdish="${d.num}" data-ready="${ok ? 0 : 1}" aria-pressed="${ok}">${ok ? '✓ Listo' : 'Marcar listo'}</button>` : ''
          }</h4>
          ${d.note ? `<p class="kt-note">📝 ${esc(d.note)}</p>` : ''}
          <ul>${d.items.filter((i) => i.type !== 'plate').map((it) => `<li>${itemLine(it)}</li>`).join('')}</ul>
        </section>`;
      })
      .join('')}
      ${loose.length ? `<section class="kt-dish loose"><h4>Para la mesa</h4><ul>${loose.map((it) => `<li>${itemLine(it)}</li>`).join('')}</ul></section>` : ''}
    </div>
    <footer>${
      preparing
        ? left
          ? `<button type="button" class="kt-go" disabled>Faltan ${left} plato${left === 1 ? '' : 's'}</button>`
          : `<button type="button" class="kt-go ready" data-move="ready">✓ Listo para ${o.deliveryMode === 'delivery' ? 'enviar' : 'entregar'}</button>`
        : `<button type="button" class="kt-go" data-move="preparing">▶ Empezar</button>`
    }</footer>
  </article>`;
}
function paintKitchen() {
  const board = $('#kt-board');
  if (!board || $('#view-kitchen').hidden || !state.data) return;
  const all = state.data.orders || [];
  const todo = all.filter((o) => (o.status === 'pending' && !waiting(o)) || o.status === 'preparing').sort((a, b) => sortTime(a) - sortTime(b) || a.id - b.id);
  const later = all.filter(waiting).sort((a, b) => sortTime(a) - sortTime(b));
  board.innerHTML = todo.length
    ? todo.map(kitchenTicket).join('')
    : '<p class="kt-empty">🎉 Nada por preparar. Los pedidos nuevos aparecen aquí solos, con sonido.</p>';
  const sched = $('#kt-sched');
  sched.hidden = !later.length;
  sched.innerHTML = later.length
    ? `<strong>⏰ Programados:</strong> ${later.map((o) => `<span>#${esc(o.number.replace(/^PP-/, ''))} ${esc(o.name.split(/\s+/)[0])} · empezar ${hm(startAt(o))}</span>`).join('')}`
    : '';
  const late = todo.filter((o) => waitMin(o) >= LATE_MIN).length;
  $('#kt-count').textContent = `${todo.length} por preparar${late ? ` · ${late} atrasado${late === 1 ? '' : 's'}` : ''}`;
  $('#kt-clock').textContent = new Date().toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit' });
}
/** Al abrir la cocina: siempre los pedidos de hoy. */
export function showKitchen() {
  if (!isToday()) $('#ord-today')?.click();
  paintKitchen();
}

export function initOrdersUi() {
  const root = $('#view-orders');
  const dateInput = $('#ord-date');
  dateInput.value = state.date;
  dateInput.max = today();
  dateInput.addEventListener('change', () => {
    state.date = dateInput.value || today();
    state.lastId = null;
    state.fresh.clear();
    fetchOrders({ force: true });
  });
  $('#ord-today').addEventListener('click', () => {
    dateInput.value = state.date = today();
    state.lastId = null;
    fetchOrders({ force: true });
  });
  $('#ord-search').addEventListener('input', (e) => {
    state.q = e.target.value;
    render();
  });
  root.querySelectorAll('[data-kind]').forEach((b) =>
    b.addEventListener('click', () => {
      state.kind = b.dataset.kind;
      root.querySelectorAll('[data-kind]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      render();
    }),
  );
  const soundBtn = $('#ord-sound');
  const paintSound = () => {
    soundBtn.textContent = sound ? '🔔 Sonido' : '🔕 Sin sonido';
    soundBtn.setAttribute('aria-pressed', String(sound));
  };
  paintSound();
  soundBtn.addEventListener('click', () => {
    sound = !sound;
    localStorage.setItem('pp_admin_sound', sound ? 'on' : 'off');
    paintSound();
    unlockAudio();
    if (sound) chime(); // para que el dueño sepa cómo suena
  });
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  document.addEventListener('keydown', unlockAudio, { once: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && timer) {
      fetchOrders();
      schedule();
    }
  });

  // Cocina: empezar, listo y plato por plato
  $('#kt-full').addEventListener('click', () => {
    const el = $('#view-kitchen');
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.().catch(() => deps.toast('Este navegador no permite pantalla completa.', true));
  });
  $('#kt-board').addEventListener('click', async (e) => {
    const t = e.target.closest('.kt-ticket');
    const b = e.target.closest('button');
    if (!t || !b || b.disabled) return;
    const id = Number(t.dataset.id);
    unlockAudio();
    if (b.dataset.move) {
      b.disabled = true;
      return move(id, b.dataset.move, t.dataset.status);
    }
    if (b.dataset.kdish) {
      const o = state.data.orders.find((x) => x.id === id);
      b.disabled = true;
      try {
        const r = await deps.api(`/orders/${id}/dish`, { method: 'PUT', body: { dish: Number(b.dataset.kdish), ready: b.dataset.ready === '1' } });
        o.readyDishes = r.readyDishes;
      } catch (err) {
        if (err.message !== 'sesión') deps.toast(err.message, true);
      }
      render();
    }
  });

  root.addEventListener('click', async (e) => {
    const card = e.target.closest('.oc');
    if (!card) return;
    const id = Number(card.dataset.id);
    const from = card.dataset.status;
    if (e.target.closest('[data-print]')) return printTicket(state.data.orders.find((x) => x.id === id));
    const dishBox = e.target.closest('[data-dish]');
    if (dishBox) {
      const o = state.data.orders.find((x) => x.id === id);
      try {
        const r = await deps.api(`/orders/${id}/dish`, { method: 'PUT', body: { dish: Number(dishBox.dataset.dish), ready: dishBox.checked } });
        o.readyDishes = r.readyDishes;
        render();
      } catch (err) {
        dishBox.checked = !dishBox.checked;
        if (err.message !== 'sesión') deps.toast(err.message, true);
      }
      return;
    }
    const mv = e.target.closest('[data-move]');
    if (mv) {
      mv.disabled = true;
      return move(id, mv.dataset.move, from);
    }
    if (e.target.closest('[data-courier]')) {
      try {
        const r = await deps.api(`/orders/${id}/courier`, { method: 'POST' });
        state.links.set(id, location.origin + r.path);
        render();
      } catch (err) {
        if (err.message !== 'sesión') deps.toast(err.message, true);
      }
      return;
    }
    if (e.target.closest('[data-copy]')) {
      const input = card.querySelector('.oc-link input');
      try {
        await navigator.clipboard.writeText(input.value);
      } catch {
        input.select();
        document.execCommand?.('copy');
      }
      deps.toast('Enlace copiado. Pásaselo a tu repartidor.');
      return;
    }
    if (e.target.closest('[data-cancel]')) {
      const o = state.data.orders.find((x) => x.id === id);
      const ok = await deps.confirmBox(
        `Cancelar ${o.number}`,
        `Se cancelará el pedido de ${o.name} (${soles(o.total)}) y sus porciones vuelven a las bandejas. No se puede deshacer.`,
        'Cancelar pedido',
        true,
      );
      if (ok) move(id, 'cancelled', from);
      return;
    }
    if (state.fresh.delete(id)) card.classList.remove('fresh');
  });
}

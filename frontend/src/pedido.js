// "Tu pedido": una sola lista para el mismo cliente con varios platos del Bufé, bowls Nikkei y cosas sueltas
// (bebidas, entradas, acompañamientos). La comparten las dos escenas: al pasar de una a otra no se pierde nada.
//
// Cada escena (página) arma UN plato a la vez ("el que está en la caja"). Al terminarlo, o al cambiar de escena,
// ese plato pasa a la lista y se puede seguir con otro. Desde la lista se edita o se quita cualquiera.
import './pedido.css';
import { authHeaders, getUser } from './cuenta.js';
import { trackedOrders } from './seguimiento.js';

const KEY = 'pp_pedido';
const ACTION_KEY = 'pp_accion';
const PAGES = { bufe: '/', nikkei: '/nikkei.html' };
const KIND = { bufe: 'Plato', nikkei: 'Bowl' };
const MAX_DISHES = 12;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const soles = (n) => `S/ ${Number(n || 0).toFixed(2)}`;
const round2 = (n) => Math.round(n * 100) / 100;

let page = 'bufe';
let adapter = null;
let toast = () => {};
let data = read();
let uid = Date.now();
let pill = null;
let panel = null;
let askEl = null;
let allEl = null; // "Todo S/ X" en la barra de la escena
let mbar = null; // barra fija abajo en el celular
let askTimer = null;

function read() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      dishes: Array.isArray(d.dishes) ? d.dishes : [],
      loose: d.loose && typeof d.loose === 'object' ? d.loose : {},
      drafts: d.drafts && typeof d.drafts === 'object' ? d.drafts : {},
      notes: d.notes && typeof d.notes === 'object' ? d.notes : {}, // nota del plato que está en la caja, por escena
    };
  } catch {
    return { dishes: [], loose: {}, drafts: {}, notes: {} };
  }
}
let lastSaved = '';
let remote = false; // aplicando un cambio que hizo otra pestaña: no se vuelve a guardar (evita el eco)
function write() {
  const json = JSON.stringify(data);
  if (!remote && json !== lastSaved) {
    localStorage.setItem(KEY, json);
    lastSaved = json;
  }
  paintPill();
  if (panel?.classList.contains('show')) paintPanel();
  // Había algo agotado: al cambiar el pedido se vuelve a revisar (con la carta en memoria)
  if (short.size) {
    clearTimeout(recheckTimer);
    recheckTimer = setTimeout(() => checkStock({ quiet: true }), 300);
  }
}
let recheckTimer = 0;
// Otra pestaña cambió el pedido: se toma su lista y lo suelto, pero esta pestaña conserva su plato en la caja
window.addEventListener('storage', (e) => {
  if (e.key !== KEY || e.newValue === lastSaved) return;
  const mine = data.drafts[page];
  const myNote = data.notes[page];
  data = read();
  data.drafts[page] = mine;
  data.notes[page] = myNote;
  lastSaved = e.newValue || '';
  remote = true;
  try {
    adapter?.onLooseChange?.(looseOf(page));
  } finally {
    remote = false;
  }
  paintPill();
});

// ------------------------------------------------------------
// Datos
// ------------------------------------------------------------
/** Platos guardados con su título ("Plato 1", "Bowl 2"…) numerados por tipo. */
export function dishes() {
  const n = { bufe: 0, nikkei: 0 };
  return data.dishes.map((d) => ({ ...d, title: `${KIND[d.type]} ${++n[d.type]}` }));
}
const countOf = (type) => data.dishes.filter((d) => d.type === type).length;
/** Título del plato que está en la caja ahora. */
export const draftTitle = (type = page) => `${KIND[type]} ${countOf(type) + 1}`;

/** Lo suelto de una escena como { id: cantidad } (bufe: extras · nikkei: bebidas y acompañamientos). */
export function looseOf(src, kind = null) {
  const out = {};
  for (const [k, v] of Object.entries(data.loose)) if (v.src === src && (!kind || v.kind === kind) && v.qty > 0) out[v.id] = v.qty;
  return out;
}
export function setLoose(src, kind, id, qty, name, price) {
  const k = `${src}:${kind}:${id}`;
  if (qty > 0) data.loose[k] = { src, kind, id, qty, name, price };
  else delete data.loose[k];
  write();
}
const looseList = () => Object.values(data.loose).filter((v) => v.qty > 0);
export const looseCount = () => looseList().reduce((s, v) => s + v.qty, 0);

/** Porciones del Bufé que ya están en otros platos de la lista (para no pasarse del stock). */
export function reservedPortions(itemId) {
  let n = 0;
  for (const d of data.dishes) if (d.type === 'bufe') n += d.data.portions.filter((p) => p.itemId === itemId).length;
  return n;
}

// ------------------------------------------------------------
// Notas para la cocina ("sin cebolla", "arroz aparte"…)
// ------------------------------------------------------------
export const MAX_NOTE = 140;
export const NOTE_IDEAS = {
  bufe: ['Sin cebolla', 'Sin picante', 'Poco arroz', 'Arroz aparte', 'Cremas aparte', 'Bien cocido'],
  nikkei: ['Sin cebolla', 'Sin picante', 'Salsas aparte', 'Poco arroz', 'Sin ajonjolí', 'Sin mayonesa'],
};
const cleanNote = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE);
const NOTE_MARK = '📝 ';
const withNote = (lines, note) => [...lines.filter((l) => !l.startsWith(NOTE_MARK)), ...(note ? [NOTE_MARK + note] : [])];

/** El plato de la caja, con su nota (la nota la guarda esta lista, no la escena). */
function currentDraft() {
  const d = adapter?.draft() || null;
  const note = data.notes[page];
  if (!d || d.empty || !note) return d;
  return { ...d, data: { ...d.data, note }, lines: withNote(d.lines, note) };
}
function setNote(target, text) {
  const note = cleanNote(text);
  if (target === 'now') {
    if (note) data.notes[page] = note;
    else delete data.notes[page];
  } else {
    const d = data.dishes.find((x) => x.uid === Number(target));
    if (!d) return;
    d.data = { ...d.data, note: note || undefined };
    d.lines = withNote(d.lines, note);
  }
  write();
}

export function subtotal() {
  const d = currentDraft();
  return round2(
    data.dishes.reduce((s, x) => s + x.price, 0) + (d && !d.empty ? d.price : 0) + looseList().reduce((s, v) => s + v.qty * v.price, 0),
  );
}
export function itemCount() {
  const d = currentDraft();
  return data.dishes.length + (d && !d.empty ? 1 : 0) + looseCount();
}
export const isEmpty = () => itemCount() === 0;

/** Guarda el plato de la caja en la lista. Devuelve su título o null si no estaba listo. */
export function commitDraft({ silent = false } = {}) {
  const d = currentDraft();
  if (!d || d.empty) return null;
  if (!d.valid) {
    if (!silent) toast(d.why || 'Ese plato aún no está listo.');
    return null;
  }
  if (data.dishes.length >= MAX_DISHES) {
    if (!silent) toast(`Máximo ${MAX_DISHES} platos por pedido.`);
    return null;
  }
  const title = draftTitle(page);
  data.dishes.push({ uid: uid++, type: page, data: d.data, sub: d.sub, lines: d.lines, price: d.price });
  data.drafts[page] = null;
  delete data.notes[page];
  write();
  bump();
  return title;
}

/** Llamar en cada render de la escena: recuerda el plato de la caja (por si recarga) y lo suelto. */
export function sync() {
  if (!adapter) return;
  const d = currentDraft();
  if (!d) return; // la escena todavía está cargando: no pisar lo guardado
  data.drafts[page] = d.empty ? null : { ...d, data: d.data };
  if (d.empty) delete data.notes[page]; // se vació la caja: la nota se va con el plato
  const own = adapter.ownLoose?.() || [];
  const kinds = adapter.looseKinds || [];
  for (const k of Object.keys(data.loose)) if (data.loose[k].src === page && kinds.includes(data.loose[k].kind)) delete data.loose[k];
  for (const o of own) if (o.qty > 0) data.loose[`${page}:${o.kind}:${o.id}`] = { src: page, ...o };
  write();
}
export const savedDraft = () => data.drafts[page]?.data || null;

export function clear() {
  data = { dishes: [], loose: {}, drafts: {}, notes: {} };
  sessionStorage.removeItem(SUGGEST_KEY);
  lastOrder = undefined; // el que se acaba de pedir pasa a ser "lo de siempre"
  write();
}

// Datos para el servidor (recalcula todo con sus precios)
function dishPayload(d) {
  if (d.type === 'bufe') {
    return { type: 'bufe', plateId: d.plateId, portions: d.portions.map((p) => ({ itemId: p.itemId, zone: p.zone })), cremas: d.cremas.map((c) => c.id), deco: d.deco || [], note: d.note || '', comboId: d.comboId || null };
  }
  return { type: 'nikkei', hasRice: d.hasRice, piles: d.piles.map((p) => p.id), sauces: d.sauces.map((s) => s.id), sideId: d.sideId ?? null, deco: d.deco || [], note: d.note || '' };
}
export function payload() {
  const d = currentDraft();
  const list = data.dishes.map((x) => x.data);
  if (d && !d.empty && d.valid) list.push(d.data);
  // Copia de cómo se armó (con títulos y notas) para poder repetirlo otro día
  const cart = {
    dishes: [...data.dishes, ...(d && !d.empty && d.valid ? [{ type: page, data: d.data, sub: d.sub, lines: d.lines }] : [])].map((x) => ({ type: x.type, data: x.data, sub: x.sub, lines: x.lines })),
    loose: looseList().map((v) => ({ src: v.src, kind: v.kind, id: v.id, qty: v.qty })),
  };
  return {
    kind: 'pedido',
    cart,
    dishes: list.map(dishPayload),
    extras: looseOf('bufe', 'extra'),
    sides: looseOf('nikkei', 'side'),
    drinks: looseOf('nikkei', 'drink'),
  };
}
/** ¿El plato de la caja tiene algo pero no se puede pedir? (ej. bowl sin arroz) */
export function draftProblem() {
  const d = currentDraft();
  return d && !d.empty && !d.valid ? d.why || 'Termina el plato de la caja o quítalo.' : null;
}

/** Líneas para la boleta: cada plato con su detalle y lo suelto al final. */
export function receiptGroups() {
  const groups = dishes().map((d) => ({ title: `${d.title} · ${d.sub}`, price: d.price, lines: d.lines }));
  const cur = currentDraft();
  if (cur && !cur.empty) groups.push({ title: `${draftTitle(page)} · ${cur.sub}`, price: cur.price, lines: cur.lines, current: true });
  const loose = looseList();
  if (loose.length) {
    groups.push({
      title: 'Para la mesa',
      price: round2(loose.reduce((s, v) => s + v.qty * v.price, 0)),
      lines: loose.map((v) => `${v.name}${v.qty > 1 ? ` ×${v.qty}` : ''}`),
      loose: true,
    });
  }
  return groups;
}

// ------------------------------------------------------------
// Pasar de una escena a la otra (Bufé ↔ Nikkei) sin perder el pedido
// ------------------------------------------------------------
/** Va a la otra escena; si se pasa una acción, la otra escena la hace al abrir (ej. servir lomo saltado). */
export function goTo(target, action = null) {
  if (target === page) return;
  const t = commitDraft({ silent: true });
  if (action) sessionStorage.setItem(ACTION_KEY, JSON.stringify({ ...action, page: target, saved: t }));
  else if (t) sessionStorage.setItem(ACTION_KEY, JSON.stringify({ page: target, saved: t }));
  location.href = PAGES[target];
}
/** La acción pendiente para esta escena (se lee una vez). */
export function takeAction() {
  try {
    const a = JSON.parse(sessionStorage.getItem(ACTION_KEY) || 'null');
    if (a?.page !== page) return null;
    sessionStorage.removeItem(ACTION_KEY);
    return a;
  } catch {
    return null;
  }
}
/** Saca un plato de la lista (para quitarlo o, con edit, para editarlo en esta escena con su nota). */
export function takeDish(dishUid, { edit = false } = {}) {
  const i = data.dishes.findIndex((d) => d.uid === dishUid);
  if (i < 0) return null;
  const [d] = data.dishes.splice(i, 1);
  if (edit && d.type === page) {
    if (d.data.note) data.notes[page] = d.data.note;
    else delete data.notes[page];
  }
  write();
  return d;
}

// ------------------------------------------------------------
// "Se agregó X · Deshacer": aviso corto con un botón para volver atrás (5 s)
// ------------------------------------------------------------
let snack = null;
let snackTimer = 0;
let snackUndo = null;
export function undoToast(msg, undo) {
  if (!snack) {
    snack = document.createElement('div');
    snack.id = 'pd-snack';
    snack.setAttribute('role', 'status');
    snack.innerHTML = '<span class="ps-msg"></span><button type="button" class="ps-undo">Deshacer</button>';
    snack.querySelector('.ps-undo').addEventListener('click', () => {
      const fn = snackUndo;
      hideSnack();
      fn?.();
    });
    document.body.appendChild(snack);
  }
  snackUndo = undo;
  snack.querySelector('.ps-msg').textContent = msg;
  snack.hidden = false;
  requestAnimationFrame(() => snack.classList.add('show'));
  clearTimeout(snackTimer);
  snackTimer = setTimeout(hideSnack, 5000);
}
function hideSnack() {
  clearTimeout(snackTimer);
  snackUndo = null;
  if (!snack) return;
  snack.classList.remove('show');
  setTimeout(() => !snack.classList.contains('show') && (snack.hidden = true), 200);
}
/** Pone una cosa suelta en una cantidad (y avisa a la escena si es suya). */
export function changeLoose(v, qty) {
  setLoose(v.src, v.kind, v.id, qty, v.name, v.price);
  if (v.src === page) adapter?.onLooseChange?.(looseOf(page));
}

// ------------------------------------------------------------
// Aviso con botones (ej. "Tu plato está lleno")
// ------------------------------------------------------------
export function ask(html, actions) {
  clearTimeout(askTimer);
  askEl.innerHTML = `<p>${html}</p><div class="pd-ask-acts">${actions
    .map((a, i) => `<button type="button" class="${i === 0 ? 'pri' : ''}" data-i="${i}">${esc(a.label)}</button>`)
    .join('')}</div><button type="button" class="pd-ask-x" aria-label="Cerrar">×</button>`;
  askEl.hidden = false;
  requestAnimationFrame(() => askEl.classList.add('show'));
  askEl.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    hideAsk();
    if (b.dataset.i != null) actions[Number(b.dataset.i)].run();
  };
  askEl.querySelector('.pri')?.focus({ preventScroll: true });
  askTimer = setTimeout(hideAsk, 12000);
}
function hideAsk() {
  clearTimeout(askTimer);
  askEl.classList.remove('show');
  setTimeout(() => (askEl.hidden = true), 200);
}

// ------------------------------------------------------------
// Botón "Tu pedido" y panel con la lista
// ------------------------------------------------------------
function bump() {
  pill.classList.remove('bump');
  void pill.offsetWidth;
  pill.classList.add('bump');
}
function paintPill() {
  if (!pill) return;
  const n = itemCount();
  pill.querySelector('.pd-n').textContent = String(n);
  pill.querySelector('.pd-n').hidden = n === 0;
  pill.querySelector('.pd-sum').textContent = n ? soles(subtotal()) : '';
  pill.setAttribute('aria-label', n ? `Tu pedido: ${n} cosas, ${soles(subtotal())}` : 'Tu pedido está vacío');
  // La barra de la escena muestra el plato de la caja; si hay más cosas, también el total de todo
  const d = currentDraft();
  const others = round2(subtotal() - (d && !d.empty ? d.price : 0));
  if (allEl) {
    allEl.hidden = others <= 0;
    allEl.innerHTML = `<small>Todo</small><b>${soles(subtotal())}</b>`;
    allEl.setAttribute('aria-label', `Total de todo tu pedido: ${soles(subtotal())}. Ver tu pedido`);
  }
  if (mbar) {
    mbar.hidden = n === 0;
    mbar.querySelector('.mb-n').textContent = `${n} ${n === 1 ? 'cosa' : 'cosas'}`;
    mbar.querySelector('.mb-sum').textContent = soles(subtotal());
  }
}
function payNow() {
  const problem = draftProblem();
  if (problem) return toast(problem);
  if (panel.classList.contains('show')) closePanel();
  adapter?.pay?.();
}

// ------------------------------------------------------------
// "Pedir de nuevo": vuelve a poner un pedido anterior en la lista (revisado con la carta y el stock de hoy)
// ------------------------------------------------------------
let lastOrder; // undefined = no buscado · null = no hay · { number, total }
let lastAt = 0;
async function findLastOrder() {
  if (lastOrder !== undefined && Date.now() - lastAt < 60_000) return;
  lastAt = Date.now();
  let found = null;
  try {
    if (getUser()) {
      const r = await fetch('/api/account/me', { headers: authHeaders(), cache: 'no-store' });
      const o = r.ok ? (await r.json()).orders.find((x) => x.canRepeat && x.status !== 'cancelled') : null;
      if (o) found = { number: o.number, total: o.total };
    }
    if (!found && trackedOrders()[0]) found = { number: trackedOrders()[0].number, total: 0 };
  } catch {
    /* sin "lo de siempre" */
  }
  const changed = found?.number !== lastOrder?.number;
  lastOrder = found;
  if (changed && panel?.classList.contains('show') && isEmpty()) paintPanel();
}

export async function repeatOrder(number) {
  const token = trackedOrders().find((o) => o.number === number)?.token;
  let j;
  try {
    const r = await fetch(`/api/orders/${encodeURIComponent(number)}/repeat`, {
      headers: { ...authHeaders(), ...(token ? { 'X-Track-Token': token } : {}) },
      cache: 'no-store',
    });
    j = await r.json().catch(() => ({}));
    if (!r.ok) {
      toast(j.error || 'No se pudo repetir ese pedido.');
      if (r.status === 404 && lastOrder?.number === number) lastOrder = null;
      if (panel.classList.contains('show')) paintPanel();
      return false;
    }
  } catch {
    toast('Error de conexión. Intenta de nuevo.');
    return false;
  }
  commitDraft({ silent: true }); // lo que estaba en la caja se queda en la lista
  let full = 0;
  for (const d of j.dishes) {
    if (data.dishes.length >= MAX_DISHES) full++;
    else data.dishes.push({ uid: uid++, ...d });
  }
  for (const v of j.loose) {
    const k = `${v.src}:${v.kind}:${v.id}`;
    data.loose[k] = { ...v, qty: Math.min(20, (data.loose[k]?.qty || 0) + v.qty) };
  }
  write();
  adapter?.onLooseChange?.(looseOf(page));
  adapter?.onListChange?.();
  bump();
  openPanel();
  const notes = [...j.changed, ...j.skipped, ...(full ? [`No entraron ${full} plato(s): máximo ${MAX_DISHES} por pedido.`] : [])];
  if (notes.length) ask(`🔁 Pusimos tu pedido #${esc(number)} con los precios de hoy, pero ojo:<br />${notes.map((n) => `• ${esc(n)}`).join('<br />')}`, [{ label: 'Entendido', run: () => {} }]);
  else toast(`🔁 Listo: tu pedido #${number} está en 🧾 Tu pedido, con los precios de hoy.`);
  return true;
}
window.addEventListener('pp:repeat', (e) => e.detail?.number && repeatOrder(e.detail.number));

// ------------------------------------------------------------
// Antes de pagar: "¿Le agregas una chicha?" si no hay bebida (o un postre si no hay postre). Una vez por pedido.
// ------------------------------------------------------------
const SUGGEST_KEY = 'pp_sugerido';
const DRINK_CAT = /^(bebidas|gaseosas|refrescos|jugos)$/;
const DESSERT_CAT = /^postres?$/;
let menuCache = null;
/** Carta con el stock de ahora (máx. 1,5 s; se guarda un rato). */
async function menuNow(maxAge = 60_000) {
  if (menuCache && Date.now() - menuCache.at < maxAge) return menuCache.cats;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1500);
  try {
    const r = await fetch('/api/menu', { signal: ctrl.signal, cache: 'no-store' });
    const m = await r.json();
    menuCache = { at: Date.now(), cats: m.categories };
    return menuCache.cats;
  } finally {
    clearTimeout(t);
  }
}
const extrasMenu = async () => (await menuNow()).filter((c) => c.kind === 'extra');

// ------------------------------------------------------------
// ¿Se acabó algo de tu pedido mientras lo armabas? (otro cliente se llevó lo último)
// ------------------------------------------------------------
let short = new Map(); // itemId -> { name, left }
/** Cuánto de cada producto del Bufé lleva el pedido (platos, lo que trae el menú y lo suelto). */
function needs() {
  const need = new Map();
  const add = (id, n = 1) => need.set(id, (need.get(id) || 0) + n);
  const cur = currentDraft();
  const list = [...data.dishes, ...(cur && !cur.empty ? [{ type: page, data: cur.data }] : [])];
  for (const d of list) {
    if (d.type !== 'bufe') continue;
    (d.data.portions || []).forEach((p) => add(p.itemId));
    (d.data.comboExtras || []).forEach((id) => add(id));
  }
  for (const v of Object.values(data.loose)) if (v.src === 'bufe' && v.qty > 0) add(v.id, v.qty);
  return need;
}
const shortText = (it) => (it.left > 0 ? `solo quedan ${it.left} de ${it.name}` : `se acabó ${it.name}`);
/** Revisa el stock; si algo nuevo se acabó, avisa. Devuelve la lista de lo que falta. */
export async function checkStock({ fresh = false, quiet = false } = {}) {
  if (isEmpty()) {
    short = new Map();
    return [];
  }
  let cats;
  try {
    cats = await menuNow(fresh ? 0 : 20_000);
  } catch {
    return [...short.values()]; // sin conexión: lo de la última vez
  }
  const items = new Map(cats.flatMap((c) => c.items.map((it) => [it.id, it])));
  const next = new Map();
  for (const [id, n] of needs()) {
    const it = items.get(id);
    if (!it) next.set(id, { id, name: id, left: 0 });
    else if (it.stockLeft != null && it.stockLeft < n) next.set(id, { id, name: it.name, left: it.stockLeft });
  }
  const added = [...next.keys()].filter((id) => !short.has(id));
  const changed = added.length || next.size !== short.size;
  short = next;
  if (changed && panel?.classList.contains('show')) paintPanel();
  if (added.length && !quiet) {
    const first = next.get(added[0]);
    ask(`😕 Mientras armabas tu pedido, ${esc(shortText(first))}${added.length > 1 ? ` (y ${added.length - 1} más)` : ''}. Cámbialo o quítalo para poder pagar.`, [
      { label: 'Ver mi pedido', run: () => openPanel() },
      { label: 'Entendido', run: () => {} },
    ]);
  }
  return [...next.values()];
}
const shortIn = (d) => (d.type === 'bufe' ? [...new Set([...(d.data.portions || []).map((p) => p.itemId), ...(d.data.comboExtras || [])])].filter((id) => short.has(id)).map((id) => short.get(id)) : []);
setInterval(() => !document.hidden && !isEmpty() && checkStock(), 30_000);
document.addEventListener('visibilitychange', () => !document.hidden && !isEmpty() && checkStock());
function pickSuggestion(cats) {
  const ofCat = (re) => cats.filter((c) => re.test(c.id) || re.test(c.name.toLowerCase())).flatMap((c) => c.items);
  const drinks = ofCat(DRINK_CAT);
  const desserts = ofCat(DESSERT_CAT);
  const inOrder = (items) => {
    const ids = new Set(items.map((i) => i.id));
    if (Object.values(data.loose).some((v) => v.qty > 0 && ids.has(v.id))) return true;
    // Bebidas de Nikkei o incluidas en un menú del día
    if (items === drinks && Object.values(data.loose).some((v) => v.qty > 0 && v.kind === 'drink')) return true;
    return [...data.dishes.map((d) => d.data), currentDraft()?.data].some((x) => x?.comboExtras?.some((id) => ids.has(id)));
  };
  const free = (it) => it.available !== false && (it.stockLeft == null || it.stockLeft > (looseOf('bufe', 'extra')[it.id] || 0));
  // El primero que el dueño puso en la carta (ej. la chicha morada en Refrescos)
  const cheapest = (items) => items.find(free);
  if (drinks.length && !inOrder(drinks)) return cheapest(drinks) && { kind: 'drink', item: cheapest(drinks), why: 'Tu pedido no tiene bebida.' };
  if (desserts.length && !inOrder(desserts)) return cheapest(desserts) && { kind: 'dessert', item: cheapest(desserts), why: '¿Algo dulce para cerrar?' };
  return null;
}
/** La escena llama a esto antes de abrir el pago: si falta bebida o postre, lo ofrece una vez. */
export async function beforePay(go) {
  // Primero: que no falte nada (mejor saberlo ahora que al final del pago)
  const missing = await checkStock({ fresh: true, quiet: true });
  if (missing.length) {
    ask(`😕 Antes de pagar: ${missing.map((m) => esc(shortText(m))).join(', ')}. Cámbialo o quítalo de tu pedido.`, [
      { label: 'Ver mi pedido', run: () => openPanel() },
      { label: 'Entendido', run: () => {} },
    ]);
    return;
  }
  if (sessionStorage.getItem(SUGGEST_KEY) || isEmpty()) return go();
  let sug = null;
  try {
    sug = pickSuggestion(await extrasMenu());
  } catch {
    /* sin sugerencia: se paga directo */
  }
  if (!sug) return go();
  sessionStorage.setItem(SUGGEST_KEY, '1'); // no insistir: una sola vez por pedido
  const it = sug.item;
  const pic = it.image ? `<img class="pd-sug-img" src="${esc(it.image)}" alt="" />` : '';
  ask(`${pic}<span>${esc(sug.why)} ¿Le agregas <b>${esc(it.name)}</b> por <b>${soles(it.price)}</b>?</span>`, [
    {
      label: `Sí, agregar ${soles(it.price)}`,
      run: () => {
        const cur = looseOf('bufe', 'extra')[it.id] || 0;
        setLoose('bufe', 'extra', it.id, cur + 1, it.name, it.price);
        if (page === 'bufe') adapter?.onLooseChange?.(looseOf('bufe'));
        bump();
        toast(`${it.name} agregado a tu pedido.`);
        go();
      },
    },
    { label: 'No, gracias', run: go },
  ]);
}

export function openPanel() {
  noteFor = null;
  paintPanel();
  panel.hidden = false;
  requestAnimationFrame(() => panel.classList.add('show'));
  setTimeout(() => panel.querySelector('.pd-close').focus(), 60);
}
function closePanel() {
  panel.classList.remove('show');
  setTimeout(() => (panel.hidden = true), 220);
  pill.focus({ preventScroll: true });
}

let noteFor = null; // plato cuya nota se está escribiendo ('now' = el de la caja)
function noteBlock(key, note, type) {
  if (noteFor !== key) return note ? `<p class="pd-note">📝 ${esc(note)}</p>` : '';
  return `<div class="pd-note-ed">
      <label class="sr" for="pd-note-in">Nota para la cocina</label>
      <textarea id="pd-note-in" maxlength="${MAX_NOTE}" rows="2" placeholder="Ej.: sin cebolla, arroz aparte, alergia al maní…">${esc(note || '')}</textarea>
      <div class="pd-note-ideas">${NOTE_IDEAS[type].map((t) => `<button type="button" data-idea="${esc(t)}">+ ${esc(t)}</button>`).join('')}</div>
      <div class="pd-note-acts"><small><span id="pd-note-n">${(note || '').length}</span>/${MAX_NOTE}</small>
        <button type="button" data-note-cancel>Cancelar</button><button type="button" class="pri" data-note-save="${key}">Guardar nota</button></div>
    </div>`;
}
const noteBtn = (key, note) => (noteFor === key ? '' : `<button type="button" data-note="${key}">📝 ${note ? 'Editar nota' : 'Nota'}</button>`);

function paintPanel() {
  // Si se está escribiendo una nota, no se pierde lo escrito al repintar
  const typing = panel.querySelector('#pd-note-in');
  const draftText = typing ? typing.value : null;
  const list = dishes();
  const cur = currentDraft();
  const loose = looseList();
  const row = (d, i) => `<li class="pd-dish" data-uid="${d.uid}">
      <span class="pd-ico" aria-hidden="true">${d.type === 'bufe' ? '🍛' : '🥗'}</span>
      <div class="pd-txt"><strong>${esc(d.title)} <small>· ${esc(d.sub)}</small></strong><span>${esc(d.lines.filter((l) => !l.startsWith(NOTE_MARK)).join(' · '))}</span>
      ${shortIn(d).length ? `<em class="pd-short">⚠️ ${esc(shortIn(d).map(shortText).join(', '))}: edítalo o quítalo</em>` : ''}
      ${noteBlock(String(d.uid), d.data.note, d.type)}</div>
      <span class="pd-price">${soles(d.price)}</span>
      <div class="pd-acts"><button type="button" data-edit="${d.uid}">Editar</button>${noteBtn(String(d.uid), d.data.note)}<button type="button" class="del" data-del="${d.uid}" aria-label="Quitar ${esc(d.title)}">Quitar</button></div>
    </li>`;
  const curRow =
    cur && !cur.empty
      ? `<li class="pd-dish now">
      <span class="pd-ico" aria-hidden="true">${page === 'bufe' ? '🍛' : '🥗'}</span>
      <div class="pd-txt"><strong>${esc(draftTitle())} <small>· ${esc(cur.sub)} · en la caja ahora</small></strong><span>${esc(cur.lines.filter((l) => !l.startsWith(NOTE_MARK)).join(' · ') || cur.sub)}</span>
      ${cur.valid ? '' : `<em>${esc(cur.why || '')}</em>`}${
        shortIn({ type: page, data: cur.data }).length ? `<em class="pd-short">⚠️ ${esc(shortIn({ type: page, data: cur.data }).map(shortText).join(', '))}: cámbialo en la caja</em>` : ''
      }${noteBlock('now', data.notes[page], page)}</div>
      <span class="pd-price">${soles(cur.price)}</span>
      <div class="pd-acts"><button type="button" data-close-dish ${cur.valid ? '' : 'disabled'}>Listo, guardar</button>${noteBtn('now', data.notes[page])}</div>
    </li>`
      : '';
  const looseHtml = loose.length
    ? `<h3>Para la mesa</h3><ul class="pd-loose">${loose
        .map(
          (v) => `<li data-k="${esc(`${v.src}:${v.kind}:${v.id}`)}" class="${v.src === 'bufe' && short.has(v.id) ? 'short' : ''}"><span>${esc(v.name)}${
            v.src === 'bufe' && short.has(v.id) ? `<em class="pd-short">⚠️ ${esc(shortText(short.get(v.id)))}</em>` : ''
          }</span>
          <div class="pd-qty"><button type="button" data-q="-1" aria-label="Quitar uno de ${esc(v.name)}">−</button><b>${v.qty}</b><button type="button" data-q="1" aria-label="Agregar otro ${esc(v.name)}">+</button></div>
          <span class="pd-price">${soles(v.qty * v.price)}</span></li>`,
        )
        .join('')}</ul>`
    : '';
  const other = Object.entries(data.drafts).find(([p, d]) => p !== page && d && !d.empty);
  const otherRow = other
    ? `<li class="pd-dish now"><span class="pd-ico" aria-hidden="true">${other[0] === 'bufe' ? '🍛' : '🥗'}</span>
        <div class="pd-txt"><strong>${esc(draftTitle(other[0]))} <small>· sin terminar en ${other[0] === 'bufe' ? 'el Bufé' : 'Nikkei'}</small></strong>
        <span>${esc(other[1].lines.join(' · '))}</span><em>${esc(other[1].why || '')}</em></div>
        <span class="pd-price"></span>
        <div class="pd-acts"><button type="button" data-more="${other[0]}">Ir a terminarlo</button><button type="button" class="del" data-drop="${other[0]}">Quitar</button></div></li>`
    : '';
  const empty = !list.length && !curRow && !loose.length && !otherRow;
  if (empty) findLastOrder();
  const again = empty && lastOrder
    ? `<div class="pd-again"><span aria-hidden="true">🔁</span><div><strong>¿Lo de siempre?</strong><small>Tu pedido #${esc(lastOrder.number)}${lastOrder.total ? ` · ${soles(lastOrder.total)}` : ''}, con sus notas y decoración</small></div><button type="button" data-again="${esc(lastOrder.number)}">Pedir de nuevo</button></div>`
    : '';
  panel.querySelector('.pd-body').innerHTML = empty
    ? `<p class="pd-empty">Tu pedido está vacío.<br />Arma un plato del Bufé criollo o un bowl Nikkei: puedes pedir varios en la misma lista.</p>${again}`
    : `${list.length || curRow || otherRow ? `<h3>Platos y bowls</h3><ul class="pd-dishes">${list.map(row).join('')}${curRow}${otherRow}</ul>` : ''}${looseHtml}`;
  panel.querySelector('.pd-total strong').textContent = soles(subtotal());
  panel.querySelector('.pd-total span').textContent = empty ? 'Subtotal' : `Subtotal · ${itemCount()} cosa${itemCount() === 1 ? '' : 's'}`;
  panel.querySelector('.pd-pay').disabled = empty;
  const ta = panel.querySelector('#pd-note-in');
  if (ta) {
    if (draftText != null) ta.value = draftText;
    const n = panel.querySelector('#pd-note-n');
    ta.oninput = () => (n.textContent = String(ta.value.length));
    ta.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        panel.querySelector('[data-note-save]').click();
      }
    };
    if (draftText == null) {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  }
}

function onPanelClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.classList.contains('pd-close')) return closePanel();
  if (b.dataset.again) {
    b.disabled = true;
    b.textContent = 'Armando…';
    return repeatOrder(b.dataset.again);
  }
  if (b.dataset.note) {
    noteFor = b.dataset.note;
    return paintPanel();
  }
  if (b.dataset.idea) {
    const ta = panel.querySelector('#pd-note-in');
    const cur = ta.value.trim().replace(/[,.]$/, '');
    if (!cur.toLowerCase().includes(b.dataset.idea.toLowerCase())) ta.value = (cur ? `${cur}, ${b.dataset.idea.toLowerCase()}` : b.dataset.idea).slice(0, MAX_NOTE);
    ta.dispatchEvent(new Event('input'));
    ta.focus();
    return;
  }
  if (b.hasAttribute('data-note-cancel')) {
    noteFor = null;
    return paintPanel();
  }
  if (b.dataset.noteSave) {
    const text = panel.querySelector('#pd-note-in').value;
    noteFor = null;
    panel.querySelector('#pd-note-in').remove(); // que el repintado no recupere lo escrito
    setNote(b.dataset.noteSave, text);
    if (b.dataset.noteSave === 'now') adapter?.onListChange?.();
    toast(cleanNote(text) ? 'Nota guardada: la cocina la verá en tu plato.' : 'Nota quitada.');
    return;
  }
  if (b.dataset.del) {
    const uidDel = Number(b.dataset.del);
    const at = data.dishes.findIndex((x) => x.uid === uidDel);
    const d = dishes().find((x) => x.uid === uidDel);
    const gone = takeDish(uidDel);
    adapter?.onListChange?.();
    // Un toque de más no cuesta el plato entero: se puede recuperar
    if (gone)
      undoToast(`${d?.title || 'Plato'} quitado del pedido.`, () => {
        data.dishes.splice(Math.min(at, data.dishes.length), 0, gone);
        write();
        adapter?.onListChange?.();
        toast(`${d?.title || 'Plato'} volvió a tu pedido.`);
      });
    return;
  }
  if (b.dataset.drop) {
    const p = b.dataset.drop;
    const draft = data.drafts[p];
    const note = data.notes[p];
    data.drafts[p] = null;
    delete data.notes[p];
    write();
    undoToast('Plato sin terminar quitado.', () => {
      data.drafts[p] = draft;
      if (note) data.notes[p] = note;
      write();
    });
    return;
  }
  if (b.dataset.edit) {
    const d = data.dishes.find((x) => x.uid === Number(b.dataset.edit));
    if (!d) return;
    closePanel();
    if (d.type === page) {
      const saved = commitDraft({ silent: true });
      takeDish(d.uid, { edit: true });
      adapter.load(d.data);
      toast(saved ? `${saved} guardado. Editando el otro plato.` : 'Edítalo en la caja y vuelve a guardarlo.');
    } else goTo(d.type, { act: 'edit', uid: d.uid });
    return;
  }
  if (b.hasAttribute('data-close-dish')) {
    const t = commitDraft();
    if (t) {
      adapter.load(null);
      toast(`${t} guardado en tu pedido.`);
    }
    return;
  }
  if (b.dataset.q) {
    const k = b.closest('li').dataset.k;
    const v = data.loose[k];
    if (!v) return;
    const q = Math.max(0, Math.min(20, v.qty + Number(b.dataset.q)));
    setLoose(v.src, v.kind, v.id, q, v.name, v.price);
    if (v.src === page) adapter?.onLooseChange?.(looseOf(page));
    if (q === 0) undoToast(`${v.name} quitado.`, () => changeLoose(v, v.qty));
    return;
  }
  if (b.dataset.more) {
    closePanel();
    if (b.dataset.more === page) {
      const t = commitDraft();
      const cur = currentDraft();
      if (t || !cur || cur.empty) {
        adapter.load(null);
        if (t) toast(`${t} guardado. ¡Arma el siguiente!`);
      }
    } else goTo(b.dataset.more);
    return;
  }
  if (b.classList.contains('pd-pay')) payNow();
}

/**
 * adapter: {
 *   draft(): { empty, valid, why, data, sub, lines: [texto], price } — el plato que está en la caja
 *   load(data | null): pone ese plato en la caja (null = caja vacía)
 *   looseKinds: ['extra'] — tipos de cosas sueltas que maneja esta escena
 *   ownLoose(): [{ kind, id, qty, name, price }] — lo suelto que maneja esta escena
 *   onLooseChange(map): la lista cambió lo suelto de esta escena
 *   onListChange(): se quitó un plato (el stock de las bandejas cambia)
 *   pay(): abrir el pago
 * }
 */
export function initPedido(opts) {
  page = opts.page;
  adapter = opts.adapter;
  toast = opts.toast || toast;

  pill = document.createElement('button');
  pill.type = 'button';
  pill.id = 'pedido-btn';
  pill.innerHTML = '<span aria-hidden="true">🧾</span><span class="pd-lbl">Tu pedido</span><b class="pd-n" hidden>0</b><span class="pd-sum"></span>';
  pill.addEventListener('click', openPanel);
  const userBtn = document.getElementById('user-btn');
  if (userBtn) userBtn.before(pill);
  else document.body.appendChild(pill);

  const total = document.getElementById('total-display');
  if (total) {
    allEl = document.createElement('button');
    allEl.type = 'button';
    allEl.id = 'pd-all';
    allEl.hidden = true;
    allEl.title = 'Total de todo tu pedido (toca para verlo)';
    allEl.addEventListener('click', openPanel);
    total.after(allEl);
    total.title = 'Lo que llevas en este plato';
  }

  mbar = document.createElement('div');
  mbar.id = 'pedido-mbar';
  mbar.hidden = true;
  mbar.innerHTML = `<button type="button" class="mb-open" aria-label="Ver tu pedido"><span aria-hidden="true">🧾</span><span class="mb-txt"><span class="mb-n">0 cosas</span><b class="mb-sum">S/ 0.00</b></span><span class="mb-see">Ver</span></button>
    <button type="button" class="mb-pay">Pagar →</button>`;
  mbar.querySelector('.mb-open').addEventListener('click', openPanel);
  mbar.querySelector('.mb-pay').addEventListener('click', payNow);
  document.body.appendChild(mbar);

  panel = document.createElement('div');
  panel.id = 'pedido-panel';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'pd-title');
  panel.innerHTML = `<div class="pd-card">
      <header><h2 id="pd-title">Tu pedido</h2><button type="button" class="pd-close" aria-label="Cerrar">×</button></header>
      <div class="pd-body"></div>
      <div class="pd-more">
        <button type="button" data-more="bufe">+ Otro plato criollo</button>
        <button type="button" data-more="nikkei">+ Otro bowl Nikkei</button>
      </div>
      <footer><span class="pd-total"><span>Subtotal</span><strong>S/ 0.00</strong></span><button type="button" class="pd-pay">Pagar todo →</button></footer>
    </div>`;
  panel.addEventListener('click', (e) => (e.target === panel ? closePanel() : onPanelClick(e)));
  document.addEventListener('keydown', (e) => e.key === 'Escape' && panel.classList.contains('show') && closePanel());
  document.body.appendChild(panel);

  askEl = document.createElement('div');
  askEl.id = 'pedido-ask';
  askEl.hidden = true;
  askEl.setAttribute('role', 'alertdialog');
  document.body.appendChild(askEl);

  // Los enlaces a la otra escena guardan antes el plato de la caja
  document.addEventListener(
    'click',
    (e) => {
      const a = e.target.closest('a[href]');
      if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      const target = Object.entries(PAGES).find(([, p]) => p === url.pathname || (p === '/' && url.pathname === '/index.html'))?.[0];
      if (!target || target === page) return;
      e.preventDefault();
      goTo(target);
    },
    true,
  );
  // Lo que quedó armado en la otra escena (por ejemplo, el cliente volvió con el botón "atrás") pasa a la lista
  for (const [p, d] of Object.entries(data.drafts)) {
    if (p === page || !d || !d.valid || data.dishes.length >= MAX_DISHES) continue;
    const title = draftTitle(p);
    data.dishes.push({ uid: uid++, type: p, data: d.data, sub: d.sub, lines: d.lines, price: d.price });
    data.drafts[p] = null;
    delete data.notes[p];
    setTimeout(() => toast(`Tu ${title} quedó guardado en 🧾 Tu pedido.`), 900);
  }
  write();
}

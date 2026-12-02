// Bufé criollo: el cliente elige un plato con divisiones y se sirve porción por porción.
// Reutiliza la escena del poke (mostrador, caja, guante, barra, ticket y checkout).
import {
  calcSubtotal,
  calcTotal,
  computeSteps,
  firstFreeZone,
  formatSoles,
  indexMenu,
  randomPlate,
  remapPortions,
  shortSoles,
  zoneAt,
} from './bufeLogic.js';

const API = '/api';

// Hojas de sprites compartidas con el poke (se sirven por el backend)
const SHEETS = { bg: `${API}/assets/bg`, bxo: `${API}/assets/bxo`, bxc: `${API}/assets/bxc` };
const SHEET_W = 2048;
const SHEET_H = 1360;
const BOXES = { openBox: [259, 141, 1879, 1216], closedBox: [247, 136, 1901, 1261] };

const PAN_TABS = ['fondos', 'bases', 'guarniciones'];
const SHELF_TABS = ['entradas', 'bebidas', 'gaseosas', 'postres'];
const DRINK_CATS = ['bebidas', 'gaseosas'];
const SIDE_CATS = ['entradas', 'postres'];
const MAX_EXTRA_QTY = 20;

// ------------------------------------------------------------
// DOM
// ------------------------------------------------------------
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const counterEl = $('#counter');
const closedBoxBtn = $('#closed-box-btn');
const openCta = $('#open-cta');
const introP = $('#intro-copy p');
const panTabsEl = $('#pan-tabs');
const pansLayer = $('#pans-layer');
const shelfTabsEl = $('#shelf-tabs');
const shelfLayer = $('#shelf-layer');
const bottlesLayer = $('#bottles-layer');
const plateOptionsEl = $('#plate-options');
const platePickerEl = $('#plate-picker');
const openBoxEl = $('#open-box');
const openBoxSpr = $('#open-box-spr');
const plateSlot = $('#plate-slot');
const plateImgWrap = $('#plate-img-wrap');
const zonesLayer = $('#zones-layer');
const portionsLayer = $('#portions-layer');
const cremasLayer = $('#cremas-layer');
const potesLayer = $('#potes-layer');
const garnishLayer = $('#garnish-layer');
const rightCompEl = $('#right-comp');
const menuCardEl = $('#menu-card');
const extrasGrid = $('#extras-grid');
const miniBoxEl = $('#mini-box');
const miniGrid = $('#mini-grid');
const toastEl = $('#toast');
const totalDisplay = $('#total-display');
const topBtn = $('#top-btn');
const surpriseBtn = $('#surprise-btn');
const undoBtn = $('#undo-btn');
const clearBtn = $('#clear-btn');
const receiptEl = $('#receipt');
const rcLinesEl = $('#rc-lines');
const rcTotalEl = $('#rc-total');
const checkoutBtn = $('#checkout-btn');
const backBuildBtn = $('#back-build-btn');
const copyReceiptBtn = $('#copy-receipt-btn');
const deliveryLabel = $('#delivery-label');
const checkoutOverlay = $('#checkout-overlay');
const checkoutCard = $('#checkout-card');
const closeCheckoutBtn = $('#close-checkout');
const coForm = $('#co-form');
const coNameInput = $('#co-name');
const coPhoneInput = $('#co-phone');
const coLocLabel = $('#co-location-label');
const coLocSelect = $('#co-location');
const coErr = $('#co-err');
const coTotalEl = $('#co-total');
const placeOrderBtn = $('#place-order-btn');
const orderNumEl = $('.order-num');
const orderDetailEl = $('#order-detail');
const anotherBtn = $('#another-btn');
const howBtn = $('#how-btn');
const howPopover = $('#how-popover');
const navPopover = $('#nav-popover');
const drinksBadge = $('#drinks-badge');
const sidesBadge = $('#sides-badge');
const heldEl = $('#held');
const heldInner = $('#held-inner');
const gloveEl = $('#glove');

// ------------------------------------------------------------
// Estado
// ------------------------------------------------------------
let menu = null; // { categories, plates, deliveryFee, locations }
let idx = null; // índices de indexMenu(menu)
let zoneMasks = {}; // { plateId: [{x,y,w,h}] } esquina sup. izq. y tamaño, normalizados
const ZONE_MASK_DIR = '/img/bufe/platos/zonas/';
const HOT_CATS = new Set(['fondos', 'bases']); // humean al servirse
let uid = 1;
let state = freshState(false);
let history = [];
let held = null;
let pointer = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
let activeNavDrawer = null;
let panTab = PAN_TABS[0];
let shelfTab = SHELF_TABS[0];
let renderedPlateId = null;
let toastTimer = null;
let receiptTimer = null;
let receiptLineTimers = [];
const totalAnims = new WeakMap();
const plateAspect = new Map(); // id -> ancho/alto de la imagen del plato
const panEls = new Map(); // id -> botón (solo la pestaña visible)
const shelfEls = new Map();
const bottleEls = new Map();

function freshState(opened) {
  return {
    opened,
    plateId: null,
    portions: [], // { uid, zone, itemId }
    cremas: [], // { id, nx, ny }
    extras: {}, // { id: cantidad }
    served: false,
    receiptOpen: false,
    deliveryMode: 'pickup',
    tipPct: 0,
    checkoutOpen: false,
    confirmed: false,
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const itemsOf = (catId) => menu?.categories.find((c) => c.id === catId)?.items || [];
const catName = (catId) => menu?.categories.find((c) => c.id === catId)?.name || catId;
const currentPlate = () => (state.plateId ? idx.plates.get(state.plateId) : null);
const deliveryFee = () => menu?.deliveryFee ?? 0;

// ------------------------------------------------------------
// Sprites de las hojas compartidas (caja abierta y cerrada)
// ------------------------------------------------------------
function computeSpriteLayout(box, containerW, containerH) {
  const [x0, y0, x1, y1] = box;
  const bw = x1 - x0;
  const bh = y1 - y0;
  const k = Math.min(containerW / bw, containerH / bh);
  const w = bw * k;
  const h = bh * k;
  return { k, w, h, ml: (containerW - w) / 2, mt: (containerH - h) / 2, bgW: SHEET_W * k, bgH: SHEET_H * k, bgX: -x0 * k, bgY: -y0 * k };
}

function createSpriteEl(sheetKey, box, w, h) {
  const layout = computeSpriteLayout(box, w, h);
  const el = document.createElement('div');
  el.className = 'spr';
  const u = (v) => `calc(${v.toFixed(5)} * var(--u))`;
  el.style.width = u(layout.w);
  el.style.height = u(layout.h);
  el.style.marginLeft = u(layout.ml);
  el.style.marginTop = u(layout.mt);
  el.style.backgroundImage = `url("${SHEETS[sheetKey]}")`;
  el.style.backgroundSize = `${u(layout.bgW)} ${u(layout.bgH)}`;
  el.style.backgroundPosition = `${u(layout.bgX)} ${u(layout.bgY)}`;
  return { el, layout };
}

function imgEl(src, alt = '') {
  const img = document.createElement('img');
  img.className = 'spr-img';
  img.src = src;
  img.alt = alt;
  img.draggable = false;
  img.decoding = 'async';
  return img;
}

const U = (v) => `calc(${Number(v).toFixed(4)} * var(--u))`;

// ------------------------------------------------------------
// Geometría de la escena (idéntica a la del poke)
// ------------------------------------------------------------
counterEl.style.backgroundImage = `url("${SHEETS.bg}")`;
closedBoxBtn.appendChild(createSpriteEl('bxc', BOXES.closedBox, 38, 30).el);
const openBoxBuilt = createSpriteEl('bxo', BOXES.openBox, 42, 28);
openBoxSpr.appendChild(openBoxBuilt.el);

const kBox = openBoxBuilt.layout.k;
const [bx0, by0] = BOXES.openBox;
const boxML = openBoxBuilt.layout.ml;
const boxMT = openBoxBuilt.layout.mt;
// Compartimento izquierdo [330,223]-[1249,968] y derecho [1274,337]-[1757,866] en píxeles de la hoja
const leftComp = { x: boxML + (330 - bx0) * kBox, y: boxMT + (223 - by0) * kBox, w: (1249 - 330) * kBox, h: (968 - 223) * kBox };
const rightComp = { x: boxML + (1274 - bx0) * kBox, y: boxMT + (337 - by0) * kBox, w: (1757 - 1274) * kBox, h: (866 - 337) * kBox };
Object.assign(rightCompEl.style, { left: U(rightComp.x), top: U(rightComp.y), width: U(rightComp.w), height: U(rightComp.h) });
Object.assign(potesLayer.style, { left: U(rightComp.x), top: U(rightComp.y), width: U(rightComp.w), height: U(rightComp.h) });
// Potecitos de crema: una fila pequeña al frente del compartimento de los extras
const POTE_SLOTS = [
  { x: 0.16, y: 0.86 },
  { x: 0.39, y: 0.86 },
  { x: 0.62, y: 0.86 },
  { x: 0.85, y: 0.86 },
];

// Cajita extra (imagen propia de un solo compartimento); los extras van sobre su base de papel
$('#mini-box-spr').appendChild(imgEl('/img/bufe/otros/cajita.webp', ''));

function layoutPlateSlot(aspect = 1) {
  let h = leftComp.h * 0.98;
  let w = h * aspect;
  if (w > leftComp.w * 0.98) {
    w = leftComp.w * 0.98;
    h = w / aspect;
  }
  Object.assign(plateSlot.style, {
    left: U(leftComp.x + (leftComp.w - w) / 2),
    top: U(leftComp.y + (leftComp.h - h) / 2),
    width: U(w),
    height: U(h),
  });
}
layoutPlateSlot(1);

// ------------------------------------------------------------
// Toast y total animado
// ------------------------------------------------------------
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1700);
}

function animateMoney(el, target) {
  const prev = totalAnims.get(el) || { current: 0, raf: 0 };
  cancelAnimationFrame(prev.raf);
  const from = prev.current;
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / 450);
    const val = from + (target - from) * (1 - Math.pow(1 - t, 3));
    el.textContent = formatSoles(val);
    const raf = t < 1 ? requestAnimationFrame(tick) : 0;
    totalAnims.set(el, { current: t < 1 ? val : target, raf });
  };
  totalAnims.set(el, { current: from, raf: requestAnimationFrame(tick) });
}

function spotlight(els) {
  els.filter(Boolean).forEach((el) => {
    el.classList.remove('spotlight');
    void el.offsetWidth;
    el.classList.add('spotlight');
  });
}

// ------------------------------------------------------------
// Montaje de bandejas, estante, botellas y platos
// ------------------------------------------------------------
function renderTabs(container, tabIds, active, onPick) {
  container.innerHTML = '';
  tabIds.forEach((id) => {
    if (!itemsOf(id).length) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cat-tab';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(id === active));
    b.dataset.cat = id;
    b.textContent = catName(id);
    b.addEventListener('click', () => onPick(id));
    container.appendChild(b);
  });
}

function itemButton({ item, cls, wrapCls, x, y, idxInGrid, animate, kind }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `${cls} b-el${animate ? ' cat-in' : ''}`;
  btn.dataset.id = item.id;
  btn.setAttribute('aria-label', `${item.name}, ${shortSoles(item.price)}`);
  btn.style.left = U(x);
  btn.style.top = U(y);
  btn.style.setProperty('--d', `${idxInGrid * 50}ms`);
  btn.style.setProperty('--pd', `${idxInGrid * 35}ms`);

  const wrap = document.createElement('div');
  wrap.className = wrapCls;
  wrap.appendChild(imgEl(item.image, item.name));

  const tag = document.createElement('span');
  tag.className = 'pan-tag';
  tag.innerHTML = `<span class="pan-ico" aria-hidden="true">${esc(item.icon || '🍽️')}</span><span>${esc(item.name)}</span>`;

  const price = document.createElement('span');
  price.className = `price-chip${item.price === 0 ? ' free' : ''}`;
  price.textContent = shortSoles(item.price);

  const count = document.createElement('span');
  count.className = 'count-chip';

  btn.append(wrap, tag, price, count);
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !state.opened || state.receiptOpen) return;
    e.preventDefault();
    startPickup(kind, item, btn, e);
  });
  return btn;
}

function renderPans(animate = false) {
  pansLayer.innerHTML = '';
  panEls.clear();
  itemsOf(panTab).slice(0, 8).forEach((item, i) => {
    const btn = itemButton({
      item,
      cls: 'pan',
      wrapCls: 'pan-spr-wrap',
      x: 2.4 + (i % 2) * 10,
      y: 13.5 + Math.floor(i / 2) * 9.1,
      idxInGrid: i,
      animate,
      kind: 'portion',
    });
    pansLayer.appendChild(btn);
    panEls.set(item.id, btn);
  });
}

function renderShelf(animate = false) {
  shelfLayer.innerHTML = '';
  shelfEls.clear();
  itemsOf(shelfTab).slice(0, 8).forEach((item, i) => {
    const btn = itemButton({
      item,
      cls: 'shelf-item',
      wrapCls: 'shelf-spr-wrap',
      x: 75.4 + (i % 2) * 10.9,
      y: 13.5 + Math.floor(i / 2) * 9.1,
      idxInGrid: i + 11,
      animate,
      kind: 'extra',
    });
    shelfLayer.appendChild(btn);
    shelfEls.set(item.id, btn);
  });
}

function setPanTab(id, { silent = false } = {}) {
  if (!PAN_TABS.includes(id)) return;
  const changed = panTab !== id;
  panTab = id;
  renderTabs(panTabsEl, PAN_TABS, panTab, (t) => setPanTab(t));
  if (changed) renderPans(true);
  renderUI();
  if (changed && !silent) showToast(`${catName(id)}: toma una bandeja y sírvete.`);
}

function setShelfTab(id) {
  if (!SHELF_TABS.includes(id)) return;
  const changed = shelfTab !== id;
  shelfTab = id;
  renderTabs(shelfTabsEl, SHELF_TABS, shelfTab, (t) => setShelfTab(t));
  if (changed) renderShelf(true);
  renderUI();
}

function renderBottles() {
  bottlesLayer.innerHTML = '';
  itemsOf('cremas').slice(0, 4).forEach((item, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bottle b-el';
    btn.dataset.id = item.id;
    btn.setAttribute('aria-label', `Crema de ${item.name}, gratis`);
    btn.style.left = U(29.6 + i * 6.1);
    btn.style.setProperty('--d', `${(i + 8) * 50}ms`);
    const wrap = document.createElement('div');
    wrap.className = 'bottle-spr-wrap';
    wrap.appendChild(imgEl(item.image, item.name));
    const tag = document.createElement('span');
    tag.className = 'bottle-tag';
    tag.textContent = `${item.name} · S/ 0`;
    btn.append(wrap, tag);
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !state.opened || state.receiptOpen) return;
      e.preventDefault();
      if (!currentPlate()) {
        showToast('Primero elige tu plato ↗');
        spotlight([platePickerEl]);
        return;
      }
      startPickup('crema', item, btn, e);
    });
    bottlesLayer.appendChild(btn);
    bottleEls.set(item.id, btn);
  });
}

function renderPlateOptions() {
  plateOptionsEl.innerHTML = '';
  menu.plates.forEach((p) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'plate-opt';
    b.dataset.plate = p.id;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', 'false');
    b.setAttribute('aria-label', `${p.name}${p.price ? `, ${shortSoles(p.price)}` : ''}`);
    const img = document.createElement('img');
    img.src = p.image;
    img.alt = '';
    img.draggable = false;
    b.append(img);
    const label = document.createElement('span');
    label.textContent = p.shortName;
    const sub = document.createElement('span');
    sub.className = 'po-sub';
    sub.textContent = `${p.zones.length} porciones`;
    b.append(label, sub);
    b.addEventListener('click', () => {
      if (!state.opened || state.receiptOpen) return;
      selectPlate(p.id);
    });
    plateOptionsEl.appendChild(b);

    // Proporción real de la imagen para que las divisiones calcen
    const probe = new Image();
    probe.onload = () => {
      plateAspect.set(p.id, probe.naturalWidth / probe.naturalHeight);
      if (state.plateId === p.id) layoutPlateSlot(plateAspect.get(p.id));
    };
    probe.src = p.image;
  });
}

// ------------------------------------------------------------
// Historial (deshacer)
// ------------------------------------------------------------
function snapshot() {
  return {
    plateId: state.plateId,
    portions: state.portions.map((p) => ({ ...p })),
    cremas: state.cremas.map((c) => ({ ...c })),
    extras: { ...state.extras },
    served: state.served,
    receiptOpen: state.receiptOpen,
    deliveryMode: state.deliveryMode,
  };
}

function pushHistory() {
  history.push(snapshot());
  if (history.length > 50) history.shift();
  undoBtn.disabled = false;
}

function performUndo() {
  if (!history.length) return;
  if (held) cancelHeld();
  clearTimeout(receiptTimer);
  receiptLineTimers.forEach(clearTimeout);
  Object.assign(state, history.pop());
  const radio = document.querySelector(`input[name="fulfillment"][value="${state.deliveryMode}"]`);
  if (radio) radio.checked = true;
  renderUI();
  showToast('Deshecho.');
}

// ------------------------------------------------------------
// Render
// ------------------------------------------------------------
function syncBodyState() {
  let s = 'building';
  if (!state.opened) s = 'intro';
  else if (state.confirmed) s = 'confirmed';
  else if (state.checkoutOpen) s = 'checkout';
  else if (state.receiptOpen) s = 'receipt';
  document.body.dataset.state = s;
}

/** Vapor: tres hilos de humo que suben y se desvanecen (desfasados para que no se vean iguales). */
function steamEl(seed = 0) {
  const wrap = document.createElement('span');
  wrap.className = 'steam';
  wrap.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 3; i++) {
    const w = document.createElement('i');
    w.style.left = `${28 + i * 22 + ((Number(seed) * 7 + i * 13) % 9) - 4}%`;
    w.style.animationDelay = `${(i * 0.9 + (Number(seed) % 5) * 0.37).toFixed(2)}s`;
    w.style.animationDuration = `${(2.8 + ((Number(seed) + i) % 3) * 0.4).toFixed(2)}s`;
    wrap.appendChild(w);
  }
  return wrap;
}

function renderPlate(newUid = null) {
  const plate = currentPlate();
  plateSlot.classList.toggle('has-plate', Boolean(plate));

  if (renderedPlateId !== state.plateId) {
    plateImgWrap.innerHTML = '';
    if (plate) {
      layoutPlateSlot(plateAspect.get(plate.id) || 1);
      const img = imgEl(plate.image, plate.name);
      img.classList.add('plate-img', 'drop-in');
      plateImgWrap.appendChild(img);
    } else {
      layoutPlateSlot(1);
    }
    renderedPlateId = state.plateId;
  }

  // Divisiones (se marcan al llevar una porción)
  zonesLayer.innerHTML = '';
  portionsLayer.innerHTML = '';
  cremasLayer.innerHTML = '';
  if (!plate) return;

  const byZone = new Map(state.portions.map((p) => [p.zone, p]));
  plate.zones.forEach((z, i) => {
    const hint = document.createElement('div');
    hint.className = `zone-hint${byZone.has(i) ? '' : ' free'}`;
    hint.dataset.zone = String(i);
    Object.assign(hint.style, { left: `${z.x * 100}%`, top: `${z.y * 100}%`, width: `${z.w * 100}%`, height: `${z.h * 100}%` });
    zonesLayer.appendChild(hint);
  });

  // Porciones servidas: la comida toma la forma real de la división (máscara del plato),
  // con una base de la misma comida que llena el hueco y la porción encima con volumen.
  [...state.portions]
    .sort((a, b) => plate.zones[a.zone].y - plate.zones[b.zone].y)
    .forEach((p) => {
      const item = idx.items.get(p.itemId);
      const z = plate.zones[p.zone];
      if (!item || !z) return;
      const m = zoneMasks[plate.id]?.[p.zone];
      const box = m ? { cx: m.x + m.w / 2, cy: m.y + m.h / 2, w: m.w, h: m.h } : { cx: z.x, cy: z.y, w: z.w, h: z.h };
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pile-btn portion-btn${newUid === p.uid || newUid === 'ALL' ? ' dropping' : ''}`;
      btn.setAttribute('aria-label', `Devolver ${item.name}`);
      Object.assign(btn.style, {
        left: `${box.cx * 100}%`,
        top: `${box.cy * 100}%`,
        width: `${box.w * 100}%`,
        height: `${box.h * 100}%`,
        zIndex: String(Math.round(box.cy * 100)),
      });
      const src = item.portionImage || item.image;
      const food = document.createElement('div');
      food.className = 'food';
      if (m) {
        const url = `url("${ZONE_MASK_DIR}${plate.id}_${p.zone}.png")`;
        food.style.webkitMaskImage = url;
        food.style.maskImage = url;
      } else {
        food.classList.add('oval');
      }
      const fill = imgEl(src, '');
      fill.classList.add('food-fill');
      const top = imgEl(src, item.name);
      top.classList.add('food-top');
      const shade = document.createElement('span');
      shade.className = 'food-shade';
      food.append(fill, top, shade);
      btn.appendChild(food);
      if (HOT_CATS.has(item.categoryId)) btn.appendChild(steamEl(p.uid ?? p.zone));
      btn.addEventListener('click', (e) => {
        if (held || state.receiptOpen) return;
        e.stopPropagation();
        removePortion(p, btn);
      });
      portionsLayer.appendChild(btn);
    });

}

/** Cremas servidas: cada una en su potecito, en una esquina del compartimento del plato. */
function renderPotes(newId = null) {
  potesLayer.innerHTML = '';
  rightCompEl.classList.toggle('has-potes', state.cremas.length > 0);
  state.cremas.slice(0, POTE_SLOTS.length).forEach((c, i) => {
    const item = idx.items.get(c.id);
    if (!item) return;
    const slot = POTE_SLOTS[i];
    const pote = document.createElement('button');
    pote.type = 'button';
    pote.className = `pote${newId === c.id ? ' dropping' : ''}`;
    pote.dataset.id = c.id;
    pote.style.left = `${slot.x * 100}%`;
    pote.style.top = `${slot.y * 100}%`;
    pote.style.zIndex = String(Math.round(slot.y * 10) + 1);
    pote.setAttribute('aria-label', `Quitar crema de ${item.name}`);
    pote.title = `Crema de ${item.name} — clic para quitarla`;
    pote.appendChild(imgEl(item.portionImage || item.image, item.name));
    pote.addEventListener('click', (e) => {
      if (held || state.receiptOpen) return;
      e.stopPropagation();
      pushHistory();
      state.cremas = state.cremas.filter((x) => x !== c);
      renderUI();
      showToast(`Crema de ${item.name.toLowerCase()} retirada.`);
    });
    potesLayer.appendChild(pote);
  });
}

const BOX_EXTRAS = 4; // la caja grande lleva hasta 4 productos
const MINI_EXTRAS = 8; // la cajita lleva hasta 8 más

function extraButton(id, qty) {
  const item = idx.items.get(id);
  if (!item) return null;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'extra-btn';
  b.setAttribute('aria-label', `Quitar un ${item.name}`);
  b.title = `${item.name} ×${qty} — clic para quitar uno`;
  b.appendChild(imgEl(item.image, item.name));
  const chip = document.createElement('span');
  chip.className = 'count-chip';
  chip.textContent = `×${qty}`;
  b.appendChild(chip);
  b.addEventListener('click', (e) => {
    if (held || state.receiptOpen) return;
    e.stopPropagation();
    adjustExtra(id, -1);
  });
  return b;
}

function renderExtras() {
  const entries = Object.entries(state.extras).filter(([, q]) => q > 0);
  menuCardEl.classList.toggle('gone', entries.length > 0);

  // Caja grande: los 4 primeros
  extrasGrid.innerHTML = '';
  const inBox = entries.slice(0, BOX_EXTRAS);
  extrasGrid.dataset.n = String(inBox.length);
  inBox.forEach(([id, qty]) => {
    const b = extraButton(id, qty);
    if (b) extrasGrid.appendChild(b);
  });

  // Cajita: el resto (si no entra todo, el último hueco dice "+N")
  const rest = entries.slice(BOX_EXTRAS);
  const wasShown = miniBoxEl.classList.contains('show');
  miniBoxEl.classList.toggle('show', rest.length > 0);
  document.body.classList.toggle('has-mini-box', rest.length > 0);
  miniBoxEl.setAttribute('aria-hidden', rest.length > 0 ? 'false' : 'true');
  if (rest.length === 0) miniBoxEl.classList.remove('pop');
  if (rest.length > 0 && !wasShown) {
    miniBoxEl.classList.remove('pop');
    void miniBoxEl.offsetWidth;
    miniBoxEl.classList.add('pop');
  }
  miniGrid.innerHTML = '';
  const overflow = rest.length > MINI_EXTRAS;
  const inMini = overflow ? rest.slice(0, MINI_EXTRAS - 1) : rest;
  miniGrid.dataset.rows = rest.length > 4 ? '2' : '1';
  inMini.forEach(([id, qty]) => {
    const b = extraButton(id, qty);
    if (b) miniGrid.appendChild(b);
  });
  if (overflow) {
    const more = document.createElement('div');
    more.className = 'extra-more';
    more.textContent = `+${rest.length - inMini.length}`;
    more.title = 'Más productos: míralos en el recibo';
    miniGrid.appendChild(more);
  }
}

function renderUI(newUid = null) {
  if (!menu) return;
  renderPlate(newUid);
  renderPotes();
  renderExtras();

  // Bandejas usadas (con cuántas porciones)
  const counts = {};
  state.portions.forEach((p) => (counts[p.itemId] = (counts[p.itemId] || 0) + 1));
  panEls.forEach((btn, id) => {
    btn.classList.toggle('used', Boolean(counts[id]));
    btn.querySelector('.count-chip').textContent = counts[id] ? `×${counts[id]}` : '';
  });
  shelfEls.forEach((btn, id) => {
    const q = state.extras[id] || 0;
    btn.classList.toggle('used', q > 0);
    btn.querySelector('.count-chip').textContent = q ? `×${q}` : '';
  });
  const usedCremas = new Set(state.cremas.map((c) => c.id));
  bottleEls.forEach((btn, id) => btn.classList.toggle('used', usedCremas.has(id)));
  $$('.plate-opt').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.plate === state.plateId)));

  // Contadores del menú superior
  const qtyIn = (cats) => Object.entries(state.extras).reduce((s, [id, q]) => s + (cats.includes(idx.items.get(id)?.categoryId) ? q : 0), 0);
  const nDrinks = qtyIn(DRINK_CATS);
  const nSides = qtyIn(SIDE_CATS);
  drinksBadge.textContent = String(nDrinks);
  drinksBadge.classList.toggle('show', nDrinks > 0);
  sidesBadge.textContent = String(nSides);
  sidesBadge.classList.toggle('show', nSides > 0);

  // Pasos
  const steps = computeSteps(state, idx);
  $$('#steps-list .step').forEach((el, i) => {
    el.classList.toggle('done', steps.done[i]);
    el.classList.toggle('current', steps.current === i);
    el.querySelector('.step-badge').textContent = steps.done[i] ? '✓' : String(i + 1);
  });

  animateMoney(totalDisplay, calcSubtotal(state, idx));
  topBtn.disabled = !steps.canServe || state.receiptOpen;
  surpriseBtn.disabled = state.receiptOpen;
  undoBtn.disabled = history.length === 0;
  const hasAnything = Boolean(state.plateId) || state.portions.length > 0 || state.cremas.length > 0 || Object.keys(state.extras).length > 0;
  clearBtn.disabled = !hasAnything || state.receiptOpen;
  if (!state.served) garnishLayer.innerHTML = '';

  if (activeNavDrawer) renderNavPopover(activeNavDrawer);
  receiptEl.classList.toggle('show', state.receiptOpen);
  syncBodyState();
}

// ------------------------------------------------------------
// Acciones sobre el pedido
// ------------------------------------------------------------
function selectPlate(plateId, { silent = false } = {}) {
  const plate = idx.plates.get(plateId);
  if (!plate || state.plateId === plateId) return;
  pushHistory();
  const { kept, dropped } = remapPortions(state.portions, plate);
  state.plateId = plateId;
  state.portions = kept;
  plateSlot.classList.remove('squash');
  void plateSlot.offsetWidth;
  plateSlot.classList.add('squash');
  renderUI('ALL');
  if (silent) return;
  if (dropped.length) {
    showToast(`${plate.name}. Se devolvieron ${dropped.length} porción(es) que no entraban.`);
  } else {
    showToast(`${plate.name}: ${plate.zones.length} porciones. ¡A servirse!`);
  }
}

function servePortion(item, zone) {
  const plate = currentPlate();
  const prev = state.portions.find((p) => p.zone === zone);
  pushHistory();
  if (prev) state.portions = state.portions.filter((p) => p !== prev);
  const newUid = uid++;
  state.portions.push({ uid: newUid, zone, itemId: item.id });
  renderUI(newUid);
  if (prev && prev.itemId !== item.id) {
    showToast(`${item.name} en lugar de ${idx.items.get(prev.itemId)?.name}.`);
  } else {
    const libres = plate.zones.length - state.portions.length;
    showToast(`${item.name} servido · ${shortSoles(item.price)}${libres ? ` · quedan ${libres} división(es)` : ' · ¡plato lleno!'}`);
  }
}

function removePortion(p, btn) {
  const item = idx.items.get(p.itemId);
  const rect = btn.getBoundingClientRect();
  pushHistory();
  state.portions = state.portions.filter((x) => x.uid !== p.uid);
  renderUI();
  if (item) {
    flyBack(item.portionImage || item.image, rect, panEls.get(item.id), 0);
    showToast(`${item.name} devuelto.`);
  }
}

function adjustExtra(id, delta, { toast = true } = {}) {
  const item = idx.items.get(id);
  if (!item) return;
  const cur = state.extras[id] || 0;
  const next = Math.max(0, Math.min(MAX_EXTRA_QTY, cur + delta));
  if (next === cur) {
    if (delta > 0) showToast(`Máximo ${MAX_EXTRA_QTY} de ${item.name}.`);
    return;
  }
  pushHistory();
  if (next === 0) delete state.extras[id];
  else state.extras[id] = next;
  renderUI();
  if (toast) showToast(delta > 0 ? `${item.name} ×${next} · ${shortSoles(item.price)} c/u` : `${item.name} retirado.`);
}

function addCrema(item) {
  if (state.cremas.some((c) => c.id === item.id)) {
    showToast(`Ya tienes ${item.name.toLowerCase()}. Clic en el potecito para quitarlo.`);
    return false;
  }
  pushHistory();
  state.cremas.push({ id: item.id });
  renderUI();
  renderPotes(item.id);
  showToast(`Potecito de ${item.name.toLowerCase()}, de cortesía.`);
  return true;
}

function ensureBuilderReady() {
  if (!state.opened) {
    openBuilder(true);
    document.body.classList.add('ready');
  }
  if (state.receiptOpen) closeReceipt();
}

function ensurePlate() {
  if (currentPlate()) return currentPlate();
  const def = idx.plates.get('plato_4') || menu.plates[0];
  selectPlate(def.id, { silent: true });
  return currentPlate();
}

function quickServe(itemId) {
  ensureBuilderReady();
  const item = idx.items.get(itemId);
  if (!item) return;
  const plate = ensurePlate();
  const zone = firstFreeZone(plate, state.portions, item.categoryId === 'fondos');
  if (zone < 0) {
    showToast('Tu plato está lleno. Clic en una porción para devolverla o elige un plato más grande.');
    spotlight([platePickerEl]);
    return;
  }
  servePortion(item, zone);
}

function quickCrema(itemId) {
  ensureBuilderReady();
  const item = idx.items.get(itemId);
  const plate = ensurePlate();
  if (!plate || !item) return;
  addCrema(item);
}

function applySurprise() {
  ensureBuilderReady();
  closeNavPopover();
  pushHistory();
  const r = randomPlate(menu);
  state.plateId = r.plateId;
  state.portions = r.portions.map((p) => ({ ...p, uid: uid++ }));
  state.cremas = r.cremas;
  state.extras = r.extras;
  state.served = false;
  plateSlot.classList.remove('squash');
  void plateSlot.offsetWidth;
  plateSlot.classList.add('squash');
  renderUI('ALL');
  showToast('¡Plato sorpresa de la casa!');
}

function clearAll() {
  if (state.receiptOpen) return;
  pushHistory();
  Object.assign(state, { plateId: null, portions: [], cremas: [], extras: {}, served: false });
  renderUI();
  showToast('Plato limpio.');
}

// ------------------------------------------------------------
// Llevar con el guante (arrastrar o clic-clic)
// ------------------------------------------------------------
function getUnitPx() {
  return Math.min(window.innerWidth, window.innerHeight * 1.7778) / 100;
}

function renderHeldVisual() {
  heldInner.innerHTML = '';
  heldInner.style.transformOrigin = '';
  if (!held) {
    heldEl.classList.remove('active');
    return;
  }
  const u = getUnitPx();
  let w;
  let h;
  let src = held.item.image;
  if (held.kind === 'portion') {
    const r = plateSlot.getBoundingClientRect();
    w = currentPlate() ? r.width * 0.32 : 9 * u;
    h = w;
    src = held.item.portionImage || held.item.image;
    heldInner.style.transform = 'translate(-50%, -45%) rotate(-8deg)';
  } else if (held.kind === 'crema') {
    w = 5.6 * u;
    h = 14.1 * u;
    heldInner.style.transformOrigin = '50% 42%';
    heldInner.style.transform = 'translate(-40%, -40%) rotate(-130deg)';
  } else {
    w = 7.6 * u;
    h = 6.8 * u;
    heldInner.style.transform = 'translate(-50%, -48%)';
  }
  heldInner.style.width = `${w}px`;
  heldInner.style.height = `${h}px`;
  heldInner.appendChild(imgEl(src, ''));
  if (held.kind === 'crema') {
    heldInner.style.position = 'relative';
    const nozzle = document.createElement('span');
    nozzle.className = 'nozzle';
    heldInner.appendChild(nozzle);
  }
  heldEl.classList.add('active');
  positionHeld(pointer.x, pointer.y);
}

function positionHeld(x, y) {
  if (held) heldEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

function startPickup(kind, item, sourceEl, e) {
  if (held) cancelHeld();
  held = { kind, item, sourceEl, startX: e.clientX, startY: e.clientY, moved: false, clickCarry: false };
  if (kind === 'crema') sourceEl.classList.add('picked');
  if (kind === 'portion') plateSlot.classList.add('holding');
  pointer = { x: e.clientX, y: e.clientY };
  renderHeldVisual();
  updateGlove(e.clientX, e.clientY);
}

function plateNorm(x, y) {
  const r = plateSlot.getBoundingClientRect();
  return {
    nx: (x - r.left) / Math.max(1, r.width),
    ny: (y - r.top) / Math.max(1, r.height),
    inRect: x >= r.left && x <= r.right && y >= r.top && y <= r.bottom,
  };
}

function overOpenBox(x, y) {
  const inside = (el) => {
    const r = el.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  };
  return inside(openBoxEl) || (miniBoxEl.classList.contains('show') && inside(miniBoxEl));
}

function updateHoverGlows(x, y) {
  $$('.zone-hint.target').forEach((z) => z.classList.remove('target'));
  plateSlot.classList.remove('glow');
  rightCompEl.classList.remove('glow');
  if (!held) return;
  const plate = currentPlate();
  if (held.kind === 'portion' && plate) {
    const n = plateNorm(x, y);
    const zone = n.inRect ? zoneAt(plate, n.nx, n.ny) : -1;
    if (zone >= 0) zonesLayer.querySelector(`[data-zone="${zone}"]`)?.classList.add('target');
  } else if (held.kind === 'crema' && plate) {
    plateSlot.classList.toggle('glow', overOpenBox(x, y));
  } else if (held.kind === 'extra') {
    rightCompEl.classList.toggle('glow', overOpenBox(x, y));
  }
}

function clearHeldVisual() {
  if (held?.kind === 'crema') held.sourceEl.classList.remove('picked');
  held = null;
  heldEl.classList.remove('active');
  heldInner.innerHTML = '';
  plateSlot.classList.remove('holding', 'glow');
  rightCompEl.classList.remove('glow');
  $$('.zone-hint.target').forEach((z) => z.classList.remove('target'));
  updateGlove(pointer.x, pointer.y);
}

function cancelHeld() {
  if (pour) {
    cancelAnimationFrame(pour.raf);
    pour.svg.remove();
    pour = null;
  }
  if (!held) return;
  const prev = held;
  const rect = heldInner.getBoundingClientRect();
  clearHeldVisual();
  flyBack(prev.kind === 'portion' ? prev.item.portionImage || prev.item.image : prev.item.image, rect, prev.sourceEl, prev.kind === 'crema' ? -130 : -8);
}

function attemptDrop(x, y) {
  if (!held) return;
  const prev = held;
  const plate = currentPlate();

  if (prev.kind === 'portion') {
    if (!plate) {
      cancelHeld();
      showToast('Primero elige tu plato ↗');
      spotlight([platePickerEl]);
      return;
    }
    const n = plateNorm(x, y);
    const zone = n.inRect ? zoneAt(plate, n.nx, n.ny) : -1;
    if (zone < 0) {
      cancelHeld();
      showToast('Suéltalo sobre una división del plato.');
      return;
    }
    const replaced = state.portions.find((p) => p.zone === zone);
    clearHeldVisual();
    if (replaced && replaced.itemId !== prev.item.id) {
      const old = idx.items.get(replaced.itemId);
      const oldBtn = [...portionsLayer.children].find((b) => b.getAttribute('aria-label') === `Devolver ${old?.name}`);
      if (old && oldBtn) flyBack(old.portionImage || old.image, oldBtn.getBoundingClientRect(), panEls.get(old.id), 0);
    }
    servePortion(prev.item, zone);
    return;
  }

  if (prev.kind === 'crema') {
    if (plate && overOpenBox(x, y) && beginPour()) {
      finishPour(); // sin presionar: se echa un zigzag automático sobre el plato
      return;
    }
    const rect = heldInner.getBoundingClientRect();
    clearHeldVisual();
    if (!plate || !overOpenBox(x, y)) showToast('Llévala sobre el plato y presiona para echar la crema.');
    flyBack(prev.item.image, rect, prev.sourceEl, -130);
    return;
  }

  if (prev.kind === 'extra') {
    if (overOpenBox(x, y)) {
      clearHeldVisual();
      adjustExtra(prev.item.id, 1);
      const box = rightCompEl;
      box.classList.remove('glow');
    } else {
      cancelHeld();
      showToast('Suéltalo dentro de la caja.');
    }
  }
}

/** Animación de regreso a la bandeja (o se desvanece si la bandeja no está a la vista). */
function flyBack(src, fromRect, toEl, fromRot = 0, onDone = null) {
  if (!fromRect || !fromRect.width) return;
  const clone = document.createElement('div');
  clone.className = 'fly-clone';
  Object.assign(clone.style, { left: `${fromRect.left}px`, top: `${fromRect.top}px`, width: `${fromRect.width}px`, height: `${fromRect.height}px` });
  clone.appendChild(imgEl(src, ''));
  document.body.appendChild(clone);

  let to = `translate(0, -30px) scale(0.6)`;
  if (toEl && toEl.isConnected) {
    const t = toEl.getBoundingClientRect();
    const dx = t.left + t.width / 2 - (fromRect.left + fromRect.width / 2);
    const dy = t.top + t.height / 2 - (fromRect.top + fromRect.height / 2);
    const s = Math.min((t.width * 0.72) / fromRect.width, (t.height * 0.72) / fromRect.height, 1.15);
    to = `translate(${dx}px, ${dy}px) scale(${s})`;
  }
  const anim = clone.animate(
    [
      { transform: `translate(0, 0) rotate(${fromRot}deg) scale(1)`, opacity: 1 },
      { transform: `${to} rotate(0deg)`, opacity: toEl && toEl.isConnected ? 0.15 : 0 },
    ],
    { duration: 430, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  );
  anim.onfinish = () => {
    clone.remove();
    if (onDone) onDone();
  };
}

window.addEventListener('pointermove', (e) => {
  pointer = { x: e.clientX, y: e.clientY };
  updateGlove(e.clientX, e.clientY);
  if (!held) return;
  positionHeld(e.clientX, e.clientY);
  if (Math.hypot(e.clientX - held.startX, e.clientY - held.startY) > 8) held.moved = true;
  updateHoverGlows(e.clientX, e.clientY);
  // Arrastrando la botella con el botón presionado: echa crema en cuanto pasa sobre el plato
  if (held.kind === 'crema' && !held.clickCarry && e.buttons & 1 && !pour?.active && overPlate(e.clientX, e.clientY)) beginPour();
  if (pour?.active) pourStep();
});

window.addEventListener('pointerdown', (e) => {
  if (!held || e.button !== 0 || !held.clickCarry) return;
  e.preventDefault();
  // Con la botella en la mano: presionar sobre el plato = echar crema
  if (held.kind === 'crema' && overPlate(e.clientX, e.clientY) && beginPour()) return;
  attemptDrop(e.clientX, e.clientY);
});

window.addEventListener('pointerup', (e) => {
  if (pour?.active) {
    finishPour();
    return;
  }
  if (!held || held.clickCarry) return;
  if (!held.moved) {
    held.clickCarry = true; // clic para tomar, clic para soltar
    return;
  }
  attemptDrop(e.clientX, e.clientY);
});

// ------------------------------------------------------------
// Echar crema: sale en tiras que siguen el movimiento y luego se guarda en su potecito
// ------------------------------------------------------------
const SVG_NS = 'http://www.w3.org/2000/svg';
let pour = null; // { item, svg, strip, len, active, raf }

function overPlate(x, y) {
  if (!currentPlate()) return false;
  const n = plateNorm(x, y);
  return n.inRect && ((n.nx - 0.5) / 0.47) ** 2 + ((n.ny - 0.5) / 0.47) ** 2 <= 1;
}

function nozzlePoint() {
  const tip = heldInner.querySelector('.nozzle');
  if (!tip) return { ...pointer };
  const r = tip.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function svgPath(stroke, width, extra = {}) {
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', stroke);
  p.setAttribute('stroke-width', String(width));
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  p.setAttribute('vector-effect', 'non-scaling-stroke');
  Object.entries(extra).forEach(([k, v]) => p.setAttribute(k, v));
  return p;
}

function newStrip() {
  const px = plateSlot.getBoundingClientRect().width;
  const g = document.createElementNS(SVG_NS, 'g');
  const base = svgPath(pour.item.color || '#f2c230', Math.max(5, px * 0.04));
  const hi = svgPath('rgba(255,255,255,0.55)', Math.max(1.5, px * 0.01), { transform: 'translate(-0.25,-0.35)' });
  g.append(base, hi);
  pour.svg.appendChild(g);
  pour.strip = { base, hi, pts: [] };
}

/** Empieza a echar (o sigue, si ya había tiras de esta crema). */
function beginPour() {
  if (!held || held.kind !== 'crema' || !currentPlate()) return false;
  if (state.cremas.some((c) => c.id === held.item.id)) {
    showToast(`Ya tienes ${held.item.name.toLowerCase()} en tu caja. Clic en su potecito para quitarlo.`);
    return false;
  }
  if (!pour || pour.item !== held.item) {
    if (pour) pour.svg.remove();
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'drizzle');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('preserveAspectRatio', 'none');
    plateSlot.appendChild(svg);
    pour = { item: held.item, svg, strip: null, len: 0, active: false, raf: 0 };
  }
  newStrip();
  pour.active = true;
  heldInner.classList.add('squeezing');
  const tick = () => {
    if (!pour?.active) return;
    pourStep(true);
    pour.raf = requestAnimationFrame(tick);
  };
  pour.raf = requestAnimationFrame(tick);
  return true;
}

/** Agrega un punto a la tira en la boquilla; si la mano está quieta, la crema se enrosca. */
function pourStep(idle = false) {
  if (!pour?.active) return;
  const t = nozzlePoint();
  if (!overPlate(t.x, t.y)) {
    if (pour.strip.pts.length) newStrip(); // al salir del plato se corta la tira
    return;
  }
  const n = plateNorm(t.x, t.y);
  let x = n.nx * 100;
  let y = n.ny * 100;
  const pts = pour.strip.pts;
  const last = pts[pts.length - 1];
  if (last) {
    const d = Math.hypot(x - last[0], y - last[1]);
    if (idle && d < 0.4) {
      const a = performance.now() / 90;
      x += Math.cos(a) * 1.6;
      y += Math.sin(a) * 1.1;
    } else if (d < 0.8) return;
    pour.len += Math.hypot(x - last[0], y - last[1]);
  }
  if (pts.length > 400) return;
  pts.push([x, y]);
  pour.strip.base.setAttribute('d', smoothPath(pts));
  pour.strip.hi.setAttribute('d', smoothPath(pts));
}

function smoothPath(pts) {
  if (pts.length === 1) return `M${pts[0][0]},${pts[0][1]} l0.01,0.01`;
  let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q${pts[i][0].toFixed(2)},${pts[i][1].toFixed(2)} ${mx.toFixed(2)},${my.toFixed(2)}`;
  }
  const l = pts[pts.length - 1];
  return `${d} L${l[0].toFixed(2)},${l[1].toFixed(2)}`;
}

/** Zigzag automático (si solo soltaste la botella o apenas presionaste). */
function autoDrizzle(p, cx, cy) {
  return new Promise((resolve) => {
    newStrip();
    const strip = p.strip;
    const N = 26;
    let i = 0;
    const step = () => {
      const t = i / (N - 1);
      strip.pts.push([cx - 14 + t * 28, cy + (i % 2 ? 5 : -5) + Math.sin(t * 6) * 1.2]);
      strip.base.setAttribute('d', smoothPath(strip.pts));
      strip.hi.setAttribute('d', smoothPath(strip.pts));
      i++;
      if (i < N) setTimeout(step, 16);
      else resolve();
    };
    step();
  });
}

/** Suelta la botella: las tiras se ven un momento en el plato y luego vuelan a su potecito. */
async function finishPour() {
  if (!pour) return;
  const p = pour;
  p.active = false;
  cancelAnimationFrame(p.raf);
  heldInner.classList.remove('squeezing');
  if (held) {
    const rect = heldInner.getBoundingClientRect();
    const src = held.sourceEl;
    const img = held.item.image;
    clearHeldVisual();
    flyBack(img, rect, src, -130);
  }
  if (p.len < 6) {
    const z = currentPlate()?.zones[0];
    await autoDrizzle(p, z ? z.x * 100 : 50, z ? z.y * 100 : 55);
  }
  await new Promise((r) => setTimeout(r, 650));
  if (pour !== p) return; // se canceló o se limpió mientras tanto
  pour = null;
  if (!addCrema(p.item)) {
    p.svg.remove();
    return;
  }
  const pote = potesLayer.querySelector(`[data-id="${p.item.id}"]`);
  const r = plateSlot.getBoundingClientRect();
  let b = null;
  try {
    b = p.svg.getBBox();
  } catch {
    b = null;
  }
  if (!pote || !b || !b.width) {
    p.svg.remove();
    return;
  }
  const box = { x: r.left + (b.x / 100) * r.width, y: r.top + (b.y / 100) * r.height, w: (b.width / 100) * r.width, h: (b.height / 100) * r.height };
  pote.style.visibility = 'hidden';
  const t = pote.getBoundingClientRect();
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = t.left + t.width / 2 - cx;
  const dy = t.top + t.height * 0.3 - cy;
  const sc = Math.min(1, (t.width * 0.8) / Math.max(box.w, box.h));
  p.svg.style.transformOrigin = `${cx - r.left}px ${cy - r.top}px`;
  const anim = p.svg.animate(
    [
      { transform: 'translate(0px, 0px) scale(1)', opacity: 1 },
      { transform: `translate(${dx * 0.4}px, ${dy * 0.4 - 30}px) scale(${(1 + sc) / 2})`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx}px, ${dy}px) scale(${sc})`, opacity: 0.2 },
    ],
    { duration: 620, easing: 'cubic-bezier(0.45, 0, 0.25, 1)' },
  );
  anim.onfinish = () => {
    p.svg.remove();
    pote.style.visibility = '';
    pote.classList.remove('dropping');
    void pote.offsetWidth;
    pote.classList.add('dropping');
  };
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (held) cancelHeld();
    else if (activeNavDrawer) closeNavPopover();
    else if (howPopover.classList.contains('open')) toggleHowPopover(false);
    else if (state.checkoutOpen && !state.confirmed) closeCheckout();
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    e.preventDefault();
    performUndo();
  }
});

// Guante
const POINT_SELECTOR = 'button, a, input, select, label, .pan, .bottle, .shelf-item, .pile-btn, #closed-box-btn';
function updateGlove(x, y) {
  gloveEl.classList.add('visible');
  let pose = 'open';
  if (held) pose = 'grab';
  else if (document.elementFromPoint(x, y)?.closest(POINT_SELECTOR)) pose = 'point';
  gloveEl.dataset.pose = pose;
  const ox = pose === 'point' ? -17 : -26;
  const oy = pose === 'point' ? -7 : -26;
  gloveEl.style.transform = `translate3d(${x + ox}px, ${y + oy}px, 0)`;
}
document.addEventListener('pointerleave', () => gloveEl.classList.remove('visible'));

// ------------------------------------------------------------
// Intro
// ------------------------------------------------------------
function openBuilder(silent = false) {
  if (state.opened || !menu) return;
  state.opened = true;
  document.body.classList.add('open');
  syncBodyState();
  if (!silent) showToast('Elige tu plato y sírvete desde las bandejas.');
  setTimeout(() => document.body.classList.add('ready'), 1250);
}
closedBoxBtn.addEventListener('click', () => openBuilder(false));
openCta.addEventListener('click', () => openBuilder(false));

// ------------------------------------------------------------
// Barra inferior
// ------------------------------------------------------------
$$('#steps-list .step').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!state.opened || state.receiptOpen) return;
    const step = Number(btn.dataset.step);
    if (step === 0) {
      spotlight([platePickerEl]);
      showToast(state.plateId ? 'Puedes cambiar de plato cuando quieras.' : 'Elige un plato de 2 a 5 divisiones.');
    } else if (step === 1) {
      setPanTab('fondos', { silent: true });
      spotlight([...panEls.values()]);
      showToast('Lleva un fondo a la división grande del plato.');
    } else if (step === 2) {
      setPanTab(panTab === 'bases' ? 'guarniciones' : 'bases', { silent: true });
      spotlight([...panEls.values()]);
      showToast('Completa las divisiones con bases y guarniciones.');
    } else {
      spotlight([...bottleEls.values()]);
      showToast('Toma una crema y suéltala en la caja: va en su potecito. ¡Son gratis!');
    }
  });
});

surpriseBtn.addEventListener('click', applySurprise);
clearBtn.addEventListener('click', clearAll);
undoBtn.addEventListener('click', performUndo);

// ------------------------------------------------------------
// Cajones del menú superior (Carta, Entradas y postres, Bebidas)
// ------------------------------------------------------------
function closeNavPopover() {
  activeNavDrawer = null;
  navPopover.classList.remove('open');
  $$('.nav-link').forEach((l) => {
    l.classList.toggle('active', l.dataset.nav === 'build');
    if (l.hasAttribute('aria-expanded')) l.setAttribute('aria-expanded', 'false');
  });
}

function openNavPopover(tab) {
  if (activeNavDrawer === tab) return closeNavPopover();
  toggleHowPopover(false);
  activeNavDrawer = tab;
  renderNavPopover(tab);
  navPopover.classList.add('open');
  $$('.nav-link').forEach((l) => {
    l.classList.toggle('active', l.dataset.nav === tab);
    if (l.hasAttribute('aria-expanded')) l.setAttribute('aria-expanded', String(l.dataset.nav === tab));
  });
}

function rowInfo(item) {
  return `<div class="np-info">
      <img class="np-thumb" src="${esc(item.image)}" alt="" />
      <span class="np-name">${esc(item.name)}</span>
      <span class="np-price">${shortSoles(item.price)}</span>
    </div>`;
}

function qtyRow(item) {
  const qty = state.extras[item.id] || 0;
  return `<div class="np-row">${rowInfo(item)}
      <div class="np-qty-wrap">
        ${qty > 0 ? `<button type="button" class="np-qty-btn" data-dec="${item.id}" aria-label="Quitar un ${esc(item.name)}">−</button><span class="np-qty-val">${qty}</span>` : ''}
        <button type="button" class="np-qty-btn" data-inc="${item.id}" aria-label="Agregar un ${esc(item.name)}">+</button>
      </div>
    </div>`;
}

function section(title, rows) {
  return `<div class="np-sec"><div class="np-sec-title">${esc(title)}</div><div class="np-list">${rows}</div></div>`;
}

function renderNavPopover(tab) {
  const titles = { menu: 'Carta del bufé', entradas: 'Entradas y postres', drinks: 'Bebidas' };
  let body = '';
  if (tab === 'menu') {
    const counts = {};
    state.portions.forEach((p) => (counts[p.itemId] = (counts[p.itemId] || 0) + 1));
    body += PAN_TABS.map((c) =>
      section(`${catName(c)} · por porción`, itemsOf(c).map((it) => `<div class="np-row">${rowInfo(it)}
          <button type="button" class="np-action-btn ${counts[it.id] ? 'coral' : ''}" data-serve="${it.id}">${counts[it.id] ? `+ Servir (${counts[it.id]})` : '+ Servir'}</button>
        </div>`).join('')),
    ).join('');
    const used = new Set(state.cremas.map((c) => c.id));
    body += section('Cremas de la casa', itemsOf('cremas').map((it) => `<div class="np-row">${rowInfo(it)}
        <button type="button" class="np-action-btn ${used.has(it.id) ? 'coral' : ''}" data-crema="${it.id}" ${used.has(it.id) ? 'disabled' : ''}>${used.has(it.id) ? 'En tu caja' : '+ Agregar'}</button>
      </div>`).join(''));
    body += SHELF_TABS.map((c) => section(catName(c), itemsOf(c).map(qtyRow).join(''))).join('');
  } else if (tab === 'entradas') {
    body = SIDE_CATS.map((c) => section(catName(c), itemsOf(c).map(qtyRow).join(''))).join('');
  } else if (tab === 'drinks') {
    body = DRINK_CATS.map((c) => section(catName(c), itemsOf(c).map(qtyRow).join(''))).join('');
  }

  navPopover.innerHTML = `
    <div class="np-head">
      <h3>${titles[tab] || 'Carta'}</h3>
      <button type="button" class="np-close" id="np-close-btn" aria-label="Cerrar">×</button>
    </div>${body}`;

  navPopover.querySelector('#np-close-btn').addEventListener('click', closeNavPopover);
  navPopover.querySelectorAll('[data-serve]').forEach((b) => b.addEventListener('click', () => quickServe(b.dataset.serve)));
  navPopover.querySelectorAll('[data-crema]').forEach((b) => b.addEventListener('click', () => quickCrema(b.dataset.crema)));
  navPopover.querySelectorAll('[data-inc]').forEach((b) => b.addEventListener('click', () => { ensureBuilderReady(); adjustExtra(b.dataset.inc, 1); }));
  navPopover.querySelectorAll('[data-dec]').forEach((b) => b.addEventListener('click', () => adjustExtra(b.dataset.dec, -1)));
}

$$('.nav-link').forEach((link) => {
  link.addEventListener('click', (e) => {
    const nav = link.dataset.nav;
    if (nav === 'external') return; // enlace normal (Nikkei)
    e.preventDefault();
    e.stopPropagation();
    if (!menu) return;
    if (nav === 'help') {
      closeNavPopover();
      toggleHowPopover();
      return;
    }
    if (nav === 'build') {
      closeNavPopover();
      toggleHowPopover(false);
      ensureBuilderReady();
      renderUI();
      showToast('¡Arma tu plato criollo!');
      return;
    }
    if (!state.opened) openBuilder(true);
    if (nav === 'entradas') {
      setShelfTab('entradas');
      spotlight([...shelfEls.values()]);
    }
    if (nav === 'drinks') {
      setShelfTab('gaseosas');
      spotlight([...shelfEls.values()]);
    }
    openNavPopover(nav);
  });
});

function toggleHowPopover(force) {
  const next = typeof force === 'boolean' ? force : !howPopover.classList.contains('open');
  if (next) closeNavPopover();
  howPopover.classList.toggle('open', next);
  howBtn.setAttribute('aria-expanded', String(next));
}
howBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleHowPopover();
});
navPopover.addEventListener('click', (e) => e.stopPropagation());
document.addEventListener('click', (e) => {
  if (howPopover.classList.contains('open') && !e.target.closest('.how-wrap')) toggleHowPopover(false);
  if (activeNavDrawer && !e.target.closest('#nav-popover') && !e.target.closest('.nav-link')) closeNavPopover();
});

// ------------------------------------------------------------
// Servir, ticket y checkout
// ------------------------------------------------------------
function spawnParsley() {
  garnishLayer.innerHTML = '';
  const plate = currentPlate();
  if (!plate) return;
  state.portions.forEach((p) => {
    const z = plate.zones[p.zone];
    for (let i = 0; i < 9; i++) {
      const piece = document.createElement('span');
      piece.className = 'g-piece g-parsley';
      const r = Math.sqrt(Math.random()) * 0.42;
      const t = Math.random() * Math.PI * 2;
      piece.style.left = `${((z.x + Math.cos(t) * z.w * r) * 100).toFixed(2)}%`;
      piece.style.top = `${((z.y + Math.sin(t) * z.h * r) * 100).toFixed(2)}%`;
      piece.style.setProperty('--gr', `${Math.round(Math.random() * 360)}deg`);
      piece.style.setProperty('--gd', `${Math.round(Math.random() * 340)}ms`);
      garnishLayer.appendChild(piece);
    }
  });
}

function buildReceiptLines() {
  const lines = [];
  const plate = currentPlate();
  if (plate) lines.push({ label: plate.name, price: shortSoles(plate.price), free: plate.price === 0 });
  const counts = new Map();
  state.portions.forEach((p) => counts.set(p.itemId, (counts.get(p.itemId) || 0) + 1));
  counts.forEach((qty, id) => {
    const it = idx.items.get(id);
    if (it) lines.push({ label: qty > 1 ? `${it.name} ×${qty}` : it.name, price: formatSoles(it.price * qty) });
  });
  state.cremas.forEach((c) => {
    const it = idx.items.get(c.id);
    if (it) lines.push({ label: `Crema de ${it.name.toLowerCase()}`, price: shortSoles(it.price), free: it.price === 0 });
  });
  Object.entries(state.extras).forEach(([id, qty]) => {
    const it = idx.items.get(id);
    if (it && qty) lines.push({ label: qty > 1 ? `${it.name} ×${qty}` : it.name, price: formatSoles(it.price * qty) });
  });
  if (state.deliveryMode === 'delivery') lines.push({ label: 'Delivery', price: formatSoles(deliveryFee()), delivery: true });
  return lines;
}

function syncReceiptDeliveryLine() {
  const existing = rcLinesEl.querySelector('.rc-delivery-line');
  if (state.deliveryMode === 'delivery' && !existing) {
    const li = document.createElement('li');
    li.className = 'rc-line in rc-delivery-line';
    li.innerHTML = `<span>Delivery</span><span class="rc-p">${formatSoles(deliveryFee())}</span>`;
    rcLinesEl.appendChild(li);
  } else if (state.deliveryMode !== 'delivery' && existing) {
    existing.remove();
  }
}

function showReceipt() {
  closeNavPopover();
  receiptLineTimers.forEach(clearTimeout);
  receiptLineTimers = [];
  rcLinesEl.innerHTML = '';
  buildReceiptLines().forEach((line, i) => {
    const li = document.createElement('li');
    li.className = `rc-line${line.free ? ' sauce' : ''}${line.delivery ? ' rc-delivery-line' : ''}`;
    li.innerHTML = `<span>${esc(line.label)}</span><span class="rc-p">${esc(line.price)}</span>`;
    rcLinesEl.appendChild(li);
    receiptLineTimers.push(setTimeout(() => li.classList.add('in'), 120 + i * 110));
  });
  state.receiptOpen = true;
  renderUI();
  totalAnims.set(rcTotalEl, { current: 0, raf: 0 });
  animateMoney(rcTotalEl, calcTotal(state, idx, { deliveryFee: deliveryFee(), includeDelivery: true }));
}

function closeReceipt() {
  clearTimeout(receiptTimer);
  receiptLineTimers.forEach(clearTimeout);
  receiptLineTimers = [];
  state.served = false;
  state.receiptOpen = false;
  garnishLayer.innerHTML = '';
}

topBtn.addEventListener('click', () => {
  if (topBtn.disabled) return;
  if (held) cancelHeld();
  closeNavPopover();
  pushHistory();
  state.served = true;
  spawnParsley();
  showToast('¡Buen provecho!');
  topBtn.disabled = true;
  clearTimeout(receiptTimer);
  receiptTimer = setTimeout(showReceipt, 650);
});

$$('input[name="fulfillment"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    if (!radio.checked) return;
    state.deliveryMode = radio.value;
    syncReceiptDeliveryLine();
    animateMoney(rcTotalEl, calcTotal(state, idx, { deliveryFee: deliveryFee(), includeDelivery: true }));
  });
});

copyReceiptBtn.addEventListener('click', () => {
  const lines = buildReceiptLines();
  const total = calcTotal(state, idx, { deliveryFee: deliveryFee(), includeDelivery: true });
  const text = [
    'POKE PAL — BUFÉ CRIOLLO',
    '------------------------------',
    ...lines.map((l) => `${l.label.padEnd(24, ' ')} ${l.price}`),
    '------------------------------',
    `TOTAL                    ${formatSoles(total)}`,
  ].join('\n');
  navigator.clipboard?.writeText(text).catch(() => {});
  showToast('¡Ticket copiado!');
});

backBuildBtn.addEventListener('click', () => {
  closeReceipt();
  renderUI();
  showToast('¡Sigue sirviéndote!');
});

function populateLocationSelect() {
  const isDelivery = state.deliveryMode === 'delivery';
  coLocLabel.textContent = isDelivery ? 'Enviar a' : 'Recoger en';
  coLocSelect.innerHTML = '';
  (menu.locations?.[state.deliveryMode] || []).forEach((loc) => {
    const opt = document.createElement('option');
    opt.value = loc;
    opt.textContent = loc;
    coLocSelect.appendChild(opt);
  });
}

function updateCheckoutTotal() {
  coTotalEl.textContent = formatSoles(calcTotal(state, idx, { deliveryFee: deliveryFee(), includeDelivery: true, tipPct: state.tipPct }));
}

$$('.tip-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.tipPct = Number(btn.dataset.tip) || 0;
    $$('.tip-btn').forEach((b) => b.classList.toggle('active', b === btn));
    updateCheckoutTotal();
  });
});

function openCheckout() {
  closeNavPopover();
  state.checkoutOpen = true;
  state.confirmed = false;
  state.tipPct = 0;
  $$('.tip-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.tip) === 0));
  checkoutCard.classList.remove('confirmed');
  coErr.textContent = '';
  populateLocationSelect();
  updateCheckoutTotal();
  checkoutOverlay.classList.add('show');
  syncBodyState();
  setTimeout(() => coNameInput.focus(), 120);
}

function closeCheckout() {
  state.checkoutOpen = false;
  checkoutOverlay.classList.remove('show');
  syncBodyState();
}

checkoutBtn.addEventListener('click', openCheckout);
closeCheckoutBtn.addEventListener('click', () => (state.confirmed ? resetEverything() : closeCheckout()));
checkoutOverlay.addEventListener('click', (e) => {
  if (e.target === checkoutOverlay && !state.confirmed) closeCheckout();
});
[coNameInput, coPhoneInput].forEach((el) => el.addEventListener('input', () => (coErr.textContent = '')));

coForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (placeOrderBtn.disabled) return;
  const name = coNameInput.value.trim();
  const phone = coPhoneInput.value.trim();
  if (!name) {
    coErr.textContent = 'Escribe tu nombre.';
    return coNameInput.focus();
  }
  if (!phone) {
    coErr.textContent = 'Escribe tu número de celular.';
    return coPhoneInput.focus();
  }
  coErr.textContent = '';

  // El backend valida el pedido y recalcula el total con los precios de MySQL.
  let order;
  placeOrderBtn.disabled = true;
  try {
    const res = await fetch(`${API}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'bufe',
        name,
        phone,
        deliveryMode: state.deliveryMode,
        location: coLocSelect.value,
        tipPct: state.tipPct,
        plateId: state.plateId,
        portions: state.portions.map((p) => ({ itemId: p.itemId, zone: p.zone })),
        cremas: state.cremas.map((c) => c.id),
        extras: state.extras,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      coErr.textContent = data.error || 'No se pudo hacer el pedido. Intenta de nuevo.';
      return;
    }
    order = data;
  } catch {
    coErr.textContent = 'Error de conexión. Intenta de nuevo.';
    return;
  } finally {
    placeOrderBtn.disabled = false;
  }

  state.confirmed = true;
  orderNumEl.textContent = `Pedido #${order.orderNumber}`;
  checkoutCard.classList.add('confirmed');
  const modeText = order.deliveryMode === 'delivery' ? 'Lo enviamos a' : 'Listo para recoger en';
  const tipNote = order.tipPct > 0 ? ` (incluye ${order.tipPct}% de propina)` : '';
  orderDetailEl.innerHTML = `¡Gracias, ${esc(name)}!<br />${modeText} ${esc(order.location)} &middot; <strong>${formatSoles(order.total)}</strong>${tipNote}`;
  syncBodyState();
});

function resetEverything() {
  closeReceipt();
  closeNavPopover();
  if (held) clearHeldVisual();
  history = [];
  state = freshState(true);
  const pickup = document.querySelector('input[name="fulfillment"][value="pickup"]');
  if (pickup) pickup.checked = true;
  coNameInput.value = '';
  coPhoneInput.value = '';
  coErr.textContent = '';
  checkoutCard.classList.remove('confirmed');
  checkoutOverlay.classList.remove('show');
  renderUI();
  showToast('Elige tu plato y sírvete otra vez.');
}
anotherBtn.addEventListener('click', resetEverything);

// ------------------------------------------------------------
// Arranque: el menú viene de MySQL a través de /api/menu
// ------------------------------------------------------------
async function boot() {
  try {
    const res = await fetch(`${API}/menu`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    menu = await res.json();
    // Formas reales de las divisiones de cada plato (máscaras PNG + posición)
    zoneMasks = await fetch(ZONE_MASK_DIR + 'zonas.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  } catch (err) {
    console.error('No se pudo cargar el menú:', err);
    introP.textContent = 'No pudimos cargar la carta del bufé. Revisa que el backend esté encendido y recarga la página.';
    openCta.disabled = true;
    return;
  }
  idx = indexMenu(menu);
  deliveryLabel.textContent = `Delivery +${shortSoles(menu.deliveryFee)}`;

  renderTabs(panTabsEl, PAN_TABS, panTab, (t) => setPanTab(t));
  renderTabs(shelfTabsEl, SHELF_TABS, shelfTab, (t) => setShelfTab(t));
  renderPans();
  renderShelf();
  renderBottles();
  renderPlateOptions();
  renderUI();

  if (new URLSearchParams(window.location.search).get('autostart') === '1') {
    openBuilder(true);
    document.body.classList.add('ready');
  }
}

syncBodyState();
boot();

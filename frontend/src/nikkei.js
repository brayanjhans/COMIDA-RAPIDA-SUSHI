// Nikkei: arma tu bowl de poke. Comparte cuenta, checkout y seguimiento con el Bufé criollo.
import { authHeaders, initCuenta, onUserChange } from './cuenta.js';
import { initCheckout } from './checkout.js';
import { initSeguimiento } from './seguimiento.js';
import { initTienda } from './tienda.js';
import { initOpiniones } from './opiniones.js';
import { initPwa } from './pwa.js';
import { enteredBefore, markEntered } from './navegacion.js';
import { BOTTLES, DRINKS, INGREDIENTS, SHEETS, SIDES, SIGNATURE_BOWLS } from './nikkeiCatalog.js';
import * as pedido from './pedido.js';
import * as carta from './carta.js';
import * as deco from './decoracion.js';

(() => {
  'use strict';

  // ============================================================
  // 1. EXACT ASSETS & SPRITE METADATA
  // ============================================================
  // Las imágenes se sirven a través del backend (/api/assets/<clave>),
  // así la URL privada del CDN no queda expuesta en el navegador.
  const API = '/api';

  const SHEET_W = 2048;
  const SHEET_H = 1360;

  const BOXES = {
    bowlEmpty: [168, 245, 930, 1140],
    bowlRice: [1110, 247, 1866, 1143],
    openBox: [259, 141, 1879, 1216],
    closedBox: [247, 136, 1901, 1261],
  };

  const LOCATIONS = {
    pickup: [
      'Poke Pal — Miraflores (listo en 15 min)',
      'Poke Pal — San Isidro (listo en 20 min)',
    ],
    delivery: [
      'Av. Larco 412, Dpto. 3B, Miraflores',
      'Calle Las Begonias 88, Of. 200, San Isidro',
    ],
  };

  const RICE_ELLIPSE = { cx: 0.5, cy: 0.375, rx: 0.43, ry: 0.31 };
  const MAX_PILES = 8;
  const DELIVERY_FEE = 6.0;

  // ============================================================
  // 2. PURE LOGIC HELPERS (exported on window.__POKE_LOGIC__ for tests)
  // ============================================================
  function computeSpriteLayout(box, containerW, containerH) {
    const [x0, y0, x1, y1] = box;
    const bw = x1 - x0;
    const bh = y1 - y0;
    const k = Math.min(containerW / bw, containerH / bh);
    const w = bw * k;
    const h = bh * k;
    const ml = (containerW - w) / 2;
    const mt = (containerH - h) / 2;
    return {
      k,
      w,
      h,
      ml,
      mt,
      bgW: SHEET_W * k,
      bgH: SHEET_H * k,
      bgX: -x0 * k,
      bgY: -y0 * k,
    };
  }

  function placeToppingInRice(normX, normY, existingPiles) {
    const { cx, cy, rx, ry } = RICE_ELLIPSE;
    let dx = (normX - cx) / rx;
    let dy = (normY - cy) / ry;

    const clampToRadius = (x, y, maxR) => {
      const r = Math.hypot(x, y);
      if (r > maxR && r > 0) {
        return [(x / r) * maxR, (y / r) * maxR];
      }
      return [x, y];
    };

    [dx, dy] = clampToRadius(dx, dy, 0.62);

    const existingNorm = existingPiles.map((p) => ({
      x: (p.nx - cx) / rx,
      y: (p.ny - cy) / ry,
    }));

    const minGap = 0.38;
    for (let iter = 0; iter < 28; iter++) {
      let moved = false;
      for (let i = 0; i < existingNorm.length; i++) {
        const e = existingNorm[i];
        let vx = dx - e.x;
        let vy = dy - e.y;
        let dist = Math.hypot(vx, vy);
        if (dist < minGap) {
          if (dist < 1e-4) {
            const angle = (existingNorm.length * 2.399963) + iter * 0.7;
            vx = Math.cos(angle);
            vy = Math.sin(angle);
            dist = 1;
          }
          const push = minGap - dist + 0.005;
          dx += (vx / dist) * push;
          dy += (vy / dist) * push;
          [dx, dy] = clampToRadius(dx, dy, 0.62);
          moved = true;
        }
      }
      if (!moved) break;
    }

    return {
      nx: cx + dx * rx,
      ny: cy + dy * ry,
    };
  }

  function calculateTotal(state, includeDelivery, tipPct = 0) {
    let subtotal = 0;
    if (state.hasRice) subtotal += 18.0;
    for (const pile of state.piles) {
      const ing = INGREDIENTS.find((item) => item.id === pile.id);
      if (ing) subtotal += ing.price;
    }
    if (state.sideId) {
      const side = SIDES.find((item) => item.id === state.sideId);
      if (side) subtotal += side.price;
    }
    if (state.drinks) {
      for (const [did, qty] of Object.entries(state.drinks)) {
        if (!qty) continue;
        const dr = DRINKS.find((d) => d.id === did);
        if (dr) subtotal += dr.price * qty;
      }
    }
    let total = subtotal;
    if (includeDelivery && state.deliveryMode === 'delivery') {
      total += DELIVERY_FEE;
    }
    if (tipPct > 0) {
      total += subtotal * (tipPct / 100);
    }
    return Math.round(total * 100) / 100;
  }

  function buildAutoSauceStroke(sauceId, phase = 0) {
    const bt = BOTTLES.find((b) => b.id === sauceId);
    if (!bt) return null;
    const points = [];
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = RICE_ELLIPSE.cx + (t - 0.5) * 1.15 * RICE_ELLIPSE.rx;
      const wave = Math.sin(t * Math.PI * 3.2 + phase) * 0.44 * RICE_ELLIPSE.ry;
      const y = RICE_ELLIPSE.cy + wave + (phase * 0.02);
      points.push({ x, y });
    }
    return { id: bt.id, color: bt.color, points };
  }

  function generateRandomBowl(rng = Math.random) {
    const pick = (arr) => arr[Math.floor(rng() * arr.length)];
    const proteins = INGREDIENTS.filter((i) => i.role === 'protein');
    const toppings = INGREDIENTS.filter((i) => i.role === 'topping');

    const chosen = [];
    const p1 = pick(proteins);
    chosen.push(p1.id);
    if (rng() > 0.55) {
      const p2 = proteins.find((p) => p.id !== p1.id);
      if (p2) chosen.push(p2.id);
    }

    const shuffledToppings = [...toppings].sort(() => rng() - 0.5);
    const topCount = 2 + Math.floor(rng() * 2); // 2-3 toppings
    for (let i = 0; i < topCount; i++) {
      chosen.push(shuffledToppings[i].id);
    }

    const placed = [];
    chosen.forEach((id, idx) => {
      const angle = (idx / chosen.length) * Math.PI * 2 + rng() * 0.5;
      const rad = 0.35 + rng() * 0.2;
      const tx = RICE_ELLIPSE.cx + Math.cos(angle) * RICE_ELLIPSE.rx * rad;
      const ty = RICE_ELLIPSE.cy + Math.sin(angle) * RICE_ELLIPSE.ry * rad;
      const pos = placeToppingInRice(tx, ty, placed);
      placed.push({ id, nx: pos.nx, ny: pos.ny });
    });

    const chosenBottle = pick(BOTTLES);
    const sauce = buildAutoSauceStroke(chosenBottle.id, rng() * Math.PI);
    const chosenSide = pick(SIDES);

    return {
      hasRice: true,
      piles: placed,
      sauces: sauce ? [sauce] : [],
      sideId: chosenSide.id,
    };
  }

  function computeStepStates(state) {
    const hasBase = state.hasRice;
    const hasProtein = state.piles.some((p) => {
      const ing = INGREDIENTS.find((i) => i.id === p.id);
      return ing && ing.role === 'protein';
    });
    const hasTopping = state.piles.some((p) => {
      const ing = INGREDIENTS.find((i) => i.id === p.id);
      return ing && ing.role === 'topping';
    });
    const hasSauce = state.sauces.length > 0;
    const done = [hasBase, hasProtein, hasTopping, hasSauce];
    let current = done.findIndex((d) => !d);
    if (current === -1) current = -1;
    return { done, current, canTopOff: hasBase && state.piles.length >= 1 };
  }

  function isInsideRiceEllipse(normX, normY, padding = 1.05) {
    const { cx, cy, rx, ry } = RICE_ELLIPSE;
    const dx = (normX - cx) / (rx * padding);
    const dy = (normY - cy) / (ry * padding);
    return dx * dx + dy * dy <= 1;
  }

  window.__POKE_LOGIC__ = {
    computeSpriteLayout,
    placeToppingInRice,
    calculateTotal,
    buildAutoSauceStroke,
    generateRandomBowl,
    computeStepStates,
    isInsideRiceEllipse,
  };

  // ============================================================
  // 3. DOM REFERENCES & STATE
  // ============================================================
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const counterEl = $('#counter');
  const closedBoxBtn = $('#closed-box-btn');
  const openCta = $('#open-cta');
  const pansLayer = $('#pans-layer');
  const bottlesLayer = $('#bottles-layer');
  const sidesLayer = $('#sides-layer');
  const openBoxSpr = $('#open-box-spr');
  const bowlEl = $('#bowl');
  const bowlEmptyWrap = $('#bowl-empty-wrap');
  const bowlRiceWrap = $('#bowl-rice-wrap');
  const pilesLayer = $('#piles-layer');
  const sauceCanvas = $('#sauce-canvas');
  const garnishLayer = $('#garnish-layer');
  const rightCompEl = $('#right-comp');
  const menuCardEl = $('#menu-card');
  const placedSideEl = $('#placed-side');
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
  const howBtn = $('#how-btn');
  const howPopover = $('#how-popover');
  const navPopover = $('#nav-popover');
  const drinksBadge = $('#drinks-badge');
  const heldEl = $('#held');
  const heldInner = $('#held-inner');
  const gloveEl = $('#glove');

  let pileUid = 1;
  let activeNavDrawer = null; // 'menu' | 'bowls' | 'sides' | 'drinks' | null
  let state = {
    opened: false,
    hasRice: false,
    piles: [], // { uid, id, nx, ny }
    sauces: [], // { id, color, points: [{x, y}] }
    sideId: null,
    drinks: {}, // { drinkId: qty }
    topped: false,
    receiptOpen: false,
    deliveryMode: 'pickup',
  };
  let history = [];
  let checkout = null;

  // Held drag / click-carry state
  let held = null;
  // { kind: 'ingredient'|'bottle'|'side', item, sourceEl, startX, startY, moved, clickCarry, drawingSauce, currentStroke }
  let pointer = { x: window.innerWidth / 2, y: window.innerHeight / 2 };

  // Total animation state
  const totalAnims = new WeakMap();
  let toastTimer = null;
  let receiptTimer = null;
  let receiptLineTimers = [];

  // Preload sheets & set background
  counterEl.style.backgroundImage = `url("${SHEETS.bg}")`;
  Object.values(SHEETS).forEach((url) => {
    const img = new Image();
    img.src = url;
  });

  // ============================================================
  // 4. SPRITE CREATION HELPER (EXACT BOX SIZING, NO CLIP-PATH)
  // ============================================================
  function createSpriteEl(sheetKey, box, w, h, unit = 'u') {
    const layout = computeSpriteLayout(box, w, h);
    const el = document.createElement('div');
    el.className = 'spr';
    const fmt = (val) => (unit === 'u' ? `calc(${val.toFixed(5)} * var(--u))` : `${val.toFixed(2)}px`);
    el.style.width = fmt(layout.w);
    el.style.height = fmt(layout.h);
    el.style.marginLeft = fmt(layout.ml);
    el.style.marginTop = fmt(layout.mt);
    el.style.backgroundImage = `url("${SHEETS[sheetKey]}")`;
    el.style.backgroundSize = `${fmt(layout.bgW)} ${fmt(layout.bgH)}`;
    el.style.backgroundPosition = `${fmt(layout.bgX)} ${fmt(layout.bgY)}`;
    return { el, layout };
  }

  // ============================================================
  // 5. BUILD SCENE GEOMETRY
  // ============================================================
  // Closed box (38u x 30u)
  closedBoxBtn.appendChild(createSpriteEl('bxc', BOXES.closedBox, 38, 30, 'u').el);

  // Open box (42u x 28u) + exact interior compartment geometry
  const openBoxBuilt = createSpriteEl('bxo', BOXES.openBox, 42, 28, 'u');
  openBoxSpr.appendChild(openBoxBuilt.el);

  const kBox = openBoxBuilt.layout.k;
  const bx0 = BOXES.openBox[0];
  const by0 = BOXES.openBox[1];
  const boxML = openBoxBuilt.layout.ml;
  const boxMT = openBoxBuilt.layout.mt;

  // Left compartment interior: [330, 223] - [1249, 968] in bxo sheet pixels
  const leftComp = {
    x: boxML + (330 - bx0) * kBox,
    y: boxMT + (223 - by0) * kBox,
    w: (1249 - 330) * kBox,
    h: (968 - 223) * kBox,
  };
  // Bowl: sized to 98% of left compartment height, centered in it
  const bowlAspect = (BOXES.bowlEmpty[2] - BOXES.bowlEmpty[0]) / (BOXES.bowlEmpty[3] - BOXES.bowlEmpty[1]);
  const BOWL_H_U = leftComp.h * 0.98;
  const BOWL_W_U = BOWL_H_U * bowlAspect;
  const bowlLeftU = leftComp.x + (leftComp.w - BOWL_W_U) / 2;
  const bowlTopU = leftComp.y + (leftComp.h - BOWL_H_U) / 2;

  bowlEl.style.left = `calc(${bowlLeftU.toFixed(4)} * var(--u))`;
  bowlEl.style.top = `calc(${bowlTopU.toFixed(4)} * var(--u))`;
  bowlEl.style.width = `calc(${BOWL_W_U.toFixed(4)} * var(--u))`;
  bowlEl.style.height = `calc(${BOWL_H_U.toFixed(4)} * var(--u))`;

  bowlEmptyWrap.appendChild(createSpriteEl('bw', BOXES.bowlEmpty, BOWL_W_U, BOWL_H_U, 'u').el);
  bowlRiceWrap.appendChild(createSpriteEl('bw', BOXES.bowlRice, BOWL_W_U, BOWL_H_U, 'u').el);

  // Right compartment interior: [1274, 337] - [1757, 866] in bxo sheet pixels
  const rightComp = {
    x: boxML + (1274 - bx0) * kBox,
    y: boxMT + (337 - by0) * kBox,
    w: (1757 - 1274) * kBox,
    h: (866 - 337) * kBox,
  };
  rightCompEl.style.left = `calc(${rightComp.x.toFixed(4)} * var(--u))`;
  rightCompEl.style.top = `calc(${rightComp.y.toFixed(4)} * var(--u))`;
  rightCompEl.style.width = `calc(${rightComp.w.toFixed(4)} * var(--u))`;
  rightCompEl.style.height = `calc(${rightComp.h.toFixed(4)} * var(--u))`;

  // Mount 8 steel hotel pans
  const panEls = new Map();
  INGREDIENTS.forEach((ing, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pan b-el';
    btn.dataset.id = ing.id;
    btn.dataset.testid = `pan-${ing.id}`;
    btn.setAttribute('aria-label', `${ing.name} ${ing.priceLabel}`);
    btn.style.left = `calc(${ing.x} * var(--u))`;
    btn.style.top = `calc(${ing.y} * var(--u))`;
    btn.style.setProperty('--d', `${idx * 50}ms`);

    const wrap = document.createElement('div');
    wrap.className = 'pan-spr-wrap';
    wrap.appendChild(createSpriteEl('tr', ing.tr, 9.2, 8.05, 'u').el);

    const tag = document.createElement('span');
    tag.className = 'pan-tag';
    tag.innerHTML = `<span class="pan-ico" aria-hidden="true">${ing.icon}</span><span>${ing.name}</span><span class="pan-price">${ing.priceLabel}</span>`;

    btn.appendChild(wrap);
    btn.appendChild(tag);
    pansLayer.appendChild(btn);
    panEls.set(ing.id, btn);

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !state.opened || state.receiptOpen) return;
      e.preventDefault();
      startPickup('ingredient', ing, btn, e);
    });
  });

  // Mount 3 squeeze bottles
  const bottleEls = new Map();
  BOTTLES.forEach((bt, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bottle b-el';
    btn.dataset.id = bt.id;
    btn.dataset.testid = `bottle-${bt.id}`;
    btn.setAttribute('aria-label', `${bt.name} gratis`);
    btn.style.left = `calc(${bt.x} * var(--u))`;
    btn.style.setProperty('--d', `${(idx + 8) * 50}ms`);

    const wrap = document.createElement('div');
    wrap.className = 'bottle-spr-wrap';
    wrap.appendChild(createSpriteEl('bt', bt.box, 5.6, 14.1, 'u').el);

    const tag = document.createElement('span');
    tag.className = 'bottle-tag';
    tag.textContent = `${bt.name} gratis`;

    btn.appendChild(wrap);
    btn.appendChild(tag);
    bottlesLayer.appendChild(btn);
    bottleEls.set(bt.id, btn);

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !state.opened || state.receiptOpen) return;
      e.preventDefault();
      if (!state.hasRice) {
        showToast('¡Empieza con el arroz de sushi!');
        return;
      }
      startPickup('bottle', bt, btn, e);
    });
  });

  // Mount 3 sides
  const sideEls = new Map();
  SIDES.forEach((sd, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'side-item b-el';
    btn.dataset.id = sd.id;
    btn.dataset.testid = `side-${sd.id}`;
    btn.setAttribute('aria-label', `${sd.name} S/ ${sd.price.toFixed(2)}`);
    btn.style.top = `calc(${sd.y} * var(--u))`;
    btn.style.setProperty('--d', `${(idx + 11) * 50}ms`);

    const wrap = document.createElement('div');
    wrap.className = 'side-spr-wrap';
    wrap.appendChild(createSpriteEl('sd', sd.box, 11, 10.6, 'u').el);

    const tag = document.createElement('span');
    tag.className = 'side-tag';
    tag.textContent = `${sd.name} S/ ${sd.price.toFixed(2)}`;

    btn.appendChild(wrap);
    btn.appendChild(tag);
    sidesLayer.appendChild(btn);
    sideEls.set(sd.id, btn);

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !state.opened || state.receiptOpen) return;
      e.preventDefault();
      startPickup('side', sd, btn, e);
    });
  });

  // ============================================================
  // 6. TOAST & COUNTING TOTAL HELPERS
  // ============================================================
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, 1600);
  }

  function animateMoney(el, targetVal) {
    const prev = totalAnims.get(el) || { current: 0, raf: 0 };
    if (prev.raf) cancelAnimationFrame(prev.raf);
    const from = prev.current;
    const duration = 450;
    const start = performance.now();

    if (Math.abs(targetVal - from) < 0.001) {
      el.textContent = 'S/ ' + targetVal.toFixed(2);
      totalAnims.set(el, { current: targetVal, raf: 0 });
      return;
    }

    const tick = (now) => {
      const t = Math.max(0, Math.min(1, (now - start) / duration));
      const eased = 1 - Math.pow(1 - t, 3);
      const val = from + (targetVal - from) * eased;
      el.textContent = 'S/ ' + val.toFixed(2);
      if (t < 1) {
        const raf = requestAnimationFrame(tick);
        totalAnims.set(el, { current: val, raf });
      } else {
        el.textContent = 'S/ ' + targetVal.toFixed(2);
        totalAnims.set(el, { current: targetVal, raf: 0 });
      }
    };
    const raf = requestAnimationFrame(tick);
    totalAnims.set(el, { current: from, raf });
  }

  // ============================================================
  // 7. STATE HISTORY & RENDER SYNC
  // ============================================================
  function cloneStateSnapshot() {
    return {
      hasRice: state.hasRice,
      piles: state.piles.map((p) => ({ ...p })),
      sauces: state.sauces.map((s) => ({
        id: s.id,
        color: s.color,
        points: s.points.map((pt) => ({ ...pt })),
      })),
      sideId: state.sideId,
      drinks: { ...state.drinks },
      topped: state.topped,
      receiptOpen: state.receiptOpen,
      deliveryMode: state.deliveryMode,
    };
  }

  function pushHistory() {
    history.push(cloneStateSnapshot());
    if (history.length > 50) history.shift();
    undoBtn.disabled = history.length === 0;
  }

  function syncBodyState() {
    if (!state.opened) document.body.dataset.state = 'intro';
    else if (checkout?.isConfirmed()) document.body.dataset.state = 'confirmed';
    else if (checkout?.isOpen()) document.body.dataset.state = 'checkout';
    else if (state.receiptOpen) document.body.dataset.state = 'receipt';
    else document.body.dataset.state = 'building';
  }

  function removePlacedSide() {
    if (!state.sideId || state.receiptOpen) return;
    const side = SIDES.find((s) => s.id === state.sideId);
    const btn = placedSideEl.querySelector('.placed-side-btn');
    const rect = btn ? btn.getBoundingClientRect() : placedSideEl.getBoundingClientRect();
    const shelfEl = sideEls.get(state.sideId);
    pushHistory();
    state.sideId = null;
    renderUI();
    if (side && shelfEl) {
      flyBack('sd', side.box, rect, shelfEl, 0, 0);
      showToast(`${side.name} retirado.`);
    }
  }

  function renderUI(animateNewPileUid = null, animateSideBounce = false) {
    // Bowl rice crossfade
    bowlEl.classList.toggle('has-rice', state.hasRice);

    // Pan tags
    const usedIds = new Set(state.piles.map((p) => p.id));
    if (state.hasRice) usedIds.add('rice');
    panEls.forEach((btn, id) => {
      btn.classList.toggle('used', usedIds.has(id));
    });

    // Bottle tags
    const usedSauces = new Set(state.sauces.map((s) => s.id));
    bottleEls.forEach((btn, id) => {
      btn.classList.toggle('used', usedSauces.has(id));
    });

    // Sides shelf & right compartment
    sideEls.forEach((btn, id) => {
      btn.classList.toggle('selected', state.sideId === id);
    });
    menuCardEl.classList.toggle('gone', Boolean(state.sideId));

    if (state.sideId) {
      const currentRenderedSide = placedSideEl.dataset.sideId;
      if (currentRenderedSide !== state.sideId || animateSideBounce) {
        const side = SIDES.find((s) => s.id === state.sideId);
        placedSideEl.innerHTML = '';
        placedSideEl.dataset.sideId = state.sideId;
        if (side) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'placed-side-btn';
          btn.setAttribute('aria-label', `Quitar ${side.name}`);
          const spr = createSpriteEl('sd', side.box, rightComp.w * 0.92, rightComp.h * 0.92, 'u').el;
          spr.style.marginLeft = '0';
          spr.style.marginTop = '0';
          btn.appendChild(spr);
          btn.addEventListener('click', (e) => {
            if (held || state.receiptOpen) return;
            e.stopPropagation();
            removePlacedSide();
          });
          placedSideEl.appendChild(btn);
          if (animateSideBounce) {
            placedSideEl.classList.remove('bouncing');
            void placedSideEl.offsetWidth;
            placedSideEl.classList.add('bouncing');
          }
        }
      }
    } else {
      placedSideEl.innerHTML = '';
      delete placedSideEl.dataset.sideId;
    }

    // Piles inside bowl (42% of bowl width, z-sorted by y)
    pilesLayer.innerHTML = '';
    const sortedPiles = [...state.piles].sort((a, b) => a.ny - b.ny);
    sortedPiles.forEach((pile) => {
      const ing = INGREDIENTS.find((i) => i.id === pile.id);
      if (!ing) return;
      const pileW = BOWL_W_U * 0.42;
      const aspect = (ing.pl[3] - ing.pl[1]) / (ing.pl[2] - ing.pl[0]);
      const pileH = pileW * aspect;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pile-btn';
      if (animateNewPileUid === pile.uid || animateNewPileUid === 'ALL') btn.classList.add('dropping');
      btn.dataset.uid = String(pile.uid);
      btn.dataset.id = pile.id;
      btn.setAttribute('aria-label', `Quitar ${ing.name}`);
      btn.style.left = `${(pile.nx * 100).toFixed(2)}%`;
      btn.style.top = `${(pile.ny * 100).toFixed(2)}%`;
      btn.style.width = `calc(${pileW.toFixed(4)} * var(--u))`;
      btn.style.height = `calc(${pileH.toFixed(4)} * var(--u))`;
      btn.style.zIndex = String(Math.round(pile.ny * 1000));

      const spr = createSpriteEl('pl', ing.pl, pileW, pileH, 'u').el;
      spr.style.marginLeft = '0';
      spr.style.marginTop = '0';
      btn.appendChild(spr);

      btn.addEventListener('click', (e) => {
        if (held || state.receiptOpen) return;
        e.stopPropagation();
        removePile(pile, btn);
      });

      pilesLayer.appendChild(btn);
    });

    // Redraw sauces
    redrawSauces();

    // Garnish visibility
    if (!state.topped) {
      garnishLayer.innerHTML = '';
    }

    // Drinks nav badge
    const drinkCount = Object.values(state.drinks).reduce((sum, q) => sum + (q || 0), 0);
    drinksBadge.textContent = String(drinkCount);
    drinksBadge.classList.toggle('show', drinkCount > 0);

    // Step bar indicators
    const stepInfo = computeStepStates(state);
    $$('#steps-list .step').forEach((el, idx) => {
      const isDone = stepInfo.done[idx];
      const isCurrent = stepInfo.current === idx;
      el.classList.toggle('done', isDone);
      el.classList.toggle('current', isCurrent);
      el.querySelector('.step-badge').textContent = isDone ? '✓' : String(idx + 1);
    });

    // Total & buttons
    const baseTotal = calculateTotal(state, false, 0);
    animateMoney(totalDisplay, baseTotal);
    // Con otros platos en tu pedido también se puede ir a pagar aunque el bowl esté vacío
    topBtn.disabled = !(stepInfo.canTopOff || (!state.hasRice && !state.piles.length && pedido.itemCount() > 0)) || state.receiptOpen;
    surpriseBtn.disabled = state.receiptOpen;
    undoBtn.disabled = history.length === 0;
    const hasAnything = state.hasRice || state.piles.length > 0 || state.sauces.length > 0 || Boolean(state.sideId) || drinkCount > 0;
    clearBtn.disabled = !hasAnything || state.receiptOpen;

    deco.render();
    // Refresh open nav drawer content so counts/states stay live
    carta.refresh();

    // Receipt state
    receiptEl.classList.toggle('show', state.receiptOpen);
    syncBodyState();
    pedido.sync();
  }

  // ============================================================
  // 8. SAUCE CANVAS RENDERING
  // ============================================================
  function resizeSauceCanvas() {
    const rect = bowlEl.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(300, Math.round(rect.width * dpr));
    const h = Math.max(350, Math.round(rect.height * dpr));
    if (sauceCanvas.width !== w || sauceCanvas.height !== h) {
      sauceCanvas.width = w;
      sauceCanvas.height = h;
    }
    redrawSauces();
  }

  function drawStrokePath(ctx, pts, w, h, ox, oy) {
    if (pts.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(pts[0].x * w + ox, pts[0].y * h + oy);
    for (let i = 1; i < pts.length - 1; i++) {
      const xc = ((pts[i].x + pts[i + 1].x) * 0.5) * w + ox;
      const yc = ((pts[i].y + pts[i + 1].y) * 0.5) * h + oy;
      ctx.quadraticCurveTo(pts[i].x * w + ox, pts[i].y * h + oy, xc, yc);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x * w + ox, last.y * h + oy);
    ctx.stroke();
  }

  function redrawSauces() {
    const ctx = sauceCanvas.getContext('2d');
    const w = sauceCanvas.width;
    const h = sauceCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const allStrokes = [...state.sauces];
    if (held && held.currentStroke && held.currentStroke.points.length >= 2) {
      allStrokes.push(held.currentStroke);
    }
    if (allStrokes.length === 0) return;

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(
      w * RICE_ELLIPSE.cx,
      h * RICE_ELLIPSE.cy,
      w * RICE_ELLIPSE.rx,
      h * RICE_ELLIPSE.ry,
      0,
      0,
      Math.PI * 2
    );
    ctx.clip();

    const lw = w * 0.042;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const stroke of allStrokes) {
      const pts = stroke.points;
      if (pts.length < 2) continue;

      // 1. Dark under-stroke
      ctx.strokeStyle = 'rgba(24, 10, 4, 0.34)';
      ctx.lineWidth = lw * 1.18;
      drawStrokePath(ctx, pts, w, h, lw * 0.14, lw * 0.18);

      // 2. Main colour stroke (4.2% canvas width)
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = lw;
      drawStrokePath(ctx, pts, w, h, 0, 0);

      // 3. Light highlight stroke offset up-left
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
      ctx.lineWidth = lw * 0.25;
      drawStrokePath(ctx, pts, w, h, -lw * 0.18, -lw * 0.2);
    }

    ctx.restore();
  }

  // ============================================================
  // 9. FLY-BACK ANIMATION HELPER
  // ============================================================
  function flyBack(sheetKey, box, fromRect, toEl, fromRot = 0, toRot = 0, onDone = null) {
    const toRect = toEl.getBoundingClientRect();
    const clone = document.createElement('div');
    clone.className = 'fly-clone';
    const w = fromRect.width;
    const h = fromRect.height;
    clone.style.left = `${fromRect.left}px`;
    clone.style.top = `${fromRect.top}px`;
    clone.style.width = `${w}px`;
    clone.style.height = `${h}px`;

    const spr = createSpriteEl(sheetKey, box, w, h, 'px').el;
    spr.style.marginLeft = '0';
    spr.style.marginTop = '0';
    clone.appendChild(spr);
    document.body.appendChild(clone);

    const dx = (toRect.left + toRect.width / 2) - (fromRect.left + w / 2);
    const dy = (toRect.top + toRect.height / 2) - (fromRect.top + h / 2);
    const scaleX = (toRect.width * 0.72) / Math.max(1, w);
    const scaleY = (toRect.height * 0.72) / Math.max(1, h);
    const endScale = Math.min(scaleX, scaleY, 1.15);

    const anim = clone.animate(
      [
        { transform: `translate(0px, 0px) rotate(${fromRot}deg) scale(1)`, opacity: 1 },
        {
          transform: `translate(${dx}px, ${dy}px) rotate(${toRot}deg) scale(${endScale})`,
          opacity: 0.9,
        },
      ],
      {
        duration: 420,
        easing: 'cubic-bezier(0.34, 1.45, 0.64, 1)',
        fill: 'forwards',
      }
    );

    anim.onfinish = () => {
      clone.remove();
      if (onDone) onDone();
    };
  }

  // ============================================================
  // 10. PICKUP, DRAG, DROP & SAUCE DRIZZLE
  // ============================================================
  function getUnitPx() {
    return Math.min(window.innerWidth, window.innerHeight * 1.7778) / 100;
  }

  function renderHeldVisual() {
    heldInner.innerHTML = '';
    if (!held) {
      heldEl.classList.remove('active');
      return;
    }
    const uPx = getUnitPx();
    const bowlRect = bowlEl.getBoundingClientRect();
    let sprObj;

    if (held.kind === 'ingredient') {
      const w = bowlRect.width * 0.38;
      const aspect = (held.item.pl[3] - held.item.pl[1]) / (held.item.pl[2] - held.item.pl[0]);
      const h = w * aspect;
      sprObj = createSpriteEl('pl', held.item.pl, w, h, 'px');
      sprObj.el.style.marginLeft = '0';
      sprObj.el.style.marginTop = '0';
      heldInner.style.width = `${w}px`;
      heldInner.style.height = `${h}px`;
      heldInner.style.transform = 'translate(-50%, -45%) rotate(-8deg)';
    } else if (held.kind === 'side') {
      const w = 11 * uPx * 0.8;
      const h = 10.6 * uPx * 0.8;
      sprObj = createSpriteEl('sd', held.item.box, w, h, 'px');
      heldInner.style.width = `${w}px`;
      heldInner.style.height = `${h}px`;
      heldInner.style.transform = 'translate(-50%, -48%)';
    } else if (held.kind === 'bottle') {
      const w = 5.6 * uPx;
      const h = 14.1 * uPx;
      sprObj = createSpriteEl('bt', held.item.box, w, h, 'px');
      heldInner.style.width = `${w}px`;
      heldInner.style.height = `${h}px`;
      heldInner.style.transformOrigin = '50% 42%';
      const angle = held.drawingSauce ? -158 : -130;
      heldInner.style.transform = `translate(-40%, -40%) rotate(${angle}deg)`;
    }

    if (sprObj) heldInner.appendChild(sprObj.el);
    heldEl.classList.add('active');
    positionHeld(pointer.x, pointer.y);
  }

  function positionHeld(x, y) {
    if (!held) return;
    heldEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }

  function getBottleNozzleClient(x, y) {
    const uPx = getUnitPx();
    return { x: x - 0.65 * uPx, y: y + 0.9 * uPx };
  }

  function startPickup(kind, item, sourceEl, e) {
    if (held) cancelHeld();

    held = {
      kind,
      item,
      sourceEl,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      clickCarry: false,
      drawingSauce: false,
      currentStroke: null,
    };

    if (kind === 'bottle') {
      sourceEl.classList.add('picked');
    }

    pointer.x = e.clientX;
    pointer.y = e.clientY;
    renderHeldVisual();
    updateGlove(e.clientX, e.clientY);
  }

  function getBowlNormalized(clientX, clientY) {
    const r = bowlEl.getBoundingClientRect();
    return {
      x: (clientX - r.left) / Math.max(1, r.width),
      y: (clientY - r.top) / Math.max(1, r.height),
      inRect:
        clientX >= r.left &&
        clientX <= r.right &&
        clientY >= r.top &&
        clientY <= r.bottom,
    };
  }

  function isOverRightComp(clientX, clientY) {
    const r = rightCompEl.getBoundingClientRect();
    return clientX >= r.left - 14 && clientX <= r.right + 14 && clientY >= r.top - 14 && clientY <= r.bottom + 14;
  }

  function updateHoverGlows(clientX, clientY) {
    if (!held) {
      bowlEl.classList.remove('glow');
      rightCompEl.classList.remove('glow');
      return;
    }
    const bNorm = getBowlNormalized(clientX, clientY);
    const overBowl = bNorm.inRect && isInsideRiceEllipse(bNorm.x, bNorm.y, 1.25);
    bowlEl.classList.toggle('glow', (held.kind === 'ingredient' || held.kind === 'bottle') && overBowl);
    rightCompEl.classList.toggle('glow', held.kind === 'side' && isOverRightComp(clientX, clientY));
  }

  function clearHeldVisual() {
    held = null;
    heldEl.classList.remove('active');
    heldInner.innerHTML = '';
    bowlEl.classList.remove('glow');
    rightCompEl.classList.remove('glow');
    updateGlove(pointer.x, pointer.y);
  }

  function cancelHeld() {
    if (!held) return;
    const prev = held;
    const rect = heldInner.getBoundingClientRect();
    clearHeldVisual();

    if (prev.kind === 'bottle') {
      const fromAngle = prev.drawingSauce ? -158 : -130;
      flyBack('bt', prev.item.box, rect, prev.sourceEl, fromAngle, 0, () => {
        prev.sourceEl.classList.remove('picked');
      });
    } else if (prev.kind === 'ingredient') {
      flyBack('pl', prev.item.pl, rect, prev.sourceEl, -8, 0);
    } else if (prev.kind === 'side') {
      flyBack('sd', prev.item.box, rect, prev.sourceEl, 0, 0);
    }
    redrawSauces();
  }

  function commitSauceStroke(prev) {
    const stroke = prev.currentStroke;
    const rect = heldInner.getBoundingClientRect();
    const fromAngle = prev.drawingSauce ? -158 : -130;
    clearHeldVisual();

    if (stroke && stroke.points.length >= 4) {
      pushHistory();
      state.sauces.push(stroke);
      showToast(`${prev.item.name} encima.`);
      renderUI();
    } else {
      redrawSauces();
    }

    flyBack('bt', prev.item.box, rect, prev.sourceEl, fromAngle, 0, () => {
      prev.sourceEl.classList.remove('picked');
    });
  }

  function attemptDrop(clientX, clientY) {
    if (!held) return;
    const prev = held;

    if (prev.kind === 'ingredient') {
      const bNorm = getBowlNormalized(clientX, clientY);
      const overBowl = bNorm.inRect && isInsideRiceEllipse(bNorm.x, bNorm.y, 1.3);

      if (!overBowl) {
        cancelHeld();
        return;
      }

      if (prev.item.id === 'rice') {
        clearHeldVisual();
        if (!state.hasRice) {
          pushHistory();
          state.hasRice = true;
          bowlEl.classList.remove('squash');
          void bowlEl.offsetWidth;
          bowlEl.classList.add('squash');
          showToast('Arroz de sushi servido.');
          renderUI();
        } else {
          bowlEl.classList.remove('squash');
          void bowlEl.offsetWidth;
          bowlEl.classList.add('squash');
          showToast('¡El arroz ya está en el bowl!');
        }
        return;
      }

      // Non-rice topping: rice must go first
      if (!state.hasRice) {
        const rect = heldInner.getBoundingClientRect();
        clearHeldVisual();
        flyBack('pl', prev.item.pl, rect, prev.sourceEl, -8, 0);
        showToast('¡Empieza con el arroz de sushi!');
        return;
      }

      if (state.piles.length >= MAX_PILES) {
        const rect = heldInner.getBoundingClientRect();
        clearHeldVisual();
        flyBack('pl', prev.item.pl, rect, prev.sourceEl, -8, 0);
        showToast('¡Bowl lleno! Haz clic en un topping para quitarlo.');
        return;
      }

      const placed = placeToppingInRice(bNorm.x, bNorm.y, state.piles);
      pushHistory();
      const newUid = pileUid++;
      state.piles.push({
        uid: newUid,
        id: prev.item.id,
        nx: placed.nx,
        ny: placed.ny,
      });
      clearHeldVisual();
      showToast(`${prev.item.name} agregado.`);
      renderUI(newUid);
      return;
    }

    if (prev.kind === 'side') {
      if (isOverRightComp(clientX, clientY)) {
        pushHistory();
        state.sideId = prev.item.id;
        clearHeldVisual();
        showToast(`${prev.item.name} al costado.`);
        renderUI(null, true);
      } else {
        const rect = heldInner.getBoundingClientRect();
        clearHeldVisual();
        flyBack('sd', prev.item.box, rect, prev.sourceEl, 0, 0);
        showToast('¡Suéltalo en el compartimento del costado!');
      }
      return;
    }

    if (prev.kind === 'bottle') {
      commitSauceStroke(prev);
    }
  }

  function removePile(pile, pileBtn) {
    const ing = INGREDIENTS.find((i) => i.id === pile.id);
    const rect = pileBtn.getBoundingClientRect();
    const panEl = panEls.get(pile.id);

    pushHistory();
    state.piles = state.piles.filter((p) => p.uid !== pile.uid);
    renderUI();
    if (ing && panEl) {
      flyBack('pl', ing.pl, rect, panEl, 0, 0);
      showToast(`${ing.name} retirado.`);
    }
  }

  // Global pointer handlers for glove + drag/click-carry + sauce drawing
  window.addEventListener('pointermove', (e) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    updateGlove(e.clientX, e.clientY);

    if (!held) return;
    positionHeld(e.clientX, e.clientY);

    const dist = Math.hypot(e.clientX - held.startX, e.clientY - held.startY);
    if (dist > 8) held.moved = true;

    updateHoverGlows(e.clientX, e.clientY);

    // Bottle drizzle while pressing & dragging over bowl
    if (held.kind === 'bottle' && (e.buttons & 1)) {
      const nozzle = getBottleNozzleClient(e.clientX, e.clientY);
      const bNorm = getBowlNormalized(nozzle.x, nozzle.y);
      const entryPadding = held.drawingSauce ? 1.04 : 0.88;
      const overRice = bNorm.inRect && isInsideRiceEllipse(bNorm.x, bNorm.y, entryPadding);
      if (overRice) {
        if (!held.drawingSauce) {
          held.drawingSauce = true;
          held.currentStroke = {
            id: held.item.id,
            color: held.item.color,
            points: [],
          };
          heldInner.style.transform = 'translate(-40%, -40%) rotate(-158deg)';
        }
        const pts = held.currentStroke.points;
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(bNorm.x - last.x, bNorm.y - last.y) > 0.014) {
          pts.push({ x: bNorm.x, y: bNorm.y });
          redrawSauces();
        }
      }
    }
  });

  window.addEventListener('pointerdown', (e) => {
    if (!held || e.button !== 0) return;
    // Click-carry mode second interaction
    if (held.clickCarry) {
      if (held.kind === 'bottle') {
        const nozzle = getBottleNozzleClient(e.clientX, e.clientY);
        const bNorm = getBowlNormalized(nozzle.x, nozzle.y);
        if (bNorm.inRect && isInsideRiceEllipse(bNorm.x, bNorm.y, 1.15)) {
          e.preventDefault();
          held.drawingSauce = true;
          held.currentStroke = {
            id: held.item.id,
            color: held.item.color,
            points: [{ x: bNorm.x, y: bNorm.y }],
          };
          heldInner.style.transform = 'translate(-40%, -40%) rotate(-158deg)';
          redrawSauces();
          return;
        }
        // Clicked outside bowl while holding bottle -> fly home
        cancelHeld();
        return;
      }
      // For ingredient or side in click-carry mode, drop immediately on click
      e.preventDefault();
      attemptDrop(e.clientX, e.clientY);
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (!held) return;
    if (held.clickCarry) {
      if (held.kind === 'bottle' && held.drawingSauce) {
        commitSauceStroke(held);
      }
      return;
    }
    // First release right after picking up from pan/bottle/side
    if (!held.moved && !held.drawingSauce) {
      // Click-to-pick-up mode! Keep holding until next click/drag
      held.clickCarry = true;
      return;
    }
    attemptDrop(e.clientX, e.clientY);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (held) {
        cancelHeld();
      } else if (activeNavDrawer) {
        closeNavPopover();
      } else if (howPopover.classList.contains('open')) {
        toggleHowPopover(false);
      } else if (checkout?.isOpen() && !checkout.isConfirmed()) {
        closeCheckout();
      }
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      performUndo();
    }
  });

  // ============================================================
  // 11. GLOVE CURSOR CONTROLLER
  // ============================================================
  const POINT_SELECTOR = 'button, a, input, select, label, .pan, .bottle, .side-item, .pile-btn, #closed-box-btn';

  function updateGlove(x, y) {
    gloveEl.classList.add('visible');
    let pose = 'open';
    if (held) {
      pose = 'grab';
    } else {
      const el = document.elementFromPoint(x, y);
      if (el && el.closest(POINT_SELECTOR)) {
        pose = 'point';
      }
    }
    gloveEl.dataset.pose = pose;
    // Hotspot alignment so index tip (point) or palm center (open/grab) matches pointer
    const ox = pose === 'point' ? -17 : -26;
    const oy = pose === 'point' ? -7 : -26;
    gloveEl.style.transform = `translate3d(${x + ox}px, ${y + oy}px, 0)`;
  }

  document.addEventListener('pointerleave', () => {
    gloveEl.classList.remove('visible');
  });

  // ============================================================
  // 12. INTRO OPEN, UNDO, GARNISH, RECEIPT & CHECKOUT
  // ============================================================
  function openBuilder(silent = false) {
    if (state.opened) return;
    state.opened = true;
    markEntered();
    document.body.classList.add('open');
    syncBodyState();
    resizeSauceCanvas();
    if (!silent) {
      showToast('Toma arroz de sushi para empezar.');
    }
    setTimeout(() => {
      document.body.classList.add('ready');
    }, 1250);
  }

  closedBoxBtn.addEventListener('click', () => openBuilder(false));
  openCta.addEventListener('click', () => openBuilder(false));

  // ============================================================
  // 12A. QUICK-ADD, SIGNATURE BOWLS, SURPRISE, CLEAR & SPOTLIGHTS
  // ============================================================
  function ensureBuilderReady() {
    if (!state.opened) {
      openBuilder(true);
      document.body.classList.add('ready');
    }
    if (state.receiptOpen) {
      clearTimeout(receiptTimer);
      receiptLineTimers.forEach(clearTimeout);
      receiptLineTimers = [];
      state.topped = false;
      state.receiptOpen = false;
      garnishLayer.innerHTML = '';
    }
  }

  function spotlightElements(els) {
    els.forEach((el) => {
      if (!el) return;
      el.classList.remove('spotlight');
      void el.offsetWidth;
      el.classList.add('spotlight');
    });
  }

  function quickAddIngredient(ingId) {
    ensureBuilderReady();
    const ing = INGREDIENTS.find((i) => i.id === ingId);
    if (!ing) return;

    if (ing.id === 'rice') {
      if (!state.hasRice) {
        pushHistory();
        state.hasRice = true;
        bowlEl.classList.remove('squash');
        void bowlEl.offsetWidth;
        bowlEl.classList.add('squash');
        showToast('Arroz de sushi servido.');
        renderUI();
      } else {
        showToast('¡El arroz ya está en el bowl!');
      }
      return;
    }

    if (!state.hasRice) {
      pushHistory();
      state.hasRice = true;
      bowlEl.classList.remove('squash');
      void bowlEl.offsetWidth;
      bowlEl.classList.add('squash');
    } else {
      pushHistory();
    }

    if (state.piles.length >= MAX_PILES) {
      bowlFull(ing);
      return;
    }

    const angle = state.piles.length * 2.399963;
    const rad = Math.min(0.55, 0.25 + state.piles.length * 0.06);
    const tx = RICE_ELLIPSE.cx + Math.cos(angle) * RICE_ELLIPSE.rx * rad;
    const ty = RICE_ELLIPSE.cy + Math.sin(angle) * RICE_ELLIPSE.ry * rad;
    const pos = placeToppingInRice(tx, ty, state.piles);
    const newUid = pileUid++;
    state.piles.push({ uid: newUid, id: ing.id, nx: pos.nx, ny: pos.ny });
    showToast(`${ing.name} agregado.`);
    renderUI(newUid);
  }

  function quickAddSauce(sauceId) {
    ensureBuilderReady();
    const bt = BOTTLES.find((b) => b.id === sauceId);
    if (!bt) return;
    if (!state.hasRice) {
      showToast('¡Empieza con el arroz de sushi!');
      return;
    }
    const stroke = buildAutoSauceStroke(sauceId, state.sauces.length * 1.15);
    if (!stroke) return;
    pushHistory();
    state.sauces.push(stroke);
    showToast(`${bt.name} encima.`);
    renderUI();
  }

  function quickToggleSide(sideId) {
    ensureBuilderReady();
    const side = SIDES.find((s) => s.id === sideId);
    if (!side) return;
    if (state.sideId === sideId) {
      removePlacedSide();
      return;
    }
    pushHistory();
    state.sideId = sideId;
    showToast(`${side.name} al costado.`);
    renderUI(null, true);
  }

  function adjustDrink(drinkId, delta) {
    const dr = DRINKS.find((d) => d.id === drinkId);
    if (!dr) return;
    const cur = state.drinks[drinkId] || 0;
    const next = Math.max(0, Math.min(9, cur + delta));
    if (next === cur) return;
    pushHistory();
    if (next === 0) delete state.drinks[drinkId];
    else state.drinks[drinkId] = next;
    showToast(delta > 0 ? `${dr.name} agregado.` : `${dr.name} retirado.`);
    renderUI();
  }

  function applySignatureBowl(sigId) {
    const sig = SIGNATURE_BOWLS.find((s) => s.id === sigId);
    if (!sig) return;
    ensureBuilderReady();
    closeNavPopover();
    pushHistory();

    const placed = [];
    sig.toppings.forEach((id, idx) => {
      const angle = (idx / sig.toppings.length) * Math.PI * 2 + 0.45;
      const tx = RICE_ELLIPSE.cx + Math.cos(angle) * RICE_ELLIPSE.rx * 0.42;
      const ty = RICE_ELLIPSE.cy + Math.sin(angle) * RICE_ELLIPSE.ry * 0.42;
      const pos = placeToppingInRice(tx, ty, placed);
      placed.push({ uid: pileUid++, id, nx: pos.nx, ny: pos.ny });
    });

    state.hasRice = true;
    state.piles = placed;
    state.sauces = sig.sauces.map((sid, i) => buildAutoSauceStroke(sid, i * 1.4)).filter(Boolean);
    state.sideId = sig.sideId;
    state.topped = false;
    state.receiptOpen = false;
    garnishLayer.innerHTML = '';

    bowlEl.classList.remove('squash');
    void bowlEl.offsetWidth;
    bowlEl.classList.add('squash');
    renderUI('ALL', true);
    showToast(`¡${sig.name} listo!`);
  }

  function applySurpriseBowl() {
    ensureBuilderReady();
    closeNavPopover();
    pushHistory();

    const rnd = generateRandomBowl(Math.random);
    state.hasRice = true;
    state.piles = rnd.piles.map((p) => ({ uid: pileUid++, ...p }));
    state.sauces = rnd.sauces;
    state.sideId = rnd.sideId;
    state.topped = false;
    state.receiptOpen = false;
    garnishLayer.innerHTML = '';

    bowlEl.classList.remove('squash');
    void bowlEl.offsetWidth;
    bowlEl.classList.add('squash');
    renderUI('ALL', true);
    showToast('¡Bowl sorpresa del chef listo!');
  }

  function clearCurrentBowl() {
    if (state.receiptOpen) return;
    pushHistory();
    state.hasRice = false;
    state.piles = [];
    state.sauces = [];
    state.sideId = null;
    state.drinks = {};
    state.topped = false;
    garnishLayer.innerHTML = '';
    deco.set([], { silent: true });
    renderUI();
    showToast('Bowl limpio.');
  }

  // Clickable bottom step pills -> spotlight matching counter items
  $$('#steps-list .step').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.opened || state.receiptOpen) return;
      const step = Number(btn.dataset.step);
      if (step === 0) {
        spotlightElements([panEls.get('rice')]);
        showToast(state.hasRice ? '¡El arroz ya está en tu bowl!' : 'Toma arroz de sushi para la base.');
      } else if (step === 1) {
        spotlightElements([panEls.get('salmon'), panEls.get('tuna')]);
        showToast('Toma salmón o atún como proteína.');
      } else if (step === 2) {
        spotlightElements(['avocado', 'edamame', 'cucumber', 'mango', 'seaweed'].map((id) => panEls.get(id)));
        showToast('Suelta toppings frescos sobre el arroz.');
      } else if (step === 3) {
        spotlightElements(BOTTLES.map((b) => bottleEls.get(b.id)));
        showToast('¡Agarra una botella y échale salsa!');
      }
    });
  });

  surpriseBtn.addEventListener('click', applySurpriseBowl);
  clearBtn.addEventListener('click', clearCurrentBowl);

  // ============================================================
  // 12B. INTERACTIVE NAV POPOVERS (MENU / BOWLS / SIDES / DRINKS)
  // ============================================================
  // La carta es la misma de toda la tienda (Bufé criollo, Nikkei y Para la mesa)
  carta.initCarta({
    page: 'nikkei',
    progress: () => ({
      icon: '🥗',
      title: pedido.draftTitle(),
      text: !state.hasRice
        ? 'Empieza con arroz de sushi'
        : state.piles.length >= MAX_PILES
          ? '¡Lleno! Decóralo ✨ o arma otro bowl'
          : `Arroz ✓ · ${state.piles.length} de ${MAX_PILES} toppings`,
      done: state.piles.length,
      total: MAX_PILES,
    }),
    counts: {
      pile: (id) => (id === 'rice' ? (state.hasRice ? 1 : 0) : state.piles.filter((p) => p.id === id).length),
      sauce: (id) => state.sauces.filter((x) => x.id === id).length,
      side: (id) => state.sideId === id,
      drink: (id) => state.drinks[id] || 0,
    },
    undoDepth: () => history.length,
    undo: () => performUndo(),
    act: (act, id, delta) => {
      if (act === 'add') quickAddIngredient(id);
      else if (act === 'sauce') quickAddSauce(id);
      else if (act === 'side') quickToggleSide(id);
      else if (act === 'sig') {
        carta.close();
        applySignatureBowl(id);
      } else if (act === 'drink') adjustDrink(id, delta);
    },
    onClose: () => {
      activeNavDrawer = null;
      $$('.nav-link').forEach((l) => {
        l.classList.toggle('active', l.dataset.nav === 'build');
        if (l.hasAttribute('aria-expanded')) l.setAttribute('aria-expanded', 'false');
      });
    },
  });

  function closeNavPopover() {
    if (activeNavDrawer) carta.close();
  }

  function openNavPopover(tab) {
    toggleHowPopover(false);
    activeNavDrawer = tab;
    carta.open({ menu: 'nikkei', bowls: 'n-bowls', sides: 'n-sides', entradas: 'mesa', drinks: 'n-bebidas' }[tab] || 'nikkei');
    $$('.nav-link').forEach((l) => {
      l.classList.toggle('active', l.dataset.nav === tab);
      if (l.hasAttribute('aria-expanded')) {
        l.setAttribute('aria-expanded', String(l.dataset.nav === tab));
      }
    });
  }

  function renderNavPopover(tab) {
    const titles = {
      menu: 'Carta completa',
      bowls: 'Bowls de la casa',
      sides: 'Acompañamientos',
      drinks: 'Bebidas heladas',
    };
    let bodyHtml = '';

    if (tab === 'bowls') {
      bodyHtml = `<div class="np-list">` + SIGNATURE_BOWLS.map((sig) => {
        const tempTotal = calculateTotal({
          hasRice: true,
          piles: sig.toppings.map((id) => ({ id })),
          sideId: sig.sideId,
          drinks: {},
        }, false);
        return `
          <div class="sig-card">
            <div class="sig-top">
              <span class="sig-name">${sig.name}</span>
              <span class="sig-price">S/ ${tempTotal.toFixed(2)}</span>
            </div>
            <div class="sig-desc">${sig.desc}</div>
            <button type="button" class="sig-btn" data-sig="${sig.id}">Armar este bowl ↗</button>
          </div>
        `;
      }).join('') + `</div>`;
    } else if (tab === 'sides') {
      bodyHtml = `<div class="np-list">` + SIDES.map((sd) => {
        const isSel = state.sideId === sd.id;
        return `
          <div class="np-row">
            <div class="np-info">
              <span class="np-name">${sd.name}</span>
              <span class="np-price">S/ ${sd.price.toFixed(2)}</span>
            </div>
            <button type="button" class="np-action-btn ${isSel ? 'coral' : ''}" data-quick-side="${sd.id}">
              ${isSel ? 'Quitar' : '+ A la caja'}
            </button>
          </div>
        `;
      }).join('') + `</div>`;
    } else if (tab === 'drinks') {
      bodyHtml = `<div class="np-list">` + DRINKS.map((dr) => {
        const qty = state.drinks[dr.id] || 0;
        return `
          <div class="np-row">
            <div class="np-info">
              <span class="np-ico" aria-hidden="true">${dr.icon}</span>
              <span class="np-name">${dr.name}</span>
              <span class="np-price">S/ ${dr.price.toFixed(2)}</span>
            </div>
            <div class="np-qty-wrap">
              ${qty > 0 ? `<button type="button" class="np-qty-btn" data-drink-dec="${dr.id}" aria-label="Quitar un ${dr.name}">−</button><span class="np-qty-val">${qty}</span>` : ''}
              <button type="button" class="np-qty-btn" data-drink-inc="${dr.id}" aria-label="Agregar un ${dr.name}">+</button>
            </div>
          </div>
        `;
      }).join('') + `</div>`;
    } else if (tab === 'menu') {
      const ingRows = INGREDIENTS.map((ing) => {
        const count = ing.id === 'rice' ? (state.hasRice ? 1 : 0) : state.piles.filter((p) => p.id === ing.id).length;
        return `
          <div class="np-row">
            <div class="np-info">
              <span class="np-ico" aria-hidden="true">${ing.icon}</span>
              <span class="np-name">${ing.name}</span>
              <span class="np-price">${ing.priceLabel}</span>
            </div>
            <button type="button" class="np-action-btn ${count > 0 ? 'coral' : ''}" data-quick-ing="${ing.id}">
              ${count > 0 ? `+ Agregar (${count})` : '+ Agregar'}
            </button>
          </div>
        `;
      }).join('');
      const sauceRows = BOTTLES.map((bt) => `
        <div class="np-row">
          <div class="np-info">
            <span class="np-name">${bt.name}</span>
            <span class="np-price">GRATIS</span>
          </div>
          <button type="button" class="np-action-btn" data-quick-sauce="${bt.id}">+ Echar</button>
        </div>
      `).join('');
      bodyHtml = `
        <div class="np-sec">
          <div class="np-sec-title">Base, proteínas y toppings</div>
          <div class="np-list">${ingRows}</div>
        </div>
        <div class="np-sec">
          <div class="np-sec-title">Salsas de la casa</div>
          <div class="np-list">${sauceRows}</div>
        </div>
      `;
    }

    navPopover.innerHTML = `
      <div class="np-head">
        <h3>${titles[tab] || 'Carta'}</h3>
        <button type="button" class="np-close" id="np-close-btn" aria-label="Cerrar">×</button>
      </div>
      ${bodyHtml}
    `;

    const closeBtn = navPopover.querySelector('#np-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', closeNavPopover);

    navPopover.querySelectorAll('[data-sig]').forEach((b) => {
      b.addEventListener('click', () => applySignatureBowl(b.dataset.sig));
    });
    navPopover.querySelectorAll('[data-quick-ing]').forEach((b) => {
      b.addEventListener('click', () => quickAddIngredient(b.dataset.quickIng));
    });
    navPopover.querySelectorAll('[data-quick-sauce]').forEach((b) => {
      b.addEventListener('click', () => quickAddSauce(b.dataset.quickSauce));
    });
    navPopover.querySelectorAll('[data-quick-side]').forEach((b) => {
      b.addEventListener('click', () => quickToggleSide(b.dataset.quickSide));
    });
    navPopover.querySelectorAll('[data-drink-inc]').forEach((b) => {
      b.addEventListener('click', () => adjustDrink(b.dataset.drinkInc, 1));
    });
    navPopover.querySelectorAll('[data-drink-dec]').forEach((b) => {
      b.addEventListener('click', () => adjustDrink(b.dataset.drinkDec, -1));
    });
  }

  // Top nav links
  $$('.nav-link').forEach((link) => {
    link.addEventListener('click', (e) => {
      const nav = link.dataset.nav;
      if (nav === 'external') return; // enlace normal al Bufé criollo
      e.preventDefault();
      e.stopPropagation();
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
        showToast('¡Arma tu bowl!');
        return;
      }
      if (!state.opened) openBuilder(true);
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
  navPopover.addEventListener('click', (e) => {
    e.stopPropagation();
  });
  document.addEventListener('click', (e) => {
    if (howPopover.classList.contains('open') && !e.target.closest('.how-wrap')) {
      toggleHowPopover(false);
    }
    // composedPath: el botón tocado puede haberse repintado (ya no está en la página) y closest() fallaría
    const inside = e.composedPath().some((n) => n instanceof Element && n.matches('#nav-popover, #carta, #pedido-panel, #pedido-ask, #deco-pop, .nav-link'));
    if (activeNavDrawer && !inside) {
      closeNavPopover();
    }
  });

  // Undo
  function performUndo() {
    if (history.length === 0) return;
    if (held) cancelHeld();
    clearTimeout(receiptTimer);
    receiptLineTimers.forEach(clearTimeout);
    receiptLineTimers = [];

    const prev = history.pop();
    state.hasRice = prev.hasRice;
    state.piles = prev.piles;
    state.sauces = prev.sauces;
    state.sideId = prev.sideId;
    state.drinks = prev.drinks || {};
    state.topped = prev.topped;
    state.receiptOpen = prev.receiptOpen;
    state.deliveryMode = prev.deliveryMode;

    // Sync delivery radio
    const radio = document.querySelector(`input[name="fulfillment"][value="${state.deliveryMode}"]`);
    if (radio) radio.checked = true;

    renderUI();
    showToast('Deshecho.');
  }

  undoBtn.addEventListener('click', performUndo);

  // Garnish rain (~90 pieces)
  function spawnGarnishRain() {
    garnishLayer.innerHTML = '';
    const types = ['g-sesame', 'g-nori', 'g-scallion'];
    const totalPieces = 90;
    for (let i = 0; i < totalPieces; i++) {
      const piece = document.createElement('span');
      const type = types[i % 3];
      piece.className = `g-piece ${type}`;

      // Uniform disk inside rice ellipse (r <= 0.85)
      const r = Math.sqrt(Math.random()) * 0.84;
      const theta = Math.random() * Math.PI * 2;
      const x = RICE_ELLIPSE.cx + Math.cos(theta) * RICE_ELLIPSE.rx * r;
      const y = RICE_ELLIPSE.cy + Math.sin(theta) * RICE_ELLIPSE.ry * r;

      piece.style.left = `${(x * 100).toFixed(2)}%`;
      piece.style.top = `${(y * 100).toFixed(2)}%`;
      piece.style.setProperty('--gr', `${Math.round(Math.random() * 360)}deg`);
      piece.style.setProperty('--gd', `${Math.round(Math.random() * 340)}ms`);
      garnishLayer.appendChild(piece);
    }
  }

  function buildReceiptLines() {
    // Boleta agrupada: cada bowl y plato con su detalle, luego lo suelto ("para la mesa")
    const lines = [];
    for (const g of pedido.receiptGroups()) {
      lines.push({ label: esc(g.title), price: `S/ ${g.price.toFixed(2)}`, group: true });
      g.lines.forEach((l) => lines.push({ label: esc(l), price: '', sub: true }));
    }
    if (state.deliveryMode === 'delivery') {
      lines.push({ label: 'Delivery', price: `S/ ${DELIVERY_FEE.toFixed(2)}`, sauce: false, delivery: true });
    }
    return lines;
  }
  const orderTotal = () => pedido.subtotal() + (state.deliveryMode === 'delivery' ? DELIVERY_FEE : 0);

  function syncReceiptDeliveryLine() {
    const existing = rcLinesEl.querySelector('.rc-delivery-line');
    if (state.deliveryMode === 'delivery') {
      if (!existing) {
        const li = document.createElement('li');
        li.className = 'rc-line in rc-delivery-line';
        li.innerHTML = `<span>Delivery</span><span class="rc-p">S/ ${DELIVERY_FEE.toFixed(2)}</span>`;
        rcLinesEl.appendChild(li);
      }
    } else if (existing) {
      existing.remove();
    }
  }

  function showReceipt() {
    closeNavPopover();
    receiptLineTimers.forEach(clearTimeout);
    receiptLineTimers = [];
    rcLinesEl.innerHTML = '';

    const lines = buildReceiptLines();
    lines.forEach((line, idx) => {
      const li = document.createElement('li');
      li.className = 'rc-line' + (line.sauce ? ' sauce' : '') + (line.delivery ? ' rc-delivery-line' : '') + (line.group ? ' rc-group' : '') + (line.sub ? ' rc-sub' : '');
      li.innerHTML = `<span>${line.label}</span><span class="rc-p">${line.price}</span>`;
      rcLinesEl.appendChild(li);

      const timer = setTimeout(() => {
        li.classList.add('in');
      }, 120 + idx * 110);
      receiptLineTimers.push(timer);
    });

    state.receiptOpen = true;
    renderUI();
    totalAnims.set(rcTotalEl, { current: 0, raf: 0 });
    rcTotalEl.textContent = 'S/ 0.00';
    animateMoney(rcTotalEl, orderTotal());
  }

  topBtn.addEventListener('click', () => {
    if (topBtn.disabled) return;
    if (held) cancelHeld();
    closeNavPopover();
    pushHistory();
    state.topped = true;
    spawnGarnishRain();
    showToast('Un bowl bien bueno.');
    topBtn.disabled = true;

    clearTimeout(receiptTimer);
    receiptTimer = setTimeout(() => {
      showReceipt();
    }, 650);
  });

  // Fulfillment mode radios
  $$('input[name="fulfillment"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      state.deliveryMode = radio.value;
      syncReceiptDeliveryLine();
      animateMoney(rcTotalEl, orderTotal());
    });
  });

  // Copy receipt text
  copyReceiptBtn.addEventListener('click', () => {
    const lines = buildReceiptLines();
    const total = orderTotal().toFixed(2);
    const text = [
      'POKE PAL — NIKKEI',
      '------------------------------',
      ...lines.map((l) => `${l.label.padEnd(22, ' ')} ${l.price}`),
      '------------------------------',
      `TOTAL                  S/ ${total}`,
    ].join('\n');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    showToast('¡Ticket copiado!');
  });

  // Back to building
  backBuildBtn.addEventListener('click', () => {
    clearTimeout(receiptTimer);
    receiptLineTimers.forEach(clearTimeout);
    receiptLineTimers = [];
    state.topped = false;
    state.receiptOpen = false;
    garnishLayer.innerHTML = '';
    renderUI();
    showToast('¡Sigue armando!');
  });

  // Checkout compartido con el Bufé (pasos: entrega, datos y pago)
  checkout = initCheckout({
    api: API,
    toast: showToast,
    heading: 'Comida rica,<br />en camino.',
    anotherLabel: 'Armar otro bowl',
    subtotal: () => pedido.subtotal(),
    payload: () => pedido.payload(), // todos los bowls y platos de tu pedido en una sola lista
    beforeOpen: (go) => pedido.beforePay(go),
    onOpenChange: syncBodyState,
    onPlaced: () => {
      // Todo se pidió: el bowl y la lista quedan vacíos para el siguiente pedido
      Object.assign(state, { hasRice: false, piles: [], sauces: [], sideId: null, drinks: {} });
      history = [];
      deco.set([], { silent: true });
      pedido.clear();
    },
    onAnother: () => resetEverything(),
  });
  checkoutBtn.addEventListener('click', () => {
    closeNavPopover();
    checkout.open();
  });
  onUserChange((u, reason) => {
    if (u && reason === 'registered') showToast(`¡Bienvenido(a), ${u.name.split(/\s+/)[0]}! Tu cuenta está lista.`);
    else if (u && reason === 'logged') showToast(`¡Hola, ${u.name.split(/\s+/)[0]}!`);
  });
  initCuenta({ apiBase: API });
  initSeguimiento({ apiBase: API, authHeaders, toast: showToast });
  initTienda({ apiBase: API });
  initOpiniones({ apiBase: API }); // ★ promedio y opiniones elegidas por el dueño
  initPwa(); // app instalable

  // ---------- Tu pedido: varios bowls y platos del Bufé en una sola lista ----------
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  function draftBowl() {
    const empty = !state.hasRice && !state.piles.length && !state.sauces.length && !state.sideId;
    if (empty) return { empty: true };
    const counts = new Map();
    state.piles.forEach((p) => counts.set(p.id, (counts.get(p.id) || 0) + 1));
    const lines = [...counts].map(([id, q]) => `${INGREDIENTS.find((i) => i.id === id)?.name || id}${q > 1 ? ` ×${q}` : ''}`);
    [...new Set(state.sauces.map((x) => x.id))].forEach((id) => lines.push(BOTTLES.find((b) => b.id === id)?.name || id));
    if (state.sideId) lines.push(SIDES.find((x) => x.id === state.sideId)?.name || state.sideId);
    if (deco.get().length) lines.push(`✨ ${deco.names().join(', ')}`);
    return {
      empty: false,
      valid: state.hasRice,
      why: 'Cada bowl empieza con arroz de sushi.',
      data: {
        type: 'nikkei',
        hasRice: state.hasRice,
        piles: state.piles.map(({ id, nx, ny }) => ({ id, nx, ny })),
        sauces: state.sauces.map((x) => ({ id: x.id, color: x.color, points: x.points })),
        sideId: state.sideId,
        deco: deco.get(),
      },
      sub: 'Poke bowl',
      lines: state.hasRice ? ['Arroz de sushi', ...lines] : lines,
      price: calculateTotal({ ...state, drinks: {} }, false, 0),
    };
  }
  function loadBowl(d) {
    if (held) cancelHeld();
    clearTimeout(receiptTimer);
    receiptLineTimers.forEach(clearTimeout);
    history = [];
    state.hasRice = Boolean(d?.hasRice);
    state.piles = (d?.piles || []).map((p) => ({ ...p, uid: pileUid++ }));
    state.sauces = (d?.sauces || []).map((x) => ({ ...x, points: x.points.map((pt) => ({ ...pt })) }));
    state.sideId = d?.sideId || null;
    deco.set(d?.deco || [], { silent: true });
    state.topped = false;
    state.receiptOpen = false;
    garnishLayer.innerHTML = '';
    bowlEl.classList.remove('squash');
    void bowlEl.offsetWidth;
    bowlEl.classList.add('squash');
    renderUI('ALL', true);
  }
  function bowlFull(ing) {
    const next = pedido.draftTitle().replace(/\d+$/, (n) => String(Number(n) + 1));
    pedido.ask(`Tu <strong>${esc(pedido.draftTitle())}</strong> ya tiene ${MAX_PILES} toppings. ¿Armamos otro bowl con <strong>${esc(ing.name)}</strong>?`, [
      {
        label: `Empezar ${next} con ${ing.name}`,
        run: () => {
          const saved = pedido.commitDraft();
          if (!saved) return;
          loadBowl({ hasRice: true, piles: [], sauces: [], sideId: null });
          quickAddIngredient(ing.id);
          showToast(`${saved} guardado en tu pedido 🧾 · ${ing.name} va en el ${next}.`);
        },
      },
      { label: 'No, quito un topping', run: () => showToast('Haz clic en un topping del bowl para quitarlo.') },
    ]);
  }
  // ✨ Decorar: aparece cuando el bowl tiene arroz y al menos dos toppings
  deco.initDeco({
    page: 'nikkei',
    layer: garnishLayer,
    host: bowlEl,
    ready: () => state.hasRice && state.piles.length >= 2 && !state.receiptOpen,
    areas: () => (state.hasRice ? [{ cx: RICE_ELLIPSE.cx, cy: RICE_ELLIPSE.cy, w: RICE_ELLIPSE.rx * 1.7, h: RICE_ELLIPSE.ry * 1.7 }] : []),
    toast: showToast,
    onChange: () => pedido.sync(),
  });
  pedido.initPedido({
    page: 'nikkei',
    toast: showToast,
    adapter: {
      draft: draftBowl,
      load: (d) => {
        ensureBuilderReady();
        loadBowl(d);
      },
      looseKinds: ['drink'],
      ownLoose: () =>
        Object.entries(state.drinks).map(([id, qty]) => {
          const dr = DRINKS.find((x) => x.id === id);
          return { kind: 'drink', id, qty, name: dr?.name || id, price: dr?.price || 0 };
        }),
      onLooseChange: (map) => {
        state.drinks = { ...map };
        renderUI();
      },
      onListChange: () => renderUI(),
      pay: () => {
        closeNavPopover();
        if (held) cancelHeld();
        checkout.open();
      },
    },
  });
  // Lo que ya estaba en tu pedido: bebidas y el bowl que dejaste en la caja
  state.drinks = pedido.looseOf('nikkei', 'drink');
  {
    const d = pedido.savedDraft();
    if (d?.type === 'nikkei') {
      state.hasRice = Boolean(d.hasRice);
      state.piles = d.piles.map((p) => ({ ...p, uid: pileUid++ }));
      state.sauces = d.sauces;
      state.sideId = d.sideId || null;
      deco.set(d.deco || [], { silent: true });
    }
  }

  /** Lo que el cliente pidió desde la carta estando en el Bufé (ej. "agregar salmón"). */
  function runPendingAction() {
    const a = pedido.takeAction();
    if (!a) return;
    if (a.act) {
      ensureBuilderReady();
      document.body.classList.add('ready');
    }
    if (a.act === 'edit') {
      const d = pedido.takeDish(a.uid, { edit: true });
      if (d) {
        loadBowl(d.data);
        showToast('Edita tu bowl y guárdalo otra vez desde 🧾 Tu pedido.');
      }
    } else if (a.act === 'add') quickAddIngredient(a.id);
    else if (a.act === 'sauce') quickAddSauce(a.id);
    else if (a.act === 'side') quickToggleSide(a.id);
    else if (a.act === 'drink') adjustDrink(a.id, 1);
    else if (a.act === 'sig') applySignatureBowl(a.id);
    if (a.saved) setTimeout(() => showToast(`Tu ${a.saved} quedó guardado en 🧾 Tu pedido.`), a.act ? 1800 : 300);
  }

  function resetEverything() {
    clearTimeout(receiptTimer);
    receiptLineTimers.forEach(clearTimeout);
    receiptLineTimers = [];
    closeNavPopover();
    if (held) clearHeldVisual();
    bottleEls.forEach((btn) => btn.classList.remove('picked'));

    history = [];
    state = {
      opened: true,
      hasRice: false,
      piles: [],
      sauces: [],
      sideId: null,
      drinks: {},
      topped: false,
      receiptOpen: false,
      deliveryMode: 'pickup',
    };
    checkout.reset();
    deco.set([], { silent: true });
    const pickupRadio = document.querySelector('input[name="fulfillment"][value="pickup"]');
    if (pickupRadio) pickupRadio.checked = true;
    garnishLayer.innerHTML = '';
    renderUI();
    showToast('Toma arroz de sushi para empezar.');
  }

  // Resize observer for sauce canvas crispness
  window.addEventListener('resize', resizeSauceCanvas);
  resizeSauceCanvas();
  renderUI();

  // Nikkei es parte de la misma tienda: si el cliente ya entró (o viene del Bufé), el bowl abre listo,
  // sin volver a la caja cerrada de la portada.
  if (enteredBefore() || new URLSearchParams(window.location.search).get('autostart') === '1') {
    openBuilder(true);
    document.body.classList.add('ready');
  }
  runPendingAction();
})();

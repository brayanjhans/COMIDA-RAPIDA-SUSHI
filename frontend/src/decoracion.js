// "✨ Decorar": cuando el plato o bowl está listo, el cliente le pone el toque final
// (perejil, limón, ajonjolí, flores…). Es gratis y la cocina lo ve en la comanda.
import './decoracion.css';

const IMG = '/img/deco/';

/**
 * Cada decoración: cuántas piezas lleva y de qué tamaño (fracción del ancho de la zona).
 * per: 'area' = tantas piezas por cada división servida; 'total' = en todo el plato.
 */
export const DECOS = {
  bufe: [
    { id: 'perejil', name: 'Perejil', files: ['perejil'], per: 'area', n: 1, size: 0.34 },
    { id: 'culantro', name: 'Culantro', files: ['culantro'], per: 'area', n: 1, size: 0.3 },
    { id: 'limon', name: 'Rodaja de limón', files: ['limon'], per: 'total', n: 1, size: 0.36 },
    { id: 'aceituna', name: 'Aceituna de botija', files: ['aceituna'], per: 'total', n: 2, size: 0.17 },
    { id: 'aji', name: 'Tiras de ají amarillo', files: ['aji'], per: 'total', n: 2, size: 0.22 },
    { id: 'cebolla', name: 'Cebolla roja', files: ['cebolla_0', 'cebolla_1', 'cebolla_2'], per: 'total', n: 3, size: 0.13 },
  ],
  nikkei: [
    { id: 'ajonjoli', name: 'Ajonjolí', dots: 'g-sesame', n: 46 },
    { id: 'brotes', name: 'Brotes frescos', files: ['brotes'], per: 'total', n: 2, size: 0.2 },
    { id: 'flor', name: 'Flor comestible', files: ['flor'], per: 'total', n: 2, size: 0.13 },
    { id: 'nori', name: 'Tiras de nori', files: ['nori'], per: 'total', n: 2, size: 0.14 },
    { id: 'cebollino', name: 'Cebollita china', files: ['cebollino_0', 'cebollino_1', 'cebollino_2'], per: 'total', n: 7, size: 0.07 },
    { id: 'ajilimo', name: 'Ají limo', files: ['ajilimo'], per: 'total', n: 2, size: 0.11 },
    { id: 'gari', name: 'Jengibre encurtido', files: ['gari'], per: 'total', n: 1, size: 0.14 },
  ],
};

let o = null; // opciones de la página
let list = []; // ids elegidos, en el orden en que se pusieron
let el = null;
let wasReady = false;
let painted = new Map(); // clave de pieza -> nodo

const catalog = () => DECOS[o.page];
const byId = (id) => catalog().find((d) => d.id === id);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const get = () => [...list];
export const names = (ids = list) => ids.map((id) => byId(id)?.name).filter(Boolean);
export const validIds = (ids) => (o && Array.isArray(ids) ? ids.filter((id) => byId(id)) : []);

/** Pone la decoración (al cargar un plato guardado, limpiar, etc.). */
export function set(ids, { silent = false } = {}) {
  list = [...new Set(validIds(ids))];
  wasReady = list.length > 0;
  render();
  if (!silent) o.onChange?.();
}

/**
 * initDeco({ page: 'bufe'|'nikkei', layer, host, areas() -> [{cx,cy,w,h}], ready() -> bool, toast, onChange })
 * - layer: capa del plato donde caen las piezas (mismas coordenadas que areas())
 * - host: elemento del plato donde va el botón
 */
export function initDeco(opts) {
  o = opts;
  const layer = document.createElement('div');
  layer.id = 'deco-layer';
  layer.setAttribute('aria-hidden', 'true');
  o.layer.after(layer);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'deco-btn';
  btn.hidden = true;
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.innerHTML = '<span aria-hidden="true">✨</span> Decorar';
  o.host.appendChild(btn);

  const pop = document.createElement('div');
  pop.id = 'deco-pop';
  pop.hidden = true;
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Decora tu plato');
  document.body.appendChild(pop);
  el = { layer, btn, pop };

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    pop.hidden ? openPop() : closePop();
  });
  pop.addEventListener('click', (e) => {
    e.stopPropagation();
    const chip = e.target.closest('[data-deco]');
    if (chip) return toggle(chip.dataset.deco);
    const act = e.target.closest('[data-do]')?.dataset.do;
    if (act === 'all') set(catalog().map((d) => d.id));
    if (act === 'none') set([]);
    if (act === 'close') return closePop();
    paintPop();
  });
  document.addEventListener('click', (e) => !pop.hidden && !e.composedPath().some((n) => n === pop || n === btn) && closePop());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && !pop.hidden && (closePop(), btn.focus()));
}

function toggle(id) {
  list = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  render();
  o.onChange?.();
  paintPop();
}

function openPop() {
  paintPop();
  el.pop.hidden = false;
  el.btn.setAttribute('aria-expanded', 'true');
  el.btn.classList.remove('hello');
  requestAnimationFrame(() => el.pop.classList.add('show'));
  setTimeout(() => el.pop.querySelector('[data-deco]')?.focus({ preventScroll: true }), 60);
}
export function closePop() {
  if (!el || el.pop.hidden) return;
  el.pop.classList.remove('show');
  el.pop.hidden = true;
  el.btn.setAttribute('aria-expanded', 'false');
}

function paintPop() {
  const focused = document.activeElement?.dataset?.deco;
  el.pop.innerHTML = `
    <div class="dp-head">
      <strong>✨ Decora tu ${o.page === 'bufe' ? 'plato' : 'bowl'}</strong>
      <span>Gratis · la cocina lo prepara igualito</span>
      <button type="button" class="dp-x" data-do="close" aria-label="Cerrar">×</button>
    </div>
    <div class="dp-grid">${catalog()
      .map((d) => {
        const on = list.includes(d.id);
        const pic = d.files ? `<img src="${IMG}${d.files[0]}.webp" alt="" loading="lazy" />` : '<span class="dp-dots" aria-hidden="true"></span>';
        return `<button type="button" class="dp-chip${on ? ' on' : ''}" data-deco="${d.id}" aria-pressed="${on}">${pic}<span>${esc(d.name)}</span>${on ? '<i aria-hidden="true">✓</i>' : ''}</button>`;
      })
      .join('')}</div>
    <div class="dp-foot">
      <button type="button" data-do="none" ${list.length ? '' : 'disabled'}>Quitar todo</button>
      <button type="button" data-do="all">Un poco de todo</button>
      <button type="button" class="pri" data-do="close">Listo</button>
    </div>`;
  if (focused) el.pop.querySelector(`[data-deco="${focused}"]`)?.focus({ preventScroll: true });
}

// ------------------------------------------------------------
// Piezas sobre el plato (posiciones fijas por plato: no "bailan" al repintar)
// ------------------------------------------------------------
function rng(seed) {
  let s = 0;
  for (const ch of seed) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
  s ||= 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function plan(areas) {
  const pieces = [];
  const taken = areas.map(() => []);
  for (const id of list) {
    const d = byId(id);
    if (!d) continue;
    const r = rng(`${id}:${areas.length}`);
    if (d.dots) {
      // Lluvia fina (ajonjolí) repartida en todo
      for (let k = 0; k < d.n; k++) {
        const a = areas[k % areas.length];
        const rr = Math.sqrt(r()) * 0.46, t = r() * Math.PI * 2;
        pieces.push({ key: `${id}:${k}`, cls: d.dots, x: a.cx + Math.cos(t) * a.w * rr, y: a.cy + Math.sin(t) * a.h * rr, rot: r() * 360 });
      }
      continue;
    }
    const total = d.per === 'area' ? d.n * areas.length : d.n;
    const start = Math.floor(r() * areas.length);
    for (let k = 0; k < total; k++) {
      const ai = (start + k) % areas.length;
      const a = areas[ai];
      // De varios puntos al azar, el más lejos de lo que ya hay en esa zona
      let best = null;
      for (let t = 0; t < 10; t++) {
        const rr = 0.12 + Math.sqrt(r()) * 0.26, th = r() * Math.PI * 2;
        const p = { x: a.cx + Math.cos(th) * a.w * rr, y: a.cy + Math.sin(th) * a.h * rr };
        const gap = Math.min(1, ...taken[ai].map((q) => Math.hypot((q.x - p.x) / a.w, (q.y - p.y) / a.h)));
        if (!best || gap > best.gap) best = { ...p, gap };
      }
      taken[ai].push(best);
      pieces.push({
        key: `${id}:${k}`,
        src: `${IMG}${d.files[k % d.files.length]}.webp`,
        x: best.x,
        y: best.y,
        w: a.w * d.size * (0.88 + r() * 0.24),
        rot: r() * 360,
      });
    }
  }
  return pieces;
}

/** Repinta el botón y las piezas. Llamar en cada renderUI de la escena. */
export function render() {
  if (!o || !el) return;
  const ready = Boolean(o.ready());
  el.btn.hidden = !ready && !list.length;
  el.btn.classList.toggle('has', list.length > 0);
  el.btn.innerHTML = list.length ? `<span aria-hidden="true">✨</span> Decorado · ${list.length}` : '<span aria-hidden="true">✨</span> Decorar';
  if (ready && !wasReady && !list.length) {
    // El plato se acaba de completar: el botón saluda una vez
    el.btn.classList.remove('hello');
    void el.btn.offsetWidth;
    el.btn.classList.add('hello');
    // Después del aviso de "servido", para que no se pisen
    setTimeout(() => !list.length && o.ready() && o.toast?.(`¡${o.page === 'bufe' ? 'Plato' : 'Bowl'} listo! Toca ✨ Decorar para darle el toque final.`), 1800);
  }
  wasReady = ready || list.length > 0;
  if (el.btn.hidden) closePop();

  const areas = o.areas().filter((a) => a && a.w > 0);
  const pieces = areas.length ? plan(areas) : [];
  const sig = areas.map((a) => `${a.cx.toFixed(3)},${a.cy.toFixed(3)}`).join('|');
  if (el.layer.dataset.sig !== sig) {
    // Cambiaron las zonas: se recolocan sin volver a caer
    el.layer.innerHTML = '';
    painted = new Map();
    el.layer.dataset.sig = sig;
    el.layer.classList.add('still');
  } else {
    el.layer.classList.remove('still');
  }
  const want = new Set(pieces.map((p) => p.key));
  for (const [k, n] of painted) if (!want.has(k)) (n.remove(), painted.delete(k));
  pieces.forEach((p, i) => {
    if (painted.has(p.key)) return;
    const n = document.createElement(p.src ? 'img' : 'span');
    n.className = `g-piece deco-p${p.cls ? ` ${p.cls}` : ''}`;
    if (p.src) {
      n.src = p.src;
      n.alt = '';
      n.draggable = false;
      n.style.width = `${(p.w * 100).toFixed(2)}%`;
    }
    n.style.left = `${(p.x * 100).toFixed(2)}%`;
    n.style.top = `${(p.y * 100).toFixed(2)}%`;
    n.style.setProperty('--gr', `${Math.round(p.rot)}deg`);
    n.style.setProperty('--gd', `${Math.min(500, (i % 12) * 40)}ms`);
    el.layer.appendChild(n);
    painted.set(p.key, n);
  });
}

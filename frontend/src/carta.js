// La carta única de la tienda: Bufé criollo, Nikkei y "Para la mesa" en una sola pantalla, por secciones.
// La usan las dos escenas. Lo que se arma en la otra escena (ej. salmón estando en el Bufé) lleva allá y se agrega
// solo; lo suelto (bebidas, entradas, acompañamientos) se suma directo a "Tu pedido" desde cualquier lado.
import { BOTTLES, DRINKS, INGREDIENTS, SHEETS, SIDES, SIGNATURE_BOWLS } from './nikkeiCatalog.js';
import * as pedido from './pedido.js';

const SHEET_W = 2048;
const SHEET_H = 1360;
const BOWL_BOX = [1110, 247, 1866, 1143];
const BADGE_LABEL = { nuevo: '✨ Nuevo', top: '🔥 Más pedido', picante: '🌶️ Picante', oferta: '🏷️ Oferta' };
const GROUPS = [
  { id: 'bufe', title: 'Bufé criollo', note: 'Plato con divisiones · pagas por porción' },
  { id: 'nikkei', title: 'Nikkei', note: 'Poke bowls con arroz de sushi' },
  { id: 'mesa', title: 'Para la mesa', note: 'Entradas, bebidas y postres para todos' },
];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fold = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const soles = (n) => (n === 0 ? 'Gratis' : `S/ ${Number(n).toFixed(2).replace(/\.00$/, '')}`);

const MARKUP = `
  <div id="carta" role="dialog" aria-modal="true" aria-labelledby="carta-title" hidden>
    <div class="carta-sheet">
      <header class="carta-head">
        <div>
          <p class="carta-kicker">Poke Pal · Una sola carta</p>
          <h2 id="carta-title">Nuestra carta</h2>
        </div>
        <div class="carta-prog" id="carta-prog" hidden></div>
        <button type="button" class="carta-close" id="carta-close" aria-label="Cerrar la carta">×</button>
      </header>
      <div class="carta-search"><input id="carta-q" type="search" placeholder="Buscar: lomo, salmón, chicha…" aria-label="Buscar en la carta" autocomplete="off" /></div>
      <nav class="carta-chips" id="carta-chips" aria-label="Secciones de la carta"></nav>
      <div class="carta-body" id="carta-body"></div>
      <footer class="carta-foot">
        <span class="carta-total"><span id="carta-count">Tu pedido está vacío</span><strong id="carta-sum">S/ 0.00</strong></span>
        <button type="button" class="carta-list" id="carta-list">🧾 Ver mi pedido</button>
        <button type="button" class="carta-go" id="carta-go">Volver a la caja ↗</button>
      </footer>
    </div>
  </div>`;

/** Recorte de la hoja de sprites del Nikkei, en porcentajes para que encaje en cualquier tamaño. */
function sprite(sheet, [x0, y0, x1, y1]) {
  const bw = x1 - x0;
  const bh = y1 - y0;
  const wide = bw / bh > 4 / 3;
  return `<span class="cc-spr" style="aspect-ratio:${bw}/${bh};${wide ? 'width:84%' : 'height:84%'};background-image:url('${SHEETS[sheet]}');background-size:${((SHEET_W / bw) * 100).toFixed(2)}% ${((SHEET_H / bh) * 100).toFixed(2)}%;background-position:${((x0 / (SHEET_W - bw)) * 100).toFixed(2)}% ${((y0 / (SHEET_H - bh)) * 100).toFixed(2)}%"></span>`;
}

let ctx = null;
let el = {};
let bufeMenu = null;
let openNow = false;
/** Posición de una sección dentro del área con scroll de la carta. */
const topOf = (node) => node.getBoundingClientRect().top - el.body.getBoundingClientRect().top + el.body.scrollTop;

/**
 * initCarta({
 *   page: 'bufe' | 'nikkei',
 *   bufeMenu: () => menu | null      — el menú del Bufé (si no se pasa, se descarga)
 *   counts: { portion(id), crema(id), extra(id), pile(id), sauce(id), side(id) → bool, drink(id), left(item) }
 *   act(action, id, delta)          — acciones de ESTA escena
 *   onClose()                       — al cerrar
 * })
 */
export function initCarta(opts) {
  ctx = opts;
  if (!document.getElementById('carta')) document.body.insertAdjacentHTML('beforeend', MARKUP);
  el = {
    root: document.getElementById('carta'),
    body: document.getElementById('carta-body'),
    chips: document.getElementById('carta-chips'),
    q: document.getElementById('carta-q'),
  };
  el.root.addEventListener('click', (e) => e.target === el.root && close());
  document.getElementById('carta-close').addEventListener('click', close);
  document.getElementById('carta-go').addEventListener('click', close);
  document.getElementById('carta-list').addEventListener('click', () => {
    close();
    pedido.openPanel();
  });
  document.getElementById('carta-go').textContent = opts.page === 'bufe' ? 'Volver a mi plato ↗' : 'Volver a mi bowl ↗';
  document.addEventListener('keydown', (e) => e.key === 'Escape' && openNow && close());
  el.q.addEventListener('input', () => {
    filter();
    el.body.scrollTop = 0;
  });
  el.chips.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    const sec = b && el.body.querySelector(`[data-sec="${b.dataset.go}"]`);
    if (sec) el.body.scrollTo({ top: topOf(sec) - 8, behavior: 'smooth' });
  });
  el.body.addEventListener('scroll', spy);
  el.body.addEventListener('click', onClick);
  if (opts.page === 'nikkei') {
    fetch('/api/menu')
      .then((r) => (r.ok ? r.json() : null))
      .then((m) => {
        bufeMenu = m;
        if (openNow) render();
      })
      .catch(() => {});
  }
}

export const isOpen = () => openNow;

/** Abre la carta; `target` = id de sección o de grupo ('bufe', 'nikkei', 'mesa', 'bebidas'…). */
export function open(target = null) {
  openNow = true;
  render();
  el.root.hidden = false;
  requestAnimationFrame(() => el.root.classList.add('show'));
  const sec = target && (el.body.querySelector(`[data-sec="${target}"]`) || el.body.querySelector(`[data-group="${target}"]`));
  el.body.scrollTop = sec ? topOf(sec) - 8 : 0;
  spy();
  setTimeout(() => document.getElementById('carta-close').focus({ preventScroll: true }), 60);
}
export function close() {
  if (!openNow) return;
  openNow = false;
  el.root.classList.remove('show');
  setTimeout(() => {
    if (!openNow) el.root.hidden = true;
  }, 220);
  ctx.onClose?.();
}
/** Volver a pintar (cambió el plato, el stock o la lista). */
export function refresh() {
  if (openNow) render();
}

// ------------------------------------------------------------
// Secciones
// ------------------------------------------------------------
const menuNow = () => (ctx.page === 'bufe' ? ctx.bufeMenu() : bufeMenu);

function bufeSections() {
  const m = menuNow();
  if (!m) return [];
  const here = ctx.page === 'bufe';
  const c = ctx.counts;
  const looseB = pedido.looseOf('bufe', 'extra');
  const secs = [];
  const left = (it) => {
    if (it.stockLeft == null) return Infinity;
    if (here) return c.left(it);
    return Math.max(0, it.stockLeft - pedido.reservedPortions(it.id) - (looseB[it.id] || 0));
  };
  const base = (it, img) => ({
    id: it.id,
    name: it.name,
    price: it.price,
    img: `<img src="${esc(img)}" alt="" loading="lazy" decoding="async" />`,
    tag: it.badge,
    left: left(it),
  });
  // Menú del día y combos: primero, porque es lo más rápido de pedir
  const itemById = new Map(m.categories.flatMap((x) => x.items.map((it) => [it.id, { ...it, main: Boolean(x.main) }])));
  const combos = (m.combos || []).filter((cb) => [...cb.portions, ...cb.extras].every((id) => itemById.has(id)));
  if (combos.length) {
    secs.push({
      group: 'bufe',
      id: 'combos',
      title: 'Menú del día y combos',
      note: 'Plato listo a precio cerrado',
      cards: combos.map((cb) => {
        const main = cb.portions.map((id) => itemById.get(id)).find((it) => it.main) || itemById.get(cb.portions[0]);
        const on = here && c.combo?.(cb.id);
        const save = cb.regular && cb.regular > cb.price ? cb.regular - cb.price : 0;
        const plate = m.plates.find((p) => p.id === cb.plateId);
        return {
          id: cb.id,
          name: cb.name,
          price: cb.price,
          img: `<img src="${esc(main.portionImage || main.image)}" alt="" loading="lazy" decoding="async" />`,
          note: save ? `Ahorras S/ ${save.toFixed(2).replace(/\.00$/, '')}` : '',
          tag: 'oferta',
          out: cb.soldOut,
          desc: `${cb.desc ? `${cb.desc} · ` : ''}${cb.portions.map((id) => itemById.get(id).name).join(', ')}${cb.extras.length ? ` + ${cb.extras.map((id) => itemById.get(id).name).join(', ')}` : ''}${plate ? ` · ${plate.name}` : ''}`,
          btn: {
            act: 'combo',
            label: cb.soldOut ? 'Agotado' : on ? '✓ En tu caja' : here ? '+ Pedir este menú' : '+ Pedir en el Bufé ↗',
            on,
            disabled: cb.soldOut || on,
          },
        };
      }),
    });
  }
  for (const cat of m.categories) {
    if (!cat.items.length) continue;
    if (cat.kind === 'porcion') {
      secs.push({
        group: 'bufe',
        id: cat.id,
        title: cat.name,
        note: cat.main ? 'Va en la división grande' : 'Por porción',
        cards: cat.items.map((it) => {
          const n = here ? c.portion(it.id) : pedido.reservedPortions(it.id);
          const card = base(it, it.portionImage || it.image);
          const out = card.left <= 0;
          return {
            ...card,
            out,
            note: n ? `×${n} ${here ? 'en tu plato' : 'en tu pedido'}` : '',
            btn: { act: 'serve', label: out ? 'Agotado' : here ? (n ? '+ Otra porción' : '+ Servir') : '+ Servir en el Bufé ↗', on: n > 0, disabled: out },
          };
        }),
      });
    }
  }
  const cremas = m.categories.filter((x) => x.kind === 'crema').flatMap((x) => x.items);
  if (cremas.length) {
    secs.push({
      group: 'bufe',
      id: 'cremas',
      title: 'Cremas',
      note: 'Gratis · hasta 2 de cada una por plato',
      cards: cremas.map((it) => {
        const n = here ? c.crema(it.id) : 0;
        const full = n >= 2;
        return {
          ...base(it, it.image),
          left: Infinity,
          note: n ? `×${n} en tu caja` : '',
          btn: { act: 'crema', label: full ? 'Máximo 2' : here ? (n ? '+ Otra' : '+ Agregar') : '+ Agregar en el Bufé ↗', on: n > 0, disabled: full },
        };
      }),
    });
  }
  for (const cat of m.categories) {
    if (cat.kind !== 'extra' || !cat.items.length) continue;
    secs.push({
      group: 'mesa',
      id: cat.id,
      title: cat.name,
      note: 'Van aparte, para la mesa',
      cards: cat.items.map((it) => {
        const q = here ? c.extra(it.id) : looseB[it.id] || 0;
        const card = base(it, it.image);
        return { ...card, out: card.left <= 0 && !q, qty: { act: 'extra', q, max: card.left <= 0 } };
      }),
    });
  }
  return secs;
}

function nikkeiSections() {
  const here = ctx.page === 'nikkei';
  const c = ctx.counts;
  const looseSides = pedido.looseOf('nikkei', 'side');
  const looseDrinks = pedido.looseOf('nikkei', 'drink');
  const ing = (role) =>
    INGREDIENTS.filter((i) => role.includes(i.role)).map((i) => {
      const n = here ? c.pile(i.id) : 0;
      return {
        id: i.id,
        name: i.name,
        price: i.price,
        priceText: i.role === 'base' ? soles(i.price) : `+${soles(i.price)}`,
        img: sprite('tr', i.tr),
        note: n ? (i.role === 'base' ? 'En tu bowl' : `×${n} en tu bowl`) : '',
        btn: { act: 'add', label: here ? (n && i.role === 'base' ? '✓ Listo' : '+ Al bowl') : '+ Al bowl Nikkei ↗', on: n > 0, disabled: here && n > 0 && i.role === 'base' },
      };
    });
  const bowlPrice = (sig) => 18 + sig.toppings.reduce((s, id) => s + (INGREDIENTS.find((i) => i.id === id)?.price || 0), 0) + (SIDES.find((x) => x.id === sig.sideId)?.price || 0);
  return [
    {
      group: 'nikkei',
      id: 'n-bowls',
      title: 'Bowls de la casa',
      note: 'Listos para pedir o para cambiarles algo',
      cards: SIGNATURE_BOWLS.map((s) => ({
        id: s.id,
        name: s.name,
        price: bowlPrice(s),
        img: sprite('bw', BOWL_BOX),
        desc: s.desc,
        btn: { act: 'sig', label: here ? '+ Armar este bowl' : '+ Pedir este bowl ↗' },
      })),
    },
    { group: 'nikkei', id: 'n-base', title: 'Base y proteínas', note: 'Todo bowl empieza con arroz de sushi', cards: ing(['base', 'protein']) },
    { group: 'nikkei', id: 'n-toppings', title: 'Toppings', note: `Hasta 8 por bowl`, cards: ing(['topping']) },
    {
      group: 'nikkei',
      id: 'n-salsas',
      title: 'Salsas',
      note: 'Gratis',
      cards: BOTTLES.map((b) => {
        const n = here ? c.sauce(b.id) : 0;
        return { id: b.id, name: b.name, price: 0, img: sprite('bt', b.box), note: n ? 'En tu bowl' : '', btn: { act: 'sauce', label: here ? '+ Echar' : '+ Echar en el bowl ↗', on: n > 0 } };
      }),
    },
    {
      group: 'nikkei',
      id: 'n-sides',
      title: 'Acompañamientos Nikkei',
      note: here ? 'Uno va en la caja con tu bowl' : 'Se suman a tu pedido',
      cards: SIDES.map((s) => {
        const card = { id: s.id, name: s.name, price: s.price, img: sprite('sd', s.box) };
        if (here) {
          const on = c.side(s.id);
          return { ...card, note: on ? 'Con tu bowl' : '', btn: { act: 'side', label: on ? 'Quitar' : '+ Con mi bowl', on } };
        }
        return { ...card, qty: { act: 'nside', q: looseSides[s.id] || 0 } };
      }),
    },
    {
      group: 'mesa',
      id: 'n-bebidas',
      title: 'Bebidas Nikkei',
      note: 'Heladas',
      cards: DRINKS.map((d) => ({
        id: d.id,
        name: d.name,
        price: d.price,
        img: `<span class="cc-emoji" aria-hidden="true">${d.icon}</span>`,
        qty: { act: 'drink', q: here ? c.drink(d.id) : looseDrinks[d.id] || 0 },
      })),
    },
  ];
}

function cardHtml(sec, k) {
  const low = k.left != null && k.left !== Infinity && k.left > 0 && k.left <= 5 ? `<span class="cc-low">Quedan ${k.left}</span>` : '';
  const tag = k.tag && BADGE_LABEL[k.tag] ? `<span class="cc-tag t-${k.tag}">${BADGE_LABEL[k.tag]}</span>` : '';
  const note = k.note ? `<span class="cc-badge">${esc(k.note)}</span>` : '';
  let action = '';
  if (k.btn) {
    action = `<button type="button" class="cc-btn ${k.btn.on ? 'on' : ''}" data-act="${k.btn.act}" data-id="${esc(k.id)}" ${k.btn.disabled ? 'disabled' : ''}>${esc(k.btn.label)}</button>`;
  } else if (k.qty) {
    const { act, q, max } = k.qty;
    action = q
      ? `<div class="cc-qty"><button type="button" data-act="${act}" data-id="${esc(k.id)}" data-d="-1" aria-label="Quitar un ${esc(k.name)}">−</button><span>${q}</span><button type="button" data-act="${act}" data-id="${esc(k.id)}" data-d="1" aria-label="Agregar otro ${esc(k.name)}" ${max ? 'disabled' : ''}>+</button></div>`
      : `<button type="button" class="cc-btn" data-act="${act}" data-id="${esc(k.id)}" data-d="1" ${k.out ? 'disabled' : ''}>${k.out ? 'Agotado' : '+ Agregar'}</button>`;
  }
  const inside = Boolean(k.btn?.on || k.qty?.q);
  return `<article class="cc ${k.out ? 'sold' : ''}${inside ? ' in' : ''}" data-q="${esc(fold(`${k.name} ${sec.title}`))}">
      <div class="cc-img">${k.img}${note}${low}${tag}${inside ? '<span class="cc-check" aria-label="Ya está en tu pedido">✓</span>' : ''}</div>
      <div class="cc-info">
        <h4>${esc(k.name)}</h4>
        <span class="cc-price ${k.price === 0 ? 'free' : ''}">${esc(k.priceText || soles(k.price))}</span>
      </div>
      ${k.desc ? `<p class="cc-desc">${esc(k.desc)}</p>` : ''}
      ${action}
    </article>`;
}

function render() {
  const secs = [...bufeSections(), ...nikkeiSections()];
  const scroll = el.body.scrollTop;
  // Para devolver el foco al mismo botón después de pintar
  const fb = el.body.contains(document.activeElement) && document.activeElement.closest('button[data-act]');
  const focusKey = fb && `[data-act="${fb.dataset.act}"][data-id="${fb.dataset.id}"]${fb.dataset.d ? `[data-d="${fb.dataset.d}"]` : ''}`;
  const html = GROUPS.map((g) => {
    const mine = secs.filter((s) => s.group === g.id);
    if (!mine.length) return '';
    const here = g.id === ctx.page;
    return `<div class="carta-group" data-group="${g.id}">
        <div class="carta-group-head"><h2>${esc(g.title)}</h2><span>${esc(g.note)}${here ? ' · <b>estás aquí</b>' : ''}</span></div>
        ${mine
          .map(
            (s) => `<section class="carta-sec" data-sec="${s.id}" aria-labelledby="cs-${s.id}">
              <div class="carta-sec-head"><h3 id="cs-${s.id}">${esc(s.title)}</h3><span>${esc(s.note)}</span></div>
              <div class="carta-grid">${s.cards.map((k) => cardHtml(s, k)).join('')}</div>
            </section>`,
          )
          .join('')}
      </div>`;
  }).join('');
  patchBody(html);
  el.body.scrollTop = scroll;
  if (focusKey) {
    const again = el.body.querySelector(`button${focusKey}:not([disabled])`) || el.body.querySelector(`button[data-act][data-id="${fb.dataset.id}"]:not([disabled])`);
    (again || el.body).focus?.({ preventScroll: true });
  }
  const key = secs.map((s) => s.id).join();
  if (el.chips.dataset.key !== key) {
    el.chips.dataset.key = key;
    el.chips.innerHTML = GROUPS.map((g) => {
      const mine = secs.filter((s) => s.group === g.id);
      if (!mine.length) return '';
      return `<span class="carta-chip-group">${esc(g.title)}</span>${mine.map((s) => `<button type="button" class="carta-chip" data-go="${s.id}">${esc(s.title)}</button>`).join('')}`;
    }).join('');
  }
  filter();
  paintProgress();
  const n = pedido.itemCount();
  document.getElementById('carta-count').textContent = n ? `${n} ${n === 1 ? 'cosa' : 'cosas'} en tu pedido` : 'Tu pedido está vacío';
  document.getElementById('carta-sum').textContent = `S/ ${pedido.subtotal().toFixed(2)}`;
}

/**
 * Pinta la carta sin rehacerla entera: si las secciones y tarjetas son las mismas,
 * solo cambia las tarjetas que cambiaron (así no se pierde el cursor ni parpadean las fotos).
 */
function patchBody(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const shape = (root) => [...root.querySelectorAll('.carta-group-head, .carta-sec, .cc')].map((n) => n.dataset.sec || n.dataset.q || 'h').join('|');
  const oldCards = [...el.body.querySelectorAll('.cc')];
  const newCards = [...tpl.content.querySelectorAll('.cc')];
  if (oldCards.length && oldCards.length === newCards.length && shape(el.body) === shape(tpl.content)) {
    el.body.querySelectorAll('.carta-group-head').forEach((h, i) => {
      const n = tpl.content.querySelectorAll('.carta-group-head')[i];
      if (h.innerHTML !== n.innerHTML) h.innerHTML = n.innerHTML;
    });
    oldCards.forEach((c, i) => {
      const n = newCards[i];
      n.hidden = c.hidden;
      if (c.outerHTML !== n.outerHTML) {
        // Cambia solo el contenido y los atributos, la tarjeta sigue siendo la misma
        [...c.attributes].forEach((a) => !n.hasAttribute(a.name) && c.removeAttribute(a.name));
        [...n.attributes].forEach((a) => c.getAttribute(a.name) !== a.value && c.setAttribute(a.name, a.value));
        if (c.innerHTML !== n.innerHTML) patchCard(c, n);
      }
    });
    return;
  }
  el.body.replaceChildren(tpl.content);
}
// Dentro de la tarjeta: la foto se conserva y solo se cambian los demás bloques
function patchCard(c, n) {
  const a = [...c.children];
  const b = [...n.children];
  if (a.length !== b.length) return (c.innerHTML = n.innerHTML);
  a.forEach((x, i) => {
    if (x.outerHTML !== b[i].outerHTML) x.replaceWith(b[i].cloneNode(true));
  });
}

/** Cómo va el plato o bowl de la caja: "Plato 1 · ●●●○ 3 de 4 porciones". */
function paintProgress() {
  const box = document.getElementById('carta-prog');
  const p = ctx.progress?.();
  box.hidden = !p;
  if (!p) return;
  const dots = p.total
    ? `<span class="cp-dots" aria-hidden="true">${Array.from({ length: p.total }, (_, i) => `<i class="${i < p.done ? 'on' : ''}"></i>`).join('')}</span>`
    : '';
  box.className = `carta-prog${p.total && p.done >= p.total ? ' full' : ''}`;
  box.innerHTML = `<span class="cp-ico" aria-hidden="true">${p.icon}</span><span class="cp-txt"><b>${esc(p.title)}</b><small>${esc(p.text)}</small></span>${dots}`;
}

/** Una copia de la foto "vuela" desde la tarjeta hasta el total de abajo, para que se note que se agregó. */
function flyFrom(card) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return bump();
  const src = card?.querySelector('.cc-img > img, .cc-img > .cc-spr, .cc-img > .cc-emoji');
  const to = document.getElementById('carta-sum');
  if (!src || !to) return bump();
  const a = src.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  if (!a.width) return bump();
  const ghost = src.cloneNode(true);
  ghost.classList.add('carta-fly');
  ghost.removeAttribute('loading');
  const size = Math.min(a.width, a.height, 120);
  Object.assign(ghost.style, { left: `${a.left + a.width / 2 - size / 2}px`, top: `${a.top + a.height / 2 - size / 2}px`, width: `${size}px`, height: `${size}px` });
  document.body.appendChild(ghost);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  const anim = ghost.animate(
    [
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 90}px) scale(0.75)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.18)`, opacity: 0.4 },
    ],
    { duration: 620, easing: 'cubic-bezier(0.45, 0, 0.3, 1)' },
  );
  anim.onfinish = () => {
    ghost.remove();
    bump();
  };
}
function bump() {
  const t = document.querySelector('#carta .carta-total');
  t?.classList.remove('bump');
  void t?.offsetWidth;
  t?.classList.add('bump');
  const pill = document.getElementById('pedido-btn');
  pill?.classList.remove('bump');
  void pill?.offsetWidth;
  pill?.classList.add('bump');
}

// Buscador: oculta lo que no coincide y las secciones que quedan vacías
function filter() {
  const raw = el.q.value.trim();
  const q = fold(raw);
  let shown = 0;
  el.body.querySelectorAll('.carta-sec').forEach((sec) => {
    let n = 0;
    sec.querySelectorAll('.cc').forEach((c) => {
      const ok = !q || c.dataset.q.includes(q);
      c.hidden = !ok;
      if (ok) n++;
    });
    sec.hidden = n === 0;
    const chip = el.chips.querySelector(`[data-go="${sec.dataset.sec}"]`);
    if (chip) chip.hidden = n === 0;
    shown += n;
  });
  el.body.querySelectorAll('.carta-group').forEach((g) => (g.hidden = !g.querySelector('.carta-sec:not([hidden])')));
  let none = el.body.querySelector('.carta-none');
  if (!none) {
    none = document.createElement('p');
    none.className = 'carta-none';
    el.body.appendChild(none);
  }
  none.hidden = shown > 0;
  none.textContent = `No encontramos “${raw}” en la carta de hoy.`;
}

function spy() {
  const top = el.body.scrollTop + 90;
  let cur = el.body.querySelector('.carta-sec')?.dataset.sec || null;
  el.body.querySelectorAll('.carta-sec:not([hidden])').forEach((s) => {
    if (topOf(s) <= top) cur = s.dataset.sec;
  });
  el.chips.querySelectorAll('.carta-chip').forEach((c) => {
    const on = c.dataset.go === cur;
    if (on && !c.classList.contains('on')) c.scrollIntoView({ block: 'nearest', inline: 'center' });
    c.classList.toggle('on', on);
  });
}

// Qué acción pertenece a qué escena
const OWNER = { combo: 'bufe', serve: 'bufe', crema: 'bufe', extra: 'bufe', add: 'nikkei', sauce: 'nikkei', side: 'nikkei', sig: 'nikkei', drink: 'nikkei', nside: 'nikkei' };

function onClick(e) {
  const b = e.target.closest('button[data-act]');
  if (!b || b.disabled) return;
  const { act, id } = b.dataset;
  const delta = Number(b.dataset.d || 1);
  const owner = OWNER[act];
  const before = localStorage.getItem('pp_pedido');
  const card = b.closest('.cc'); // la tarjeta sigue siendo la misma después de repintar
  const name = card?.querySelector('h4')?.textContent?.trim() || 'Listo';
  const added = () => delta > 0 && localStorage.getItem('pp_pedido') !== before && (flyFrom(card), true);
  if (owner === ctx.page) {
    const depth = ctx.undoDepth?.() ?? 0;
    ctx.act(act, id, delta);
    render();
    // "Se agregó X · Deshacer" (usa el deshacer de la escena, solo si la acción quedó en su historial)
    if (added() && ctx.undo && (ctx.undoDepth?.() ?? 0) > depth) {
      pedido.undoToast(`Se agregó ${name}.`, () => {
        ctx.undo();
        render();
      });
    }
    return;
  }
  // Cosas sueltas de la otra escena: se suman directo a tu pedido
  if (act === 'extra') {
    const it = menuNow()?.categories.flatMap((x) => x.items).find((x) => x.id === id);
    if (!it) return;
    const prev = pedido.looseOf('bufe', 'extra')[id] || 0;
    const q = prev + delta;
    pedido.setLoose('bufe', 'extra', id, Math.max(0, Math.min(20, q)), it.name, it.price);
    render();
    if (added()) {
      pedido.undoToast(`Se agregó ${it.name}.`, () => {
        pedido.changeLoose({ src: 'bufe', kind: 'extra', id, name: it.name, price: it.price }, prev);
        render();
      });
    }
    return;
  }
  if (act === 'drink' || act === 'nside') {
    const kind = act === 'drink' ? 'drink' : 'side';
    const it = (act === 'drink' ? DRINKS : SIDES).find((x) => x.id === id);
    if (!it) return;
    const prev = pedido.looseOf('nikkei', kind)[id] || 0;
    const q = prev + delta;
    pedido.setLoose('nikkei', kind, id, Math.max(0, Math.min(20, q)), it.name, it.price);
    render();
    if (added()) {
      pedido.undoToast(`Se agregó ${it.name}.`, () => {
        pedido.changeLoose({ src: 'nikkei', kind, id, name: it.name, price: it.price }, prev);
        render();
      });
    }
    return;
  }
  // Va en un plato o bowl de la otra escena: allá se agrega solo
  pedido.goTo(owner, { act: act === 'add' ? 'add' : act, id });
}

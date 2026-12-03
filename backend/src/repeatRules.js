// "Pedir de nuevo": cada pedido guarda una copia de cómo lo armó el cliente (platos, notas, decoración y lo suelto).
// Al repetirlo se vuelve a revisar todo con la carta de HOY: precios nuevos, lo que ya no está y el stock.
import { bufeDish, checkStock, MAX_DISHES, MAX_EXTRA_QTY, nikkeiDish } from './orders.js';
import { DRINKS, SIDES } from './menu.js';

const MAX_CART_BYTES = 40_000;
const MAX_LOOSE = 40;
const round2 = (n) => Math.round(n * 100) / 100;
const str = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const ids = (list, key) => (Array.isArray(list) ? list.map((x) => (x && typeof x === 'object' ? x[key] : x)).filter((x) => typeof x === 'string' || typeof x === 'number') : []);

/** Copia limpia del pedido que manda la tienda (se guarda con el pedido). → texto JSON o null */
export function cleanCart(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const dishes = (Array.isArray(raw.dishes) ? raw.dishes : [])
    .slice(0, MAX_DISHES)
    .filter((d) => d && (d.type === 'bufe' || d.type === 'nikkei') && d.data && typeof d.data === 'object')
    .map((d) => ({
      type: d.type,
      data: d.data,
      sub: str(d.sub, 80),
      lines: (Array.isArray(d.lines) ? d.lines : []).slice(0, 14).map((l) => str(l, 170)),
    }));
  const loose = (Array.isArray(raw.loose) ? raw.loose : [])
    .slice(0, MAX_LOOSE)
    .filter((v) => v && ['bufe', 'nikkei'].includes(v.src) && ['extra', 'drink', 'side'].includes(v.kind) && Number.isInteger(v.qty) && v.qty > 0 && v.qty <= MAX_EXTRA_QTY)
    .map((v) => ({ src: v.src, kind: v.kind, id: str(v.id, 60), qty: v.qty }));
  if (!dishes.length && !loose.length) return null;
  const json = JSON.stringify({ dishes, loose });
  return json.length <= MAX_CART_BYTES ? json : null;
}

/** Lo que el servidor necesita de cada plato (igual que lo manda la tienda al pedir). */
function serverDish(d) {
  const x = d.data;
  if (d.type === 'bufe') {
    return {
      type: 'bufe',
      plateId: x.plateId,
      portions: (Array.isArray(x.portions) ? x.portions : []).map((p) => ({ itemId: p?.itemId, zone: p?.zone })),
      cremas: ids(x.cremas, 'id'),
      deco: Array.isArray(x.deco) ? x.deco : [],
      note: x.note || '',
      comboId: x.comboId || null,
    };
  }
  return { type: 'nikkei', hasRice: x.hasRice, piles: ids(x.piles, 'id'), sauces: ids(x.sauces, 'id'), sideId: x.sideId ?? null, deco: Array.isArray(x.deco) ? x.deco : [], note: x.note || '' };
}
const KIND = { bufe: 'Plato', nikkei: 'Bowl' };

/**
 * Arma de nuevo un pedido guardado con la carta de hoy.
 * → { dishes: [{ type, data, sub, lines, price }], loose: [{ src, kind, id, qty, name, price }], skipped: [texto], changed: [texto] }
 */
export function rebuildCart(json, index, combos = []) {
  let cart;
  try {
    cart = JSON.parse(json || 'null');
  } catch {
    cart = null;
  }
  const out = { dishes: [], loose: [], skipped: [], changed: [] };
  if (!cart) return out;
  const n = { bufe: 0, nikkei: 0 };
  const portions = [];
  const want = {};
  for (const d of cart.dishes || []) {
    const title = `${KIND[d.type]} ${++n[d.type]}`;
    let sd = serverDish(d);
    let r = d.type === 'bufe' ? bufeDish(sd, index, combos) : nikkeiDish(sd);
    let data = d.data;
    let { sub, lines } = d;
    // El menú del día ya no está: el plato se arma igual, pero se cobra por porción
    if (!r.ok && sd.comboId) {
      const plain = bufeDish({ ...sd, comboId: null }, index, combos);
      if (plain.ok) {
        r = plain;
        sd = { ...sd, comboId: null };
        data = { ...data, comboId: null, comboExtras: undefined };
        lines = lines.filter((l) => !/^Incluye /.test(l));
        sub = index.plates.get(sd.plateId)?.name || sub;
        out.changed.push(`${title}: el menú del día de esa vez ya no está, ahora se cobra por porción.`);
      }
    }
    if (!r.ok) {
      out.skipped.push(`${title} · ${sub}: ${r.error.replace(/\.$/, '')}.`);
      continue;
    }
    // Stock: lo que ya se tomó para los platos anteriores también cuenta
    const tryPortions = [...portions, ...(r.portions || [])];
    const tryWant = { ...want };
    for (const [id, q] of Object.entries(r.extras || {})) tryWant[id] = (tryWant[id] || 0) + q;
    const stock = checkStock(tryPortions, tryWant, index);
    if (stock) {
      out.skipped.push(`${title} · ${sub}: ${stock.replace(/\.$/, '')}.`);
      continue;
    }
    portions.push(...(r.portions || []));
    Object.assign(want, tryWant);
    const price = round2(r.items.reduce((s, it) => s + it.unitPrice * it.quantity, 0));
    out.dishes.push({ type: d.type, data, sub, lines, price });
  }
  for (const v of cart.loose || []) {
    let item = null;
    if (v.src === 'bufe' && v.kind === 'extra') {
      const it = index.items.get(v.id);
      if (it?.kind === 'extra') item = { name: it.name, price: it.price, stockLeft: it.stockLeft };
    } else if (v.src === 'nikkei' && v.kind === 'drink' && Object.hasOwn(DRINKS, v.id)) item = DRINKS[v.id];
    else if (v.src === 'nikkei' && v.kind === 'side' && Object.hasOwn(SIDES, v.id)) item = SIDES[v.id];
    if (!item) {
      out.skipped.push('Algo de lo que pediste aparte ya no está en la carta.');
      continue;
    }
    let qty = v.qty;
    if (v.src === 'bufe' && item.stockLeft != null) {
      const free = Math.max(0, item.stockLeft - (want[v.id] || 0));
      if (free < qty) {
        out.skipped.push(free ? `${item.name}: solo quedan ${free}, te pusimos ${free}.` : `${item.name}: se acabó por hoy.`);
        qty = free;
      }
      want[v.id] = (want[v.id] || 0) + qty;
    }
    if (qty > 0) out.loose.push({ src: v.src, kind: v.kind, id: v.id, qty, name: item.name, price: item.price });
  }
  return out;
}

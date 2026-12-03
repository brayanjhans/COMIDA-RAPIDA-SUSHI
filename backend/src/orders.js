import {
  ALLOWED_TIPS,
  DELIVERY_FEE,
  DRINKS,
  INGREDIENTS,
  LOCATIONS,
  MAX_DRINK_QTY,
  MAX_PILES,
  RICE_PRICE,
  SAUCES,
  SIDES,
} from './menu.js';

import { validateDelivery } from './deliveryRules.js';
import { comboToday, matchesCombo } from './comboRules.js';
import { PAYMENT_METHODS } from './storeRules.js';

const round2 = (n) => Math.round(n * 100) / 100;

export const MAX_EXTRA_QTY = 20;

/** Datos del cliente comunes a todos los pedidos. Devuelve { ok, customer } o { ok: false, error }. */
function validateCustomer(body) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  if (!name || name.length > 80) return { ok: false, error: 'Escribe tu nombre.' };
  if (!/^[0-9+()\-.\s]{6,25}$/.test(phone)) return { ok: false, error: 'Escribe un teléfono válido.' };

  const mode = body.deliveryMode === 'delivery' ? 'delivery' : body.deliveryMode === 'pickup' ? 'pickup' : null;
  if (!mode) return { ok: false, error: 'Elige recojo o delivery.' };
  // Recojo: uno de los locales. Delivery: la dirección que escribe el cliente (y, si la marcó, su ubicación en el mapa).
  let place = { location: body.location, addressRef: null, lat: null, lng: null };
  if (mode === 'pickup') {
    if (!LOCATIONS.pickup.includes(body.location)) return { ok: false, error: 'Elige un local válido.' };
  } else {
    const d = validateDelivery(body);
    if (!d.ok) return d;
    place = d.value;
  }

  const tipPct = Number(body.tipPct) || 0;
  if (!ALLOWED_TIPS.includes(tipPct)) return { ok: false, error: 'Propina no válida.' };

  const paymentMethod = body.paymentMethod == null ? 'cash' : String(body.paymentMethod);
  if (!PAYMENT_METHODS[paymentMethod]) return { ok: false, error: 'Elige cómo vas a pagar.' };

  return { ok: true, customer: { name, phone, deliveryMode: mode, ...place, tipPct, paymentMethod } };
}

/** Suma subtotal, delivery y propina, y arma el pedido final. */
function finishOrder(kind, customer, items, extra = {}) {
  const subtotal = items.reduce((sum, it) => sum + it.unitPrice * it.quantity, 0);
  const deliveryFee = customer.deliveryMode === 'delivery' ? DELIVERY_FEE : 0;
  const tip = round2(subtotal * (customer.tipPct / 100));
  return {
    ok: true,
    order: {
      kind,
      ...customer,
      ...extra,
      items,
      subtotal: round2(subtotal),
      deliveryFee,
      tipAmount: tip,
      discount: 0,
      couponCode: null,
      total: round2(subtotal + deliveryFee + tip),
    },
  };
}

/**
 * Pedido de la sección Nikkei (poke). Recalcula el total con los precios del servidor.
 * Devuelve { ok: true, order } o { ok: false, error }.
 */
export function validateOrder(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Pedido inválido.' };
  const c = validateCustomer(body);
  if (!c.ok) return c;

  if (body.hasRice !== true) return { ok: false, error: 'Tu bowl necesita una base de arroz.' };

  const piles = Array.isArray(body.piles) ? body.piles : [];
  if (piles.length > MAX_PILES) return { ok: false, error: 'Demasiados toppings.' };
  if (!piles.every((id) => Object.hasOwn(INGREDIENTS, id))) return { ok: false, error: 'Ingrediente desconocido.' };

  const sauces = Array.isArray(body.sauces) ? [...new Set(body.sauces)] : [];
  if (!sauces.every((id) => Object.hasOwn(SAUCES, id))) return { ok: false, error: 'Salsa desconocida.' };

  const sideId = body.sideId ?? null;
  if (sideId !== null && !Object.hasOwn(SIDES, sideId)) return { ok: false, error: 'Acompañamiento desconocido.' };

  const drinks = {};
  for (const [id, qty] of Object.entries(body.drinks || {})) {
    if (!Object.hasOwn(DRINKS, id)) return { ok: false, error: 'Bebida desconocida.' };
    if (!Number.isInteger(qty) || qty < 0 || qty > MAX_DRINK_QTY) return { ok: false, error: 'Cantidad de bebida no válida.' };
    if (qty > 0) drinks[id] = qty;
  }

  // Líneas del pedido (se guardan en order_items)
  const items = [{ type: 'base', id: 'rice', name: 'Arroz de sushi', unitPrice: RICE_PRICE, quantity: 1 }];
  const pileCounts = {};
  for (const id of piles) pileCounts[id] = (pileCounts[id] || 0) + 1;
  for (const [id, qty] of Object.entries(pileCounts)) {
    items.push({ type: 'ingredient', id, name: INGREDIENTS[id].name, unitPrice: INGREDIENTS[id].price, quantity: qty });
  }
  for (const id of sauces) {
    items.push({ type: 'sauce', id, name: SAUCES[id].name, unitPrice: SAUCES[id].price, quantity: 1 });
  }
  if (sideId) items.push({ type: 'side', id: sideId, name: SIDES[sideId].name, unitPrice: SIDES[sideId].price, quantity: 1 });
  for (const [id, qty] of Object.entries(drinks)) {
    items.push({ type: 'drink', id, name: DRINKS[id].name, unitPrice: DRINKS[id].price, quantity: qty });
  }

  return finishOrder('nikkei', c.customer, items, { piles, sauces, sideId, drinks });
}

/**
 * Pedido del Bufé criollo: un plato con una porción por división, cremas gratis y extras por cantidad.
 * `index` viene de indexMenu(menu) (precios y disponibilidad leídos de MySQL).
 *
 * body: { plateId, portions: [{ itemId, zone }], cremas: [id], extras: { id: qty }, ...cliente }
 */
export const MAX_SAME_CREMA = 2;

/** Revisa que queden porciones suficientes (stockLeft null = sin límite). */
export function checkStock(portions, extras, index) {
  const want = new Map();
  for (const p of portions) want.set(p.itemId, (want.get(p.itemId) || 0) + 1);
  for (const [id, qty] of Object.entries(extras)) want.set(id, (want.get(id) || 0) + qty);
  for (const [id, qty] of want) {
    const it = index.items.get(id);
    if (it && it.stockLeft != null && qty > it.stockLeft) {
      return it.stockLeft === 0 ? `Se acabó ${it.name}.` : `Solo quedan ${it.stockLeft} de ${it.name}.`;
    }
  }
  return null;
}

export function validateBufeOrder(body, index) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Pedido inválido.' };
  const c = validateCustomer(body);
  if (!c.ok) return c;

  const plate = index.plates.get(body.plateId);
  if (!plate) return { ok: false, error: 'Elige un plato.' };

  const portions = Array.isArray(body.portions) ? body.portions : [];
  if (portions.length === 0) return { ok: false, error: 'Sírvete al menos una porción.' };
  if (portions.length > plate.zones.length) return { ok: false, error: 'Hay más porciones que divisiones en el plato.' };
  const usedZones = new Set();
  for (const p of portions) {
    const item = p && index.items.get(p.itemId);
    if (!item || item.kind !== 'porcion') return { ok: false, error: 'Porción desconocida.' };
    if (!Number.isInteger(p.zone) || p.zone < 0 || p.zone >= plate.zones.length || usedZones.has(p.zone)) {
      return { ok: false, error: 'División del plato no válida.' };
    }
    usedZones.add(p.zone);
  }

  const cremas = Array.isArray(body.cremas) ? body.cremas : [];
  const cremaCounts = new Map();
  for (const id of cremas) {
    const item = index.items.get(id);
    if (!item || item.kind !== 'crema') return { ok: false, error: 'Crema desconocida.' };
    cremaCounts.set(id, (cremaCounts.get(id) || 0) + 1);
    if (cremaCounts.get(id) > MAX_SAME_CREMA) return { ok: false, error: `Máximo ${MAX_SAME_CREMA} potecitos de la misma crema.` };
  }

  const extras = {};
  for (const [id, qty] of Object.entries(body.extras || {})) {
    const item = index.items.get(id);
    if (!item || item.kind !== 'extra') return { ok: false, error: 'Producto desconocido.' };
    if (!Number.isInteger(qty) || qty < 0 || qty > MAX_EXTRA_QTY) return { ok: false, error: 'Cantidad no válida.' };
    if (qty > 0) extras[id] = qty;
  }

  const items = [{ type: 'plate', id: plate.id, name: plate.name, unitPrice: plate.price, quantity: 1 }];
  const err = checkStock(portions, extras, index);
  if (err) return { ok: false, error: err };
  const portionCounts = new Map();
  for (const p of portions) portionCounts.set(p.itemId, (portionCounts.get(p.itemId) || 0) + 1);
  for (const [id, qty] of portionCounts) {
    const it = index.items.get(id);
    items.push({ type: 'portion', id, name: it.name, unitPrice: it.price, quantity: qty });
  }
  for (const [id, qty] of cremaCounts) {
    const it = index.items.get(id);
    items.push({ type: 'crema', id, name: `Crema de ${it.name.toLowerCase()}`, unitPrice: it.price, quantity: qty });
  }
  for (const [id, qty] of Object.entries(extras)) {
    const it = index.items.get(id);
    items.push({ type: 'extra', id, name: it.name, unitPrice: it.price, quantity: qty });
  }

  return finishOrder('bufe', c.customer, items, { plateId: plate.id, portions, cremas, extras });
}

// ------------------------------------------------------------
// Pedido con varios platos y bowls (una sola lista para el mismo cliente)
// ------------------------------------------------------------
export const MAX_DISHES = 12;

/** Decoración del plato: gratis, solo le dice a la cocina con qué terminarlo. */
export const DECORATIONS = {
  bufe: { perejil: 'Perejil', culantro: 'Culantro', limon: 'Rodaja de limón', aceituna: 'Aceituna de botija', aji: 'Tiras de ají amarillo', cebolla: 'Cebolla roja' },
  nikkei: { ajonjoli: 'Ajonjolí', brotes: 'Brotes frescos', flor: 'Flor comestible', nori: 'Tiras de nori', cebollino: 'Cebollita china', ajilimo: 'Ají limo', gari: 'Jengibre encurtido' },
};
/** Nota para la cocina ("sin cebolla", "alergia al maní"): una línea corta, sin saltos ni caracteres raros. */
export const MAX_NOTE = 140;
export function cleanNote(v) {
  if (v == null) return '';
  return [...String(v)]
    .map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 || ch === '<' || ch === '>' ? ' ' : ch))
    .join('')
    .replace(/ +/g, ' ')
    .trim()
    .slice(0, MAX_NOTE);
}

function decoItems(type, list) {
  if (list == null) return { ok: true, items: [] };
  if (!Array.isArray(list) || list.length > 8) return { ok: false, error: 'Decoración no válida.' };
  const ids = [...new Set(list)];
  if (!ids.every((id) => Object.hasOwn(DECORATIONS[type], id))) return { ok: false, error: 'Decoración desconocida.' };
  return { ok: true, items: ids.map((id) => ({ type: 'garnish', id, name: DECORATIONS[type][id], unitPrice: 0, quantity: 1 })) };
}

/** Valida un plato del Bufé y devuelve sus líneas (sin datos del cliente). */
export function bufeDish(d, index, combos = []) {
  const plate = index.plates.get(d.plateId);
  if (!plate) return { ok: false, error: 'Elige un plato.' };
  const portions = Array.isArray(d.portions) ? d.portions : [];
  if (portions.length === 0) return { ok: false, error: `${plate.name}: sírvete al menos una porción.` };
  if (portions.length > plate.zones.length) return { ok: false, error: 'Hay más porciones que divisiones en el plato.' };
  const used = new Set();
  for (const p of portions) {
    const item = p && index.items.get(p.itemId);
    if (!item || item.kind !== 'porcion') return { ok: false, error: 'Porción desconocida.' };
    if (!Number.isInteger(p.zone) || p.zone < 0 || p.zone >= plate.zones.length || used.has(p.zone)) {
      return { ok: false, error: 'División del plato no válida.' };
    }
    used.add(p.zone);
  }
  const cremaCounts = new Map();
  for (const id of Array.isArray(d.cremas) ? d.cremas : []) {
    const item = index.items.get(id);
    if (!item || item.kind !== 'crema') return { ok: false, error: 'Crema desconocida.' };
    cremaCounts.set(id, (cremaCounts.get(id) || 0) + 1);
    if (cremaCounts.get(id) > MAX_SAME_CREMA) return { ok: false, error: `Máximo ${MAX_SAME_CREMA} potecitos de la misma crema.` };
  }
  // Menú del día / combo: precio cerrado; el plato y lo que trae van a S/ 0 para que la cocina lo vea todo
  let combo = null;
  if (d.comboId != null) {
    combo = combos.find((c) => c.id === d.comboId && c.active);
    if (!combo) return { ok: false, error: 'Ese menú ya no está disponible. Elige otro o arma tu plato.' };
    if (!comboToday(combo)) return { ok: false, error: `${combo.name} no sale hoy. Elige otro o arma tu plato.` };
    if (!matchesCombo(combo, plate.id, portions.map((p) => p.itemId))) return { ok: false, error: `${combo.name}: el plato no coincide con el menú.` };
  }
  const note = cleanNote(d.note);
  const items = [];
  if (combo) items.push({ type: 'combo', id: combo.id, name: combo.name, unitPrice: combo.price, quantity: 1 });
  items.push({ type: 'plate', id: plate.id, name: plate.name, unitPrice: combo ? 0 : plate.price, quantity: 1, note: note || null });
  const counts = new Map();
  for (const p of portions) counts.set(p.itemId, (counts.get(p.itemId) || 0) + 1);
  for (const [id, qty] of counts) items.push({ type: 'portion', id, name: index.items.get(id).name, unitPrice: combo ? 0 : index.items.get(id).price, quantity: qty });
  const extras = {};
  if (combo) {
    for (const id of combo.extras) extras[id] = (extras[id] || 0) + 1;
    for (const [id, qty] of Object.entries(extras)) items.push({ type: 'extra', id, name: index.items.get(id).name, unitPrice: 0, quantity: qty });
  }
  for (const [id, qty] of cremaCounts) {
    const it = index.items.get(id);
    items.push({ type: 'crema', id, name: `Crema de ${it.name.toLowerCase()}`, unitPrice: it.price, quantity: qty });
  }
  const deco = decoItems('bufe', d.deco);
  if (!deco.ok) return deco;
  items.push(...deco.items);
  return { ok: true, items, portions, extras };
}

/** Valida un bowl Nikkei y devuelve sus líneas. */
export function nikkeiDish(d) {
  if (d.hasRice !== true) return { ok: false, error: 'Cada bowl necesita su base de arroz.' };
  const piles = Array.isArray(d.piles) ? d.piles : [];
  if (piles.length > MAX_PILES) return { ok: false, error: 'Demasiados toppings en un bowl.' };
  if (!piles.every((id) => Object.hasOwn(INGREDIENTS, id))) return { ok: false, error: 'Ingrediente desconocido.' };
  const sauces = Array.isArray(d.sauces) ? [...new Set(d.sauces)] : [];
  if (!sauces.every((id) => Object.hasOwn(SAUCES, id))) return { ok: false, error: 'Salsa desconocida.' };
  const sideId = d.sideId ?? null;
  if (sideId !== null && !Object.hasOwn(SIDES, sideId)) return { ok: false, error: 'Acompañamiento desconocido.' };
  const items = [{ type: 'base', id: 'rice', name: 'Arroz de sushi', unitPrice: RICE_PRICE, quantity: 1, note: cleanNote(d.note) || null }];
  const counts = {};
  for (const id of piles) counts[id] = (counts[id] || 0) + 1;
  for (const [id, qty] of Object.entries(counts)) items.push({ type: 'ingredient', id, name: INGREDIENTS[id].name, unitPrice: INGREDIENTS[id].price, quantity: qty });
  for (const id of sauces) items.push({ type: 'sauce', id, name: SAUCES[id].name, unitPrice: SAUCES[id].price, quantity: 1 });
  if (sideId) items.push({ type: 'side', id: sideId, name: SIDES[sideId].name, unitPrice: SIDES[sideId].price, quantity: 1 });
  const deco = decoItems('nikkei', d.deco);
  if (!deco.ok) return deco;
  items.push(...deco.items);
  return { ok: true, items };
}

/**
 * body: { kind: 'pedido', dishes: [{ type: 'bufe', plateId, portions, cremas } | { type: 'nikkei', hasRice, piles, sauces, sideId }],
 *         extras: { id: qty } (Bufé), sides: { id: qty }, drinks: { id: qty } (Nikkei), ...cliente }
 * Cada línea lleva `dish` (1, 2, 3…) para que la cocina arme plato por plato; lo suelto va sin plato.
 */
export function validateCartOrder(body, index, { combos = [] } = {}) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Pedido inválido.' };
  const c = validateCustomer(body);
  if (!c.ok) return c;
  const dishes = Array.isArray(body.dishes) ? body.dishes : [];
  if (dishes.length > MAX_DISHES) return { ok: false, error: `Máximo ${MAX_DISHES} platos por pedido.` };

  const items = [];
  const allPortions = [];
  const comboExtras = {};
  for (const [i, d] of dishes.entries()) {
    const r = d?.type === 'bufe' ? bufeDish(d, index, combos) : d?.type === 'nikkei' ? nikkeiDish(d) : { ok: false, error: 'Plato desconocido.' };
    if (!r.ok) return r;
    if (r.portions) allPortions.push(...r.portions);
    for (const [id, q] of Object.entries(r.extras || {})) comboExtras[id] = (comboExtras[id] || 0) + q;
    items.push(...r.items.map((it) => ({ ...it, dish: i + 1 })));
  }

  const qtyMap = (obj, ok) => {
    const out = {};
    for (const [id, qty] of Object.entries(obj || {})) {
      if (!ok(id)) return null;
      if (!Number.isInteger(qty) || qty < 0 || qty > MAX_EXTRA_QTY) return null;
      if (qty > 0) out[id] = qty;
    }
    return out;
  };
  const extras = qtyMap(body.extras, (id) => index.items.get(id)?.kind === 'extra');
  const sides = qtyMap(body.sides, (id) => Object.hasOwn(SIDES, id));
  const drinks = qtyMap(body.drinks, (id) => Object.hasOwn(DRINKS, id));
  if (!extras || !sides || !drinks) return { ok: false, error: 'Producto o cantidad no válida.' };

  const want = { ...extras };
  for (const [id, q] of Object.entries(comboExtras)) want[id] = (want[id] || 0) + q;
  const err = checkStock(allPortions, want, index);
  if (err) return { ok: false, error: err };
  for (const [id, qty] of Object.entries(extras)) {
    const it = index.items.get(id);
    items.push({ type: 'extra', id, name: it.name, unitPrice: it.price, quantity: qty, dish: null });
  }
  for (const [id, qty] of Object.entries(sides)) items.push({ type: 'side', id, name: SIDES[id].name, unitPrice: SIDES[id].price, quantity: qty, dish: null });
  for (const [id, qty] of Object.entries(drinks)) items.push({ type: 'drink', id, name: DRINKS[id].name, unitPrice: DRINKS[id].price, quantity: qty, dish: null });
  if (!items.length) return { ok: false, error: 'Tu pedido está vacío.' };

  return finishOrder('pedido', c.customer, items, { dishCount: dishes.length });
}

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

  return { ok: true, customer: { name, phone, deliveryMode: mode, ...place, tipPct } };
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
function checkStock(portions, extras, index) {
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

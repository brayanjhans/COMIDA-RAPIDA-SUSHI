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

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Valida el pedido que envía el frontend y recalcula el total con los precios del servidor.
 * Devuelve { ok: true, order } o { ok: false, error }.
 */
export function validateOrder(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Pedido inválido.' };

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  if (!name || name.length > 80) return { ok: false, error: 'Please enter your name.' };
  if (!/^[0-9+()\-.\s]{6,25}$/.test(phone)) return { ok: false, error: 'Please enter a valid phone number.' };

  const mode = body.deliveryMode === 'delivery' ? 'delivery' : body.deliveryMode === 'pickup' ? 'pickup' : null;
  if (!mode) return { ok: false, error: 'Invalid fulfillment mode.' };
  if (!LOCATIONS[mode].includes(body.location)) return { ok: false, error: 'Invalid location.' };

  const tipPct = Number(body.tipPct) || 0;
  if (!ALLOWED_TIPS.includes(tipPct)) return { ok: false, error: 'Invalid tip.' };

  if (body.hasRice !== true) return { ok: false, error: 'Your bowl needs a rice base.' };

  const piles = Array.isArray(body.piles) ? body.piles : [];
  if (piles.length > MAX_PILES) return { ok: false, error: 'Too many toppings.' };
  if (!piles.every((id) => Object.hasOwn(INGREDIENTS, id))) return { ok: false, error: 'Unknown ingredient.' };

  const sauces = Array.isArray(body.sauces) ? [...new Set(body.sauces)] : [];
  if (!sauces.every((id) => Object.hasOwn(SAUCES, id))) return { ok: false, error: 'Unknown sauce.' };

  const sideId = body.sideId ?? null;
  if (sideId !== null && !Object.hasOwn(SIDES, sideId)) return { ok: false, error: 'Unknown side.' };

  const drinks = {};
  for (const [id, qty] of Object.entries(body.drinks || {})) {
    if (!Object.hasOwn(DRINKS, id)) return { ok: false, error: 'Unknown drink.' };
    if (!Number.isInteger(qty) || qty < 0 || qty > MAX_DRINK_QTY) return { ok: false, error: 'Invalid drink quantity.' };
    if (qty > 0) drinks[id] = qty;
  }

  // Líneas del pedido (se guardan en order_items)
  const items = [{ type: 'base', id: 'rice', name: 'Sushi rice', unitPrice: RICE_PRICE, quantity: 1 }];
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

  const subtotal = items.reduce((sum, it) => sum + it.unitPrice * it.quantity, 0);
  const deliveryFee = mode === 'delivery' ? DELIVERY_FEE : 0;
  const tip = round2(subtotal * (tipPct / 100));

  return {
    ok: true,
    order: {
      name,
      phone,
      deliveryMode: mode,
      location: body.location,
      piles,
      sauces,
      sideId,
      drinks,
      tipPct,
      items,
      subtotal: round2(subtotal),
      deliveryFee,
      tipAmount: tip,
      total: round2(subtotal + deliveryFee + tip),
    },
  };
}

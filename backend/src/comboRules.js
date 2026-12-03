// Menú del día y combos del Bufé: un plato armado (plato + porciones) con entradas o bebidas incluidas,
// a precio cerrado. El dueño los arma en el panel; el servidor revisa que el plato pedido sea igualito.

import { DAYS, limaClock } from './storeRules.js';

export const MAX_COMBOS = 12;
/** ¿Sale hoy? Sin días elegidos = todos los días (hora de Lima). */
export const comboToday = (c, now = new Date()) => !c.days?.length || c.days.includes(limaClock(now).day);
const MAX_COMBO_EXTRAS = 4;
const round2 = (n) => Math.round(n * 100) / 100;
const slug = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 30);

/** Precio normal de lo que trae el combo (para mostrar cuánto se ahorra). */
export function regularPrice(combo, index) {
  const plate = index.plates.get(combo.plateId);
  const sum = [...combo.portions, ...combo.extras].reduce((s, id) => s + (index.items.get(id)?.price || 0), 0);
  return round2((plate?.price || 0) + sum);
}

/** Revisa la lista que guarda el dueño. Devuelve { ok, value } o { ok: false, error }. */
export function normalizeCombos(list, index) {
  if (!Array.isArray(list)) return { ok: false, error: 'Lista de combos no válida.' };
  if (list.length > MAX_COMBOS) return { ok: false, error: `Máximo ${MAX_COMBOS} combos.` };
  const out = [];
  const ids = new Set();
  for (const raw of list) {
    const name = String(raw?.name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!name) return { ok: false, error: 'Cada combo necesita un nombre.' };
    let id = slug(raw.id) || slug(name);
    while (ids.has(id)) id = `${id}_2`.slice(-30);
    ids.add(id);
    const plate = index.plates.get(raw.plateId);
    if (!plate) return { ok: false, error: `${name}: elige el plato.` };
    const portions = Array.isArray(raw.portions) ? raw.portions.map(String) : [];
    if (!portions.length) return { ok: false, error: `${name}: elige al menos una porción.` };
    if (portions.length > plate.zones.length) return { ok: false, error: `${name}: el ${plate.name} solo tiene ${plate.zones.length} divisiones.` };
    if (!portions.every((p) => index.items.get(p)?.kind === 'porcion')) return { ok: false, error: `${name}: hay una porción que ya no está en la carta.` };
    const extras = Array.isArray(raw.extras) ? raw.extras.map(String) : [];
    if (extras.length > MAX_COMBO_EXTRAS) return { ok: false, error: `${name}: máximo ${MAX_COMBO_EXTRAS} entradas o bebidas.` };
    if (!extras.every((x) => index.items.get(x)?.kind === 'extra')) return { ok: false, error: `${name}: hay una entrada o bebida que ya no está en la carta.` };
    const price = round2(Number(raw.price));
    if (!(price > 0) || price > 500) return { ok: false, error: `${name}: pon un precio válido.` };
    const desc = String(raw.desc || '').trim().replace(/\s+/g, ' ').slice(0, 90);
    // Días en que sale (ej. el ají de gallina solo los lunes). Todos marcados = todos los días.
    let days = Array.isArray(raw.days) ? DAYS.filter((d) => raw.days.includes(d)) : [];
    if (Array.isArray(raw.days) && raw.days.length && !days.length) return { ok: false, error: `${name}: elige días válidos.` };
    if (days.length === DAYS.length) days = [];
    out.push({ id, name, desc, price, plateId: plate.id, portions, extras, active: raw.active !== false, days });
  }
  return { ok: true, value: out };
}

/** Combos que ve el cliente: activos, de hoy, con todo en la carta, y si alcanza el stock. */
export function publicCombos(combos, index, now = new Date()) {
  return (combos || [])
    .filter((c) => c.active && comboToday(c, now) && index.plates.has(c.plateId) && [...c.portions, ...c.extras].every((id) => index.items.has(id)))
    .map((c) => {
      const need = new Map();
      for (const id of [...c.portions, ...c.extras]) need.set(id, (need.get(id) || 0) + 1);
      const soldOut = [...need].some(([id, n]) => {
        const left = index.items.get(id).stockLeft;
        return left != null && left < n;
      });
      return { ...c, regular: regularPrice(c, index), soldOut };
    });
}

/** ¿El plato pedido es exactamente el combo? (las mismas porciones, en cualquier división) */
export function matchesCombo(combo, plateId, portionIds) {
  if (!combo || combo.plateId !== plateId || portionIds.length !== combo.portions.length) return false;
  const a = [...portionIds].sort();
  const b = [...combo.portions].sort();
  return a.every((x, i) => x === b[i]);
}

/** Para el panel: todos los combos, con su precio normal y si hay algo que ya no está en la carta. */
export function describeCombos(combos, index) {
  return (combos || []).map((c) => {
    const broken = !index.plates.has(c.plateId) || ![...c.portions, ...c.extras].every((id) => index.items.has(id));
    const pub = broken ? null : publicCombos([{ ...c, active: true, days: [] }], index)[0];
    return { ...c, days: c.days || [], today: comboToday(c), regular: pub ? pub.regular : null, soldOut: pub ? pub.soldOut : false, broken };
  });
}

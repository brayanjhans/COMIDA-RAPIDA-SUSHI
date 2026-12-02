// Lógica pura del Bufé criollo (sin DOM). La usa src/bufe.js y la prueban tests/bufeLogic.test.mjs.

export const round2 = (n) => Math.round(n * 100) / 100;

/** "S/ 14.00" */
export function formatSoles(n) {
  return `S/ ${Number(n || 0).toFixed(2)}`;
}

/** Precio corto para etiquetas: "S/ 14", "S/ 2.50" o "Gratis". */
export function shortSoles(n) {
  const v = Number(n || 0);
  if (v === 0) return 'Gratis';
  return Number.isInteger(v) ? `S/ ${v}` : `S/ ${v.toFixed(2)}`;
}

/** id -> producto (con su tipo: porcion | crema | extra) y id -> plato */
export function indexMenu(menu) {
  const items = new Map();
  for (const c of menu.categories) {
    for (const it of c.items) items.set(it.id, { ...it, kind: c.kind, categoryId: c.id });
  }
  const plates = new Map(menu.plates.map((p) => [p.id, p]));
  // Secciones "principales": sus porciones van a la división grande (fondos, marinos…)
  const mainCats = new Set(menu.categories.filter((c) => c.main).map((c) => c.id));
  return { items, plates, mainCats };
}

/** Subtotal: plato + una porción por división + cremas + extras por cantidad. */
export function calcSubtotal(state, idx) {
  let sum = 0;
  const plate = state.plateId ? idx.plates.get(state.plateId) : null;
  if (plate) sum += plate.price;
  for (const p of state.portions) sum += idx.items.get(p.itemId)?.price || 0;
  for (const c of state.cremas) sum += idx.items.get(c.id)?.price || 0;
  for (const [id, qty] of Object.entries(state.extras)) sum += (idx.items.get(id)?.price || 0) * qty;
  return round2(sum);
}

/** Total con delivery y propina, redondeado igual que el backend. */
export function calcTotal(state, idx, { deliveryFee = 0, includeDelivery = false, tipPct = 0 } = {}) {
  const subtotal = calcSubtotal(state, idx);
  const fee = includeDelivery && state.deliveryMode === 'delivery' ? deliveryFee : 0;
  const tip = round2(subtotal * (tipPct / 100));
  return round2(subtotal + fee + tip);
}

/**
 * División del plato bajo el punto (coordenadas normalizadas 0..1 de la imagen del plato).
 * Primero busca una división que contenga el punto (con un margen); si no, la más cercana
 * siempre que el punto esté sobre el plato. Devuelve -1 si cae fuera.
 */
export function zoneAt(plate, nx, ny) {
  if (!plate) return -1;
  let best = -1;
  let bestD = Infinity;
  plate.zones.forEach((z, i) => {
    const dx = (nx - z.x) / (z.w * 0.62);
    const dy = (ny - z.y) / (z.h * 0.62);
    const d = Math.hypot(dx, dy);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  if (bestD <= 1) return best;
  // Sobre el plato pero entre divisiones: la más cercana
  const onPlate = Math.hypot((nx - 0.5) / 0.47, (ny - 0.48) / 0.47) <= 1;
  return onPlate ? best : -1;
}

/** Primera división libre. Los fondos prefieren la división principal (la 0). */
export function firstFreeZone(plate, portions, preferMain = false) {
  if (!plate) return -1;
  const used = new Set(portions.map((p) => p.zone));
  if (preferMain && !used.has(0)) return 0;
  for (let i = 0; i < plate.zones.length; i++) {
    if (!used.has(i)) return i;
  }
  return -1;
}

/** Al cambiar de plato se conservan las porciones que caben; el resto se devuelve. */
export function remapPortions(portions, plate) {
  const n = plate ? plate.zones.length : 0;
  return {
    kept: portions.filter((p) => p.zone < n),
    dropped: portions.filter((p) => p.zone >= n),
  };
}

/** Pasos de la barra: plato, fondo, acompañamiento, cremas. */
export function computeSteps(state, idx) {
  const main = (p) => Boolean(idx.mainCats?.has(idx.items.get(p.itemId)?.categoryId));
  const hasPlate = Boolean(state.plateId);
  const hasFondo = state.portions.some(main);
  const hasSide = state.portions.some((p) => !main(p));
  const hasCrema = state.cremas.length > 0;
  const done = [hasPlate, hasFondo, hasSide, hasCrema];
  const current = done.findIndex((d) => !d);
  return { done, current, canServe: hasPlate && state.portions.length > 0 };
}

/** Plato sorpresa: un fondo en la división principal y acompañamientos en el resto. */
export function randomPlate(menu, rng = Math.random) {
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const hasStock = (it) => it.stockLeft == null || it.stockLeft > 0; // no sugerir lo que se acabó
  const byCat = (id) => (menu.categories.find((c) => c.id === id)?.items || []).filter(hasStock);
  const plate = pick(menu.plates);
  const porcion = menu.categories.filter((c) => c.kind === 'porcion');
  const mains = porcion.filter((c) => c.main).flatMap((c) => c.items).filter(hasStock);
  const sides = porcion.filter((c) => !c.main).flatMap((c) => c.items).filter(hasStock).sort(() => rng() - 0.5);
  const portions = [{ zone: 0, itemId: pick(mains.length ? mains : sides).id }];
  for (let z = 1; z < plate.zones.length && sides.length; z++) {
    portions.push({ zone: z, itemId: sides.shift().id });
  }
  const cremaItems = menu.categories.filter((c) => c.kind === 'crema').flatMap((c) => c.items);
  const crema = cremaItems.length ? pick(cremaItems) : null;
  const cremas = crema ? [{ id: crema.id }] : [];
  const drinks = byCat('gaseosas');
  const extras = drinks.length ? { [pick(drinks).id]: 1 } : {};
  return { plateId: plate.id, portions, cremas, extras };
}

// ------------------------------------------------------------
// Porciones del día (las define el dueño en el panel admin)
// ------------------------------------------------------------
/** Nivel de la bandeja según lo que queda: lleno, medio, poco o vacio. Sin límite = siempre llena. */
export function stockLevel(item, left = item?.stockLeft) {
  if (!item || item.stockTotal == null || left == null) return 'lleno';
  if (left <= 0) return 'vacio';
  const r = left / Math.max(1, item.stockTotal);
  return r > 0.6 ? 'lleno' : r > 0.3 ? 'medio' : 'poco';
}

/** Foto de la bandeja según su nivel (arroz.webp -> arroz_medio.webp). */
export function trayImage(item, left = item?.stockLeft) {
  const level = stockLevel(item, left);
  if (level === 'lleno' || !item.image) return item?.image;
  // Primero la foto que subió el dueño; si no hay, la que se generó sola
  if (item.levelImages?.[level]) return item.levelImages[level];
  if (!item.levels) return item.image;
  return item.image.replace(/\.webp$/i, `_${level}.webp`);
}

/** Lo que queda para este cliente: lo del día menos lo que ya tiene en su plato o caja. Infinity = sin límite. */
export function leftFor(item, state) {
  if (!item || item.stockLeft == null) return Infinity;
  const inPlate = state.portions.filter((p) => p.itemId === item.id).length;
  const inBox = state.extras[item.id] || 0;
  return Math.max(0, item.stockLeft - inPlate - inBox);
}

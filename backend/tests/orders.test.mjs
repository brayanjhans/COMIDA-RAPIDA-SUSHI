import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBufeOrder, validateOrder } from '../src/orders.js';
import { buildMenu, indexMenu } from '../src/catalogData.js';

const customer = {
  name: 'Ana',
  phone: '987 654 321',
  deliveryMode: 'pickup',
  location: 'Poke Pal — Miraflores (listo en 15 min)',
  tipPct: 0,
};

// ---------------- Nikkei (poke) ----------------
const base = {
  ...customer,
  hasRice: true,
  piles: ['salmon', 'avocado'],
  sauces: ['shoyu', 'shoyu'],
  sideId: 'miso',
  drinks: { yuzu: 2 },
};

test('Nikkei: recalcula el total en soles con precios del servidor', () => {
  const r = validateOrder(base);
  assert.equal(r.ok, true);
  // 18 + 8 + 3 + 7 + 8*2 = 52
  assert.equal(r.order.total, 52);
  assert.equal(r.order.kind, 'nikkei');
  assert.deepEqual(r.order.sauces, ['shoyu']);
});

test('Nikkei: genera las líneas del pedido para la base de datos', () => {
  const r = validateOrder({ ...base, piles: ['salmon', 'salmon', 'avocado'] });
  const salmon = r.order.items.find((it) => it.id === 'salmon');
  assert.equal(salmon.quantity, 2);
  assert.equal(salmon.name, 'Salmón');
  assert.equal(r.order.items[0].type, 'base');
  assert.equal(r.order.items.filter((it) => it.type === 'sauce').length, 1);
});

test('Nikkei: suma delivery y propina sobre el subtotal', () => {
  const r = validateOrder({ ...base, deliveryMode: 'delivery', location: 'Av. Larco 412, Dpto. 3B, Miraflores', tipPct: 10 });
  assert.equal(r.ok, true);
  assert.equal(r.order.total, 63.2); // 52 + 6 + 5.20
});

test('Nikkei: ignora precios enviados por el cliente', () => {
  const r = validateOrder({ ...base, total: 0.01, price: 0 });
  assert.equal(r.order.total, 52);
});

test('Nikkei: rechaza datos inválidos', () => {
  assert.equal(validateOrder({ ...base, name: '' }).ok, false);
  assert.equal(validateOrder({ ...base, phone: 'abc' }).ok, false);
  assert.equal(validateOrder({ ...base, piles: ['caviar'] }).ok, false);
  assert.equal(validateOrder({ ...base, tipPct: 99 }).ok, false);
  assert.equal(validateOrder({ ...base, location: 'Mi casa' }).ok, false);
  assert.equal(validateOrder({ ...base, drinks: { yuzu: -1 } }).ok, false);
  assert.equal(validateOrder({ ...base, hasRice: false }).ok, false);
});

// ---------------- Bufé criollo ----------------
const menu = buildMenu(
  [
    { id: 'fondos', name: 'Fondos', kind: 'porcion', main: 1, hot: 1 },
    { id: 'bases', name: 'Bases', kind: 'porcion' },
    { id: 'cremas', name: 'Cremas', kind: 'crema' },
    { id: 'gaseosas', name: 'Gaseosas', kind: 'extra' },
  ],
  [
    { id: 'lomo_saltado', category_id: 'fondos', name: 'Lomo saltado', price: '14.00' },
    { id: 'ceviche', category_id: 'fondos', name: 'Ceviche', price: '18.00', serve: 'esparcido', hot: 0 },
    { id: 'arroz_blanco', category_id: 'bases', name: 'Arroz blanco', price: '3.00' },
    { id: 'aji_amarillo', category_id: 'cremas', name: 'Ají amarillo', price: '0.00' },
    { id: 'inca_kola', category_id: 'gaseosas', name: 'Inca Kola', price: '3.50' },
  ],
  [{ id: 'plato_3', name: 'Plato de 3 divisiones', short_name: '3 div.', price: '0.00', zones: '[{},{},{}]' }],
);
const index = indexMenu(menu);

const bufe = {
  ...customer,
  kind: 'bufe',
  plateId: 'plato_3',
  portions: [
    { itemId: 'lomo_saltado', zone: 0 },
    { itemId: 'arroz_blanco', zone: 1 },
    { itemId: 'arroz_blanco', zone: 2 },
  ],
  cremas: ['aji_amarillo', 'aji_amarillo'],
  extras: { inca_kola: 2 },
};

test('Bufé: cobra por porción, cremas gratis y extras por cantidad', () => {
  const r = validateBufeOrder(bufe, index);
  assert.equal(r.ok, true);
  // 14 + 3*2 + 0 + 3.50*2 = 27
  assert.equal(r.order.total, 27);
  assert.equal(r.order.kind, 'bufe');
  const arroz = r.order.items.find((it) => it.id === 'arroz_blanco');
  assert.equal(arroz.quantity, 2);
  assert.equal(r.order.items.filter((it) => it.type === 'crema').length, 1);
  // la misma crema dos veces = una línea con 2 potecitos
  assert.equal(r.order.items.find((it) => it.type === 'crema').quantity, 2);
  assert.equal(r.order.items[0].type, 'plate');
});

test('Bufé: suma delivery y propina', () => {
  const r = validateBufeOrder({ ...bufe, deliveryMode: 'delivery', location: 'Calle Las Begonias 88, Of. 200, San Isidro', tipPct: 10 }, index);
  assert.equal(r.order.total, 35.7); // 27 + 6 + 2.70
});

test('Bufé: rechaza platos, divisiones y productos inválidos', () => {
  assert.equal(validateBufeOrder({ ...bufe, plateId: 'plato_9' }, index).ok, false);
  assert.equal(validateBufeOrder({ ...bufe, portions: [] }, index).ok, false);
  // misma división dos veces
  assert.equal(validateBufeOrder({ ...bufe, portions: [{ itemId: 'lomo_saltado', zone: 0 }, { itemId: 'arroz_blanco', zone: 0 }] }, index).ok, false);
  // división fuera del plato
  assert.equal(validateBufeOrder({ ...bufe, portions: [{ itemId: 'lomo_saltado', zone: 3 }] }, index).ok, false);
  // una gaseosa no puede ir dentro del plato
  assert.equal(validateBufeOrder({ ...bufe, portions: [{ itemId: 'inca_kola', zone: 0 }] }, index).ok, false);
  assert.equal(validateBufeOrder({ ...bufe, extras: { lomo_saltado: 1 } }, index).ok, false);
  assert.equal(validateBufeOrder({ ...bufe, extras: { inca_kola: 1.5 } }, index).ok, false);
  assert.equal(validateBufeOrder({ ...bufe, cremas: ['mostaza'] }, index).ok, false);
  // máximo 2 potecitos de la misma crema
  assert.equal(validateBufeOrder({ ...bufe, cremas: ['aji_amarillo', 'aji_amarillo', 'aji_amarillo'] }, index).ok, false);
});

test('Menú configurable: la categoría decide principal y caliente, el producto puede cambiarlo', () => {
  const fondos = menu.categories.find((c) => c.id === 'fondos');
  assert.equal(fondos.main, true);
  assert.equal(fondos.items.find((it) => it.id === 'lomo_saltado').hot, true);
  assert.equal(fondos.items.find((it) => it.id === 'ceviche').hot, false);
  assert.equal(fondos.items[0].serve, 'esparcido');
});

test('Bufé: no deja pedir más porciones de las que quedan', () => {
  const m = buildMenu(
    [{ id: 'fondos', name: 'Fondos', kind: 'porcion', main: 1 }, { id: 'bases', name: 'Bases', kind: 'porcion' }],
    [
      { id: 'lomo_saltado', category_id: 'fondos', name: 'Lomo saltado', price: '14.00', stock_total: 10, stock_left: 1 },
      { id: 'arroz_blanco', category_id: 'bases', name: 'Arroz blanco', price: '3.00', stock_total: 10, stock_left: 0 },
    ],
    [{ id: 'plato_3', name: 'Plato', short_name: '3', price: '0', zones: '[{},{},{}]' }],
  );
  const ix = indexMenu(m);
  assert.equal(m.categories[0].items[0].stockLeft, 1);
  const order = { ...customer, plateId: 'plato_3', cremas: [], extras: {} };
  assert.equal(validateBufeOrder({ ...order, portions: [{ itemId: 'lomo_saltado', zone: 0 }] }, ix).ok, true);
  const two = validateBufeOrder({ ...order, portions: [{ itemId: 'lomo_saltado', zone: 0 }, { itemId: 'lomo_saltado', zone: 1 }] }, ix);
  assert.equal(two.ok, false);
  assert.match(two.error, /Solo quedan 1/);
  assert.match(validateBufeOrder({ ...order, portions: [{ itemId: 'arroz_blanco', zone: 0 }] }, ix).error, /Se acabó/);
});

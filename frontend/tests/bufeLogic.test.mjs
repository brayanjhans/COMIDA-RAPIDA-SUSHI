import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calcSubtotal,
  calcTotal,
  computeSteps,
  firstFreeZone,
  indexMenu,
  randomPlate,
  remapPortions,
  shortSoles,
  zoneAt,
} from '../src/bufeLogic.js';

const menu = {
  categories: [
    { id: 'fondos', kind: 'porcion', main: true, items: [{ id: 'lomo', price: 14 }, { id: 'aji', price: 11 }] },
    { id: 'bases', kind: 'porcion', items: [{ id: 'arroz', price: 3 }] },
    { id: 'guarniciones', kind: 'porcion', items: [{ id: 'criolla', price: 2 }, { id: 'huevo', price: 2.5 }] },
    { id: 'cremas', kind: 'crema', items: [{ id: 'rocoto', price: 0 }] },
    { id: 'gaseosas', kind: 'extra', items: [{ id: 'inca', price: 3.5 }] },
  ],
  plates: [
    {
      id: 'p3',
      price: 0,
      zones: [
        { x: 0.5, y: 0.7, w: 0.6, h: 0.35 },
        { x: 0.3, y: 0.3, w: 0.3, h: 0.3 },
        { x: 0.7, y: 0.3, w: 0.3, h: 0.3 },
      ],
    },
    { id: 'p2', price: 1, zones: [{ x: 0.3, y: 0.5, w: 0.35, h: 0.7 }, { x: 0.7, y: 0.5, w: 0.35, h: 0.7 }] },
  ],
};
const idx = indexMenu(menu);
const base = {
  plateId: 'p3',
  portions: [{ zone: 0, itemId: 'lomo' }, { zone: 1, itemId: 'arroz' }, { zone: 2, itemId: 'arroz' }],
  cremas: [{ id: 'rocoto', nx: 0.5, ny: 0.5 }],
  extras: { inca: 2 },
  deliveryMode: 'delivery',
};

test('cobra por porción: plato + porciones + cremas + extras', () => {
  assert.equal(calcSubtotal(base, idx), 27); // 0 + 14 + 3 + 3 + 0 + 7
  assert.equal(calcTotal(base, idx, { deliveryFee: 6, includeDelivery: true }), 33);
  assert.equal(calcTotal(base, idx, { deliveryFee: 6, includeDelivery: true, tipPct: 10 }), 35.7);
});

test('zoneAt encuentra la división bajo el puntero y descarta fuera del plato', () => {
  const p = idx.plates.get('p3');
  assert.equal(zoneAt(p, 0.5, 0.72), 0);
  assert.equal(zoneAt(p, 0.31, 0.29), 1);
  assert.equal(zoneAt(p, 0.69, 0.33), 2);
  assert.equal(zoneAt(p, 0.5, 0.45), 0); // entre divisiones: la más cercana
  assert.equal(zoneAt(p, 0.02, 0.98), -1);
});

test('firstFreeZone da la principal a los fondos y llena el resto', () => {
  const p = idx.plates.get('p3');
  assert.equal(firstFreeZone(p, [], true), 0);
  assert.equal(firstFreeZone(p, [{ zone: 0 }], true), 1);
  assert.equal(firstFreeZone(p, [{ zone: 0 }, { zone: 1 }, { zone: 2 }]), -1);
});

test('al cambiar a un plato más chico se devuelven las porciones que no entran', () => {
  const r = remapPortions(base.portions, idx.plates.get('p2'));
  assert.equal(r.kept.length, 2);
  assert.deepEqual(r.dropped.map((p) => p.zone), [2]);
});

test('pasos de la barra y botón Servir', () => {
  const empty = { plateId: null, portions: [], cremas: [], extras: {} };
  assert.deepEqual(computeSteps(empty, idx), { done: [false, false, false, false], current: 0, canServe: false });
  const s = computeSteps({ ...empty, plateId: 'p3', portions: [{ zone: 0, itemId: 'lomo' }] }, idx);
  assert.deepEqual(s.done, [true, true, false, false]);
  assert.equal(s.canServe, true);
  assert.equal(computeSteps(base, idx).current, -1);
});

test('plato sorpresa válido: fondo en la principal y sin divisiones repetidas', () => {
  let seed = 0.3;
  const rng = () => ((seed = (seed * 9301 + 49297) % 233280), seed / 233280);
  for (let i = 0; i < 20; i++) {
    const r = randomPlate(menu, rng);
    const plate = idx.plates.get(r.plateId);
    assert.equal(idx.items.get(r.portions[0].itemId).categoryId, 'fondos');
    assert.equal(r.portions[0].zone, 0);
    assert.equal(new Set(r.portions.map((p) => p.zone)).size, r.portions.length);
    assert.ok(r.portions.length <= plate.zones.length);
  }
});

test('precios cortos en soles', () => {
  assert.equal(shortSoles(14), 'S/ 14');
  assert.equal(shortSoles(2.5), 'S/ 2.50');
  assert.equal(shortSoles(0), 'Gratis');
});

test('la bandeja se va vaciando según las porciones que quedan', async () => {
  const { stockLevel, trayImage, leftFor } = await import('../src/bufeLogic.js');
  const arroz = { id: 'arroz', image: '/img/arroz.webp', levels: true, stockTotal: 10, stockLeft: 10 };
  assert.equal(stockLevel({ ...arroz, stockTotal: null }), 'lleno'); // sin límite
  assert.equal(stockLevel(arroz), 'lleno');
  assert.equal(stockLevel(arroz, 5), 'medio');
  assert.equal(stockLevel(arroz, 2), 'poco');
  assert.equal(stockLevel(arroz, 0), 'vacio');
  assert.equal(trayImage(arroz, 2), '/img/arroz_poco.webp');
  assert.equal(trayImage({ ...arroz, levels: false }, 2), '/img/arroz.webp'); // sin fotos de niveles
  // La foto que subió el dueño gana; los niveles que no subió siguen siendo automáticos
  const conFoto = { ...arroz, levelImages: { vacio: '/up/arroz-vacio.webp' } };
  assert.equal(trayImage(conFoto, 0), '/up/arroz-vacio.webp');
  assert.equal(trayImage(conFoto, 5), '/img/arroz_medio.webp');
  assert.equal(trayImage({ ...conFoto, levels: false }, 0), '/up/arroz-vacio.webp');
  const st = { portions: [{ itemId: 'arroz' }, { itemId: 'arroz' }], extras: {} };
  assert.equal(leftFor(arroz, st), 8);
  assert.equal(leftFor({ ...arroz, stockLeft: null }, st), Infinity);
});

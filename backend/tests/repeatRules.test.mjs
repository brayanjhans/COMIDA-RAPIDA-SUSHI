import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanCart, rebuildCart } from '../src/repeatRules.js';
import { buildMenu, indexMenu } from '../src/catalogData.js';

const fresh = () =>
  indexMenu(
    buildMenu(
      [
        { id: 'fondos', name: 'Fondos', kind: 'porcion', main: 1, hot: 1 },
        { id: 'bases', name: 'Bases', kind: 'porcion' },
        { id: 'cremas', name: 'Cremas', kind: 'crema' },
        { id: 'bebidas', name: 'Refrescos', kind: 'extra' },
      ],
      [
        { id: 'lomo_saltado', category_id: 'fondos', name: 'Lomo saltado', price: '14.00' },
        { id: 'arroz_blanco', category_id: 'bases', name: 'Arroz blanco', price: '3.00' },
        { id: 'aji_amarillo', category_id: 'cremas', name: 'Ají amarillo', price: '0.00' },
        { id: 'chicha_vaso', category_id: 'bebidas', name: 'Chicha morada (vaso)', price: '4.00' },
      ],
      [{ id: 'plato_3', name: 'Plato de 3 divisiones', short_name: '3 div.', price: '0.00', zones: '[{},{},{}]' }],
    ),
  );
const plato = {
  type: 'bufe',
  data: { plateId: 'plato_3', portions: [{ itemId: 'lomo_saltado', zone: 0 }, { itemId: 'arroz_blanco', zone: 1 }], cremas: [{ id: 'aji_amarillo' }], deco: ['perejil'], note: 'Sin cebolla' },
  sub: 'Plato de 3 divisiones',
  lines: ['Lomo saltado · Arroz blanco', '📝 Sin cebolla'],
  price: 1, // precio viejo: se recalcula
};
const bowl = { type: 'nikkei', data: { hasRice: true, piles: [{ id: 'salmon' }], sauces: [{ id: 'shoyu' }], sideId: null, deco: [] }, sub: 'Tu bowl', lines: ['Salmón'], price: 1 };

test('Pedir de nuevo: guarda una copia limpia y recalcula precios con la carta de hoy', () => {
  const json = cleanCart({ dishes: [plato, bowl], loose: [{ src: 'bufe', kind: 'extra', id: 'chicha_vaso', qty: 2, name: 'x', price: 99 }], hack: 1 });
  const r = rebuildCart(json, fresh());
  assert.equal(r.dishes.length, 2);
  assert.equal(r.skipped.length, 0);
  const index = fresh();
  const expected = index.plates.get('plato_3').price + index.items.get('lomo_saltado').price + index.items.get('arroz_blanco').price + index.items.get('aji_amarillo').price;
  assert.equal(r.dishes[0].price, expected);
  assert.equal(r.dishes[0].data.note, 'Sin cebolla');
  assert.deepEqual(r.loose[0], { src: 'bufe', kind: 'extra', id: 'chicha_vaso', qty: 2, name: 'Chicha morada (vaso)', price: index.items.get('chicha_vaso').price });
});

test('Pedir de nuevo: deja fuera lo que ya no está o se acabó', () => {
  const index = fresh();
  index.items.get('lomo_saltado').stockLeft = 0;
  index.items.get('chicha_vaso').stockLeft = 1;
  const json = cleanCart({ dishes: [plato, bowl], loose: [{ src: 'bufe', kind: 'extra', id: 'chicha_vaso', qty: 3 }, { src: 'bufe', kind: 'extra', id: 'no_existe', qty: 1 }] });
  const r = rebuildCart(json, index);
  assert.deepEqual(r.dishes.map((d) => d.type), ['nikkei']);
  assert.match(r.skipped[0], /Plato 1.*Lomo saltado/);
  assert.equal(r.loose[0].qty, 1);
  assert.equal(r.skipped.length, 3);
});

test('Pedir de nuevo: si el menú del día ya no está, el plato se cobra por porción', () => {
  const combo = { ...plato, data: { ...plato.data, comboId: 'menu_viejo' }, sub: 'Menú del día', lines: ['Incluye Ceviche', 'Lomo saltado'] };
  const r = rebuildCart(cleanCart({ dishes: [combo] }), fresh(), []);
  assert.equal(r.dishes.length, 1);
  assert.equal(r.dishes[0].data.comboId, null);
  assert.equal(r.dishes[0].sub, 'Plato de 3 divisiones');
  assert.deepEqual(r.dishes[0].lines, ['Lomo saltado']);
  assert.equal(r.changed.length, 1);
});

test('Pedir de nuevo: no guarda copias vacías ni demasiado grandes', () => {
  assert.equal(cleanCart(null), null);
  assert.equal(cleanCart({ dishes: [], loose: [] }), null);
  assert.equal(cleanCart({ dishes: [{ ...plato, data: { ...plato.data, junk: 'x'.repeat(50_000) } }] }), null);
});

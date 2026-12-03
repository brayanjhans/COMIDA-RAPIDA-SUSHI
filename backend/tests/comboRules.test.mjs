import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMenu, indexMenu } from '../src/catalogData.js';
import { describeCombos, matchesCombo, normalizeCombos, publicCombos } from '../src/comboRules.js';

const index = indexMenu(
  buildMenu(
    [
      { id: 'fondos', name: 'Fondos', kind: 'porcion', main: 1 },
      { id: 'gaseosas', name: 'Gaseosas', kind: 'extra' },
    ],
    [
      { id: 'lomo', category_id: 'fondos', name: 'Lomo', price: '14.00', stock_total: 10, stock_left: 0 },
      { id: 'arroz', category_id: 'fondos', name: 'Arroz', price: '3.00' },
      { id: 'kola', category_id: 'gaseosas', name: 'Kola', price: '3.50' },
    ],
    [{ id: 'p2', name: 'Plato de 2', short_name: '2', price: '0', zones: '[{},{}]' }],
  ),
);
const ok = { name: ' Menú  del día ', price: '15', plateId: 'p2', portions: ['lomo', 'arroz'], extras: ['kola'] };

test('normalizeCombos limpia y valida lo que guarda el dueño', () => {
  const r = normalizeCombos([ok, { ...ok, name: 'Menú del día' }], index);
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.value.map((c) => [c.id, c.name, c.price, c.active]), [['menu_del_dia', 'Menú del día', 15, true], ['menu_del_dia_2', 'Menú del día', 15, true]]);
  assert.match(normalizeCombos([{ ...ok, portions: ['lomo', 'arroz', 'lomo'] }], index).error, /solo tiene 2/);
  assert.match(normalizeCombos([{ ...ok, extras: ['lomo'] }], index).error, /entrada o bebida/);
  assert.match(normalizeCombos([{ ...ok, price: 0 }], index).error, /precio/);
  assert.match(normalizeCombos([{ ...ok, name: '' }], index).error, /nombre/);
});

test('publicCombos: precio normal, agotado y combos rotos fuera', () => {
  const [c] = normalizeCombos([ok], index).value;
  const [pub] = publicCombos([c], index);
  assert.equal(pub.regular, 20.5);
  assert.equal(pub.soldOut, true); // no queda lomo
  assert.equal(publicCombos([{ ...c, extras: ['nada'] }], index).length, 0);
  assert.equal(describeCombos([{ ...c, extras: ['nada'] }], index)[0].broken, true);
});

test('matchesCombo: mismas porciones en cualquier orden', () => {
  const c = { plateId: 'p2', portions: ['lomo', 'arroz'] };
  assert.equal(matchesCombo(c, 'p2', ['arroz', 'lomo']), true);
  assert.equal(matchesCombo(c, 'p2', ['arroz', 'arroz']), false);
  assert.equal(matchesCombo(c, 'p3', ['arroz', 'lomo']), false);
});

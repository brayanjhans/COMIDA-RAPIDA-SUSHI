import test from 'node:test';
import assert from 'node:assert/strict';
import { validateOrder } from '../src/orders.js';

const base = {
  name: 'Ana',
  phone: '555 123 4567',
  deliveryMode: 'pickup',
  location: 'Poke Pal — Harbor St (Ready in 15 min)',
  tipPct: 0,
  hasRice: true,
  piles: ['salmon', 'avocado'],
  sauces: ['shoyu', 'shoyu'],
  sideId: 'miso',
  drinks: { yuzu: 2 },
};

test('recalcula el total con precios del servidor', () => {
  const r = validateOrder(base);
  assert.equal(r.ok, true);
  // 8 + 3 + 1 + 2.5 + 3*2 = 20.5
  assert.equal(r.order.total, 20.5);
  assert.deepEqual(r.order.sauces, ['shoyu']);
});

test('genera las líneas del pedido para la base de datos', () => {
  const r = validateOrder({ ...base, piles: ['salmon', 'salmon', 'avocado'] });
  const salmon = r.order.items.find((it) => it.id === 'salmon');
  assert.equal(salmon.quantity, 2);
  assert.equal(r.order.items[0].type, 'base');
  assert.equal(r.order.items.filter((it) => it.type === 'sauce').length, 1);
});

test('suma delivery y propina sobre el subtotal', () => {
  const r = validateOrder({ ...base, deliveryMode: 'delivery', location: '412 Coral Ave, Apt 3B', tipPct: 10 });
  assert.equal(r.ok, true);
  assert.equal(r.order.total, 26.55); // 20.5 + 4 + 2.05
});

test('ignora precios enviados por el cliente', () => {
  const r = validateOrder({ ...base, total: 0.01, price: 0 });
  assert.equal(r.order.total, 20.5);
});

test('rechaza datos inválidos', () => {
  assert.equal(validateOrder({ ...base, name: '' }).ok, false);
  assert.equal(validateOrder({ ...base, phone: 'abc' }).ok, false);
  assert.equal(validateOrder({ ...base, piles: ['caviar'] }).ok, false);
  assert.equal(validateOrder({ ...base, tipPct: 99 }).ok, false);
  assert.equal(validateOrder({ ...base, location: 'Mi casa' }).ok, false);
  assert.equal(validateOrder({ ...base, drinks: { yuzu: -1 } }).ok, false);
  assert.equal(validateOrder({ ...base, hasRice: false }).ok, false);
});

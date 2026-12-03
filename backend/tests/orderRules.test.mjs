import test from 'node:test';
import assert from 'node:assert/strict';
import { canMove, dayRange, summarize } from '../src/orderRules.js';

test('los pedidos avanzan paso a paso y se puede deshacer un paso', () => {
  assert.ok(canMove('pending', 'preparing'));
  assert.ok(canMove('preparing', 'ready'));
  assert.ok(canMove('ready', 'delivered'));
  assert.ok(canMove('ready', 'preparing')); // deshacer
  assert.ok(canMove('delivered', 'ready')); // deshacer
  assert.ok(!canMove('pending', 'delivered')); // no se salta pasos
  assert.ok(!canMove('delivered', 'cancelled')); // ya entregado
  assert.ok(!canMove('cancelled', 'pending')); // cancelado es final
  assert.ok(!canMove('pending', 'nada'));
});

test('dayRange da el día completo y rechaza fechas inválidas', () => {
  const r = dayRange('2026-12-03');
  assert.equal(r.start.getDate(), 3);
  assert.equal(r.end.getDate(), 4);
  assert.equal(dayRange('2026-12-31').end.getFullYear(), 2027);
  assert.equal(dayRange('2026-02-31'), null);
  assert.equal(dayRange('hoy'), null);
  assert.equal(dayRange(undefined), null);
});

test('el resumen no cuenta las ventas canceladas', () => {
  const s = summarize([
    { status: 'pending', total: 20 },
    { status: 'ready', total: 10.5 },
    { status: 'delivered', total: 30 },
    { status: 'cancelled', total: 99 },
  ]);
  assert.equal(s.count, 4);
  assert.equal(s.active, 2);
  assert.equal(s.sales, 60.5);
  assert.equal(s.avgTicket, 20.17);
  assert.equal(s.byStatus.cancelled, 1);
  assert.deepEqual(summarize([]).avgTicket, 0);
});

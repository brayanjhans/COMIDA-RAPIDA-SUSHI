import test from 'node:test';
import assert from 'node:assert/strict';
import { maxRedeem, pointsFor, redeem } from '../src/loyaltyRules.js';
import { DEFAULT_HOURS, normalizeStockReset, resetDayAfterSave, stockResetDue } from '../src/storeRules.js';

test('Puntos: 1 por cada sol de comida pagada (sin delivery, propina ni descuentos)', () => {
  assert.equal(pointsFor({ subtotal: 45.9, discount: 0 }), 45);
  assert.equal(pointsFor({ subtotal: 45.9, discount: 5, pointsValue: 10 }), 30);
  assert.equal(pointsFor({ subtotal: 10, discount: 0, pointsValue: 10 }), 0);
});

test('Puntos: se canjean de 100 en 100 sin pasar el pedido ni el saldo', () => {
  assert.equal(maxRedeem(250, 100), 200);
  assert.equal(maxRedeem(500, 25), 200); // pedido de S/ 25: máximo S/ 20
  assert.equal(maxRedeem(99, 100), 0);
  assert.deepEqual(redeem(200, 250, 40), { ok: true, points: 200, value: 20 });
  assert.equal(redeem(150, 250, 40).ok, false);
  assert.equal(redeem(300, 250, 40).ok, false);
  assert.equal(redeem(300, 900, 25).ok, false);
  assert.deepEqual(redeem(0, 0, 10), { ok: true, points: 0, value: 0 });
  assert.equal(redeem(-100, 900, 100).ok, false);
});

test('Llenar bandejas: una vez al día desde la hora elegida (hora de Lima)', () => {
  const s = { hours: DEFAULT_HOURS, stockReset: { on: true, time: '10:30' } };
  const before = new Date('2026-12-03T15:00:00Z'); // 10:00 Lima
  const after = new Date('2026-12-03T15:45:00Z'); // 10:45 Lima
  assert.equal(stockResetDue(s, before), false);
  assert.equal(stockResetDue(s, after), true);
  assert.equal(stockResetDue({ ...s, stockResetDay: '2026-12-03' }, after), false);
  assert.equal(stockResetDue({ ...s, stockResetDay: '2026-12-02' }, after), true);
  assert.equal(stockResetDue({ ...s, stockReset: { on: false, time: '10:30' } }, after), false);
  // Activado en plena atención: la primera vez es mañana
  assert.equal(resetDayAfterSave({ on: true, time: '10:30' }, after), '2026-12-03');
  assert.equal(resetDayAfterSave({ on: true, time: '10:30' }, before), null);
  assert.equal(normalizeStockReset({ on: 1, time: '9:30' }).ok, false);
  assert.deepEqual(normalizeStockReset({ on: 1, time: '09:30' }).value, { on: true, time: '09:30' });
});

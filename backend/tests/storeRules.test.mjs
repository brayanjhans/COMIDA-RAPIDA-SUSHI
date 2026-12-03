import { test } from 'node:test';
import assert from 'node:assert/strict';
import { couponDiscount, DEFAULT_HOURS, normalizeCoupon, normalizeHours, normalizeRating, storeStatus } from '../src/storeRules.js';

// Lima es UTC-5 (sin horario de verano)
const lima = (iso) => new Date(`${iso}-05:00`);

test('horario: abierto, cerrado y próxima apertura', () => {
  const s = { hours: DEFAULT_HOURS }; // 11:00–22:00 todos los días
  assert.equal(storeStatus(s, lima('2026-12-03T12:00:00')).open, true); // jueves 12:00
  const night = storeStatus(s, lima('2026-12-03T23:30:00'));
  assert.equal(night.open, false);
  assert.equal(night.nextOpen, 'mañana a las 11:00');
  assert.equal(storeStatus(s, lima('2026-12-03T08:00:00')).nextOpen, 'hoy a las 11:00');
});

test('horario que pasa la medianoche y día cerrado', () => {
  const hours = { ...DEFAULT_HOURS, vie: { open: '18:00', close: '02:00', closed: false }, sab: { open: '11:00', close: '22:00', closed: true } };
  assert.equal(storeStatus({ hours }, lima('2026-12-04T23:00:00')).open, true); // viernes 23:00
  assert.equal(storeStatus({ hours }, lima('2026-12-05T01:30:00')).open, true); // sábado 01:30, sigue lo del viernes
  const sat = storeStatus({ hours }, lima('2026-12-05T12:00:00'));
  assert.equal(sat.open, false);
  assert.equal(sat.nextOpen, 'mañana a las 11:00'); // domingo
});

test('pausa manda sobre el horario', () => {
  const st = storeStatus({ hours: DEFAULT_HOURS, paused: true, pauseMessage: 'Volvemos 3pm' }, lima('2026-12-03T12:00:00'));
  assert.deepEqual([st.open, st.reason, st.message], [false, 'paused', 'Volvemos 3pm']);
});

test('normalizeHours valida formato', () => {
  assert.equal(normalizeHours({ ...DEFAULT_HOURS, lun: { open: '9:00', close: '18:00' } }).ok, false);
  assert.equal(normalizeHours({ ...DEFAULT_HOURS, lun: { closed: true } }).ok, true);
});

test('cupones: porcentaje, monto, mínimo, agotado y vencido', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const pct = { code: 'HOLA10', kind: 'pct', value: 10, minSubtotal: 0, maxUses: null, uses: 0, active: true };
  assert.deepEqual(couponDiscount(pct, 45, now), { ok: true, discount: 4.5, label: '10% de descuento' });
  const amt = { ...pct, kind: 'amount', value: 20 };
  assert.equal(couponDiscount(amt, 15, now).discount, 15); // nunca más que el subtotal
  assert.equal(couponDiscount({ ...pct, minSubtotal: 50 }, 45, now).ok, false);
  assert.equal(couponDiscount({ ...pct, maxUses: 3, uses: 3 }, 45, now).error, 'Ese cupón ya se agotó.');
  assert.equal(couponDiscount({ ...pct, expiresAt: '2026-12-01T00:00:00Z' }, 45, now).error, 'Ese cupón ya venció.');
  assert.equal(couponDiscount(null, 45, now).ok, false);
});

test('normalizeCoupon y normalizeRating', () => {
  assert.equal(normalizeCoupon({ code: ' primera 10 ', kind: 'pct', value: 10 }).value.code, 'PRIMERA10');
  assert.equal(normalizeCoupon({ code: 'X', value: 10 }).ok, false);
  assert.equal(normalizeCoupon({ code: 'MUCHO', kind: 'pct', value: 95 }).ok, false);
  assert.deepEqual(normalizeRating({ stars: 5, comment: '  muy   rico ' }).value, { stars: 5, comment: 'muy rico' });
  assert.equal(normalizeRating({ stars: 0 }).ok, false);
});

// ---------------- Pedidos programados ----------------
import { checkSchedule, scheduleSlots, DEFAULT_HOURS as H } from '../src/storeRules.js';
test('Programar: horas de hoy desde 45 min después, cada 15 min, hasta antes de cerrar', () => {
  const now = new Date('2026-12-03T17:07:00Z'); // 12:07 en Lima
  const slots = scheduleSlots({ hours: H }, now);
  assert.equal(slots[0], '13:00');
  assert.equal(slots.at(-1), '21:45');
  assert.deepEqual(scheduleSlots({ hours: H, paused: true }, now), []);
  // Antes de abrir (8:00) se puede programar para cuando abramos
  assert.equal(scheduleSlots({ hours: H }, new Date('2026-12-03T13:00:00Z'))[0], '11:00');
  // Ya cerró: nada más hoy
  assert.deepEqual(scheduleSlots({ hours: H }, new Date('2026-12-04T03:30:00Z')), []);
});
test('Programar: valida la hora elegida y la guarda en hora de Lima', () => {
  const now = new Date('2026-12-03T17:07:00Z');
  const ok = checkSchedule({ hours: H }, '13:30', now);
  assert.equal(ok.ok, true);
  assert.equal(ok.at.toISOString(), '2026-12-03T18:30:00.000Z');
  assert.equal(checkSchedule({ hours: H }, '12:30', now).ok, false);
  assert.equal(checkSchedule({ hours: H }, '25:00', now).ok, false);
});

// ---------------- Opiniones en la tienda ----------------
import { shortName } from '../src/storeRules.js';
test('Opiniones: en la tienda solo el nombre y la inicial del apellido', () => {
  assert.equal(shortName('rosa quispe huamán'), 'Rosa Q.');
  assert.equal(shortName('  Brayan  '), 'Brayan');
  assert.equal(shortName(''), 'Cliente');
});

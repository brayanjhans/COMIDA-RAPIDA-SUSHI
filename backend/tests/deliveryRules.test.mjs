import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, validateDelivery } from '../src/deliveryRules.js';

const stores = [{ name: 'A', lat: -12.12, lng: -77.03 }];

test('la dirección escrita es obligatoria y el mapa opcional', () => {
  assert.equal(validateDelivery({ location: '' }, { stores }).ok, false);
  const r = validateDelivery({ location: '  Av. Larco   412,  Miraflores ', addressRef: 'Puerta verde' }, { stores });
  assert.deepEqual(r, { ok: true, value: { location: 'Av. Larco 412, Miraflores', addressRef: 'Puerta verde', lat: null, lng: null } });
  assert.equal(validateDelivery({ location: 'x'.repeat(151) }, { stores }).ok, false);
});

test('la ubicación del mapa se valida y debe estar en la zona de reparto', () => {
  const ok = validateDelivery({ location: 'Calle Uno 123', lat: -12.1301234567, lng: '-77.0312' }, { stores, radiusKm: 10 });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.lat, -12.130123);
  assert.equal(validateDelivery({ location: 'Calle Uno 123', lat: 'abc', lng: 1 }, { stores }).ok, false);
  const far = validateDelivery({ location: 'Huacho centro', lat: -11.1, lng: -77.6 }, { stores, radiusKm: 10 });
  assert.equal(far.ok, false);
  assert.match(far.error, /km/);
});

test('distancia aproximada entre dos puntos de Lima', () => {
  const km = distanceKm({ lat: -12.121948, lng: -77.029651 }, { lat: -12.097573, lng: -77.036391 });
  assert.ok(km > 2.5 && km < 3.0, km);
});

test('tiempo de cocina según el local y hora estimada de listo', async () => {
  const { prepMinutes, readyAt } = await import('../src/deliveryRules.js');
  assert.equal(prepMinutes('Poke Pal — San Isidro (listo en 20 min)'), 20);
  assert.equal(prepMinutes('Av. Pardo 610'), 15);
  const now = Date.parse('2026-12-03T12:00:00Z');
  assert.equal(readyAt('2026-12-03T11:50:00Z', 'x (listo en 15 min)', now).toISOString(), '2026-12-03T12:05:00.000Z');
  // ya pasó el tiempo: siempre se promete un poco más, nunca una hora pasada
  assert.equal(readyAt('2026-12-03T11:00:00Z', 'x', now).toISOString(), '2026-12-03T12:02:00.000Z');
});

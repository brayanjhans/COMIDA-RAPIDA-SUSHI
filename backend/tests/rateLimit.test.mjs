import test from 'node:test';
import assert from 'node:assert/strict';
import { limiter, lockout, waitText } from '../src/rateLimit.js';

test('limiter: máximo por ventana y se reinicia al pasar el tiempo', () => {
  const l = limiter({ max: 3, windowMs: 1000 });
  assert.deepEqual([1, 2, 3, 4].map(() => l.hit('ip', 0).ok), [true, true, true, false]);
  assert.equal(l.hit('otra', 0).ok, true); // cada IP cuenta aparte
  assert.equal(l.check('ip', 500).ok, false);
  assert.equal(l.hit('ip', 1001).ok, true);
});
test('limiter: check no suma intentos', () => {
  const l = limiter({ max: 2, windowMs: 1000 });
  l.check('ip', 0);
  l.check('ip', 0);
  assert.equal(l.check('ip', 0).ok, true);
  l.hit('ip', 0);
  l.hit('ip', 0);
  assert.equal(l.check('ip', 0).ok, false);
});
test('lockout: el bloqueo crece con cada fallo y un acierto lo borra', () => {
  const k = lockout({ free: 2, baseMs: 60_000, capMs: 5 * 60_000 });
  assert.equal(k.fail('ip', 0), null); // 1er fallo: libre
  assert.equal(k.fail('ip', 0), 60); // 2º: 1 min
  assert.equal(k.blocked('ip', 30_000), 30);
  assert.equal(k.fail('ip', 60_000), 120); // 3º: 2 min
  assert.equal(k.fail('ip', 180_000), 240); // 4º: 4 min
  assert.equal(k.fail('ip', 420_000), 300); // tope: 5 min
  k.success('ip');
  assert.equal(k.blocked('ip', 420_000), null);
});
test('waitText', () => {
  assert.equal(waitText(30), 'Espera un minuto.');
  assert.equal(waitText(300), 'Espera 5 minutos.');
});

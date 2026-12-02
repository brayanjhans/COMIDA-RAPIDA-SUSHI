import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, validateRegistration, verifyPassword } from '../src/accountRules.js';

test('la contraseña se guarda con hash y se verifica', async () => {
  const h = await hashPassword('secreto123');
  assert.match(h, /^scrypt\$/);
  assert.ok(!h.includes('secreto123'));
  assert.equal(await verifyPassword('secreto123', h), true);
  assert.equal(await verifyPassword('otra', h), false);
  assert.equal(await verifyPassword('x', 'basura'), false);
});

test('valida el registro y reserva el usuario del dueño', () => {
  const ok = validateRegistration({ username: ' Rosa_Q ', password: '123456', name: 'Rosa', phone: '987 654 321' });
  assert.equal(ok.value.username, 'rosa_q');
  assert.equal(validateRegistration({ username: 'ro', password: '123456', name: 'Rosa', phone: '987654321' }).field, 'username');
  assert.equal(validateRegistration({ username: 'admin', password: '123456', name: 'Rosa', phone: '987654321' }).field, 'username');
  assert.equal(validateRegistration({ username: 'rosa', password: '123', name: 'Rosa', phone: '987654321' }).field, 'password');
  assert.equal(validateRegistration({ username: 'rosa', password: '123456', name: 'Rosa', phone: 'abc' }).field, 'phone');
});

// Reglas puras de las cuentas (sin base de datos): hash de contraseñas y validación del registro.
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
const KEY_LEN = 64;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEY_LEN);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [algo, saltB64, keyB64] = String(stored).split('$');
  if (algo !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length);
  return timingSafeEqual(key, expected);
}

// ------------------------------------------------------------
// Validación
// ------------------------------------------------------------
const USER_RE = /^[a-z0-9_.]{3,30}$/;
const PHONE_RE = /^[0-9+()\-.\s]{6,25}$/;

export function validateRegistration(body = {}, adminUser = 'admin') {
  const username = String(body.username ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  const name = String(body.name ?? '').trim();
  const phone = String(body.phone ?? '').trim();
  if (!USER_RE.test(username)) return { error: 'El usuario debe tener de 3 a 30 letras, números, punto o guion bajo (sin espacios).', field: 'username' };
  if (username === adminUser) return { error: 'Ese usuario no está disponible.', field: 'username' };
  if (password.length < 6 || password.length > 100) return { error: 'La contraseña debe tener al menos 6 caracteres.', field: 'password' };
  if (name.length < 2 || name.length > 80) return { error: 'Escribe tu nombre.', field: 'name' };
  if (!PHONE_RE.test(phone)) return { error: 'Escribe un celular válido.', field: 'phone' };
  return { value: { username, password, name, phone } };
}


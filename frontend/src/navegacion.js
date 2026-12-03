// Bufé y Nikkei son dos páginas de la misma tienda. Si el cliente ya pasó la portada en esta visita,
// la otra página abre directo (sin la caja cerrada) y el cambio entre páginas se ve como una transición.
const KEY = 'pp_dentro';

export function enteredBefore() {
  try {
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function markEntered() {
  try {
    sessionStorage.setItem(KEY, '1');
  } catch {
    /* modo privado sin almacenamiento */
  }
}

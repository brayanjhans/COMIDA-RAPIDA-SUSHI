// Estado de la tienda (abierta, cerrada o en pausa), formas de pago y locales.
// Lo usan el checkout y el aviso de la página. Se actualiza cada minuto.
const listeners = new Set();
let store = null;
let api = '/api';
let timer = null;

export const getStore = () => store;
export function onStoreChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function refreshStore() {
  try {
    const r = await fetch(`${api}/store`, { cache: 'no-store' });
    if (!r.ok) throw new Error();
    store = await r.json();
    listeners.forEach((fn) => fn(store));
    paintBanner();
  } catch {
    /* sin conexión: se reintenta en el siguiente ciclo */
  }
  return store;
}

// Aviso arriba de la página cuando no se reciben pedidos
function paintBanner() {
  let el = document.getElementById('store-banner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'store-banner';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  const closed = store && !store.open;
  el.hidden = !closed;
  document.body.classList.toggle('store-closed', Boolean(closed));
  if (closed) {
    el.innerHTML = `<span class="sb-dot" aria-hidden="true"></span><strong>${store.reason === 'paused' ? 'Pedidos en pausa' : 'Cerrado'}</strong><span>${store.message.replace(/</g, '&lt;')}</span><small>Puedes armar tu pedido y lo envías cuando abramos.</small>`;
  }
}

export function initTienda({ apiBase = '/api' } = {}) {
  api = apiBase;
  clearInterval(timer);
  timer = setInterval(() => !document.hidden && refreshStore(), 60_000);
  document.addEventListener('visibilitychange', () => !document.hidden && refreshStore());
  return refreshStore();
}

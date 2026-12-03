// Cuenta del cliente: ícono de usuario, iniciar sesión / crear cuenta y "Mis pedidos".
// Si entra el usuario del dueño, se guarda el token del panel y se va a /admin.html.
import { openTracker, statusLabel } from './seguimiento.js';
import { getStore } from './tienda.js';

const TOKEN_KEY = 'pp_cliente';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const soles = (n) => `S/ ${Number(n).toFixed(2)}`;
const STATUS = { pending: 'Recibido', preparing: 'Preparando', ready: 'Listo', delivered: 'Entregado', cancelled: 'Cancelado' };

let api = '/api';
let token = localStorage.getItem(TOKEN_KEY) || '';
let user = null;
let mode = 'login';
let resetToken = ''; // enlace #clave=... que manda el local para cambiar la contraseña
const listeners = [];
let lastFocus = null;

const el = {};

export const getUser = () => user;
export const authHeaders = () => (token && user ? { Authorization: `Bearer ${token}` } : {});
export const onUserChange = (fn) => listeners.push(fn);
const emit = (reason) => {
  paintButton();
  listeners.forEach((fn) => fn(user, reason));
};

function paintButton() {
  const first = user?.name?.trim().split(/\s+/)[0] || '';
  el.btn.classList.toggle('logged', !!user);
  el.btnName.textContent = user ? first : 'Ingresar';
  el.btn.setAttribute('aria-label', user ? `Mi cuenta: ${user.name}` : 'Mi cuenta: iniciar sesión o crear cuenta');
  const ava = el.btn.querySelector('.user-ava');
  ava.dataset.initial = user ? first.charAt(0).toUpperCase() : '';
}

function setMode(next) {
  mode = next;
  const reg = mode === 'register';
  const reset = mode === 'reset';
  el.tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.mode === mode)));
  el.tabs[0].parentElement.hidden = reset;
  el.form.classList.toggle('is-register', reg);
  el.form.classList.toggle('is-reset', reset);
  el.form.classList.toggle('is-login', mode === 'login');
  $('#acct-forgot-msg').hidden = true;
  el.title.textContent = reset ? 'Crea tu nueva contraseña' : reg ? 'Crea tu cuenta' : '¡Hola de nuevo!';
  el.sub.textContent = reset
    ? 'Mínimo 6 caracteres. Toca “Ver” para revisarla. Al guardar, entras directo.'
    : reg
      ? 'Solo una vez: después tus pedidos salen en segundos.'
      : 'Entra y tus datos se llenan solos al pagar.';
  el.submit.textContent = reset ? 'Guardar y entrar ↗' : reg ? 'Crear mi cuenta ↗' : 'Entrar ↗';
  el.pass.autocomplete = reg || reset ? 'new-password' : 'current-password';
  el.err.textContent = '';
  el.form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
}

export function openAccount(startMode) {
  lastFocus = document.activeElement;
  el.overlay.hidden = false;
  requestAnimationFrame(() => el.overlay.classList.add('show'));
  if (user) {
    showProfile();
  } else {
    el.auth.hidden = false;
    el.profile.hidden = true;
    setMode(startMode || mode);
    setTimeout(() => (mode === 'register' ? el.name : mode === 'reset' ? el.pass : el.user).focus(), 120);
  }
}

export function closeAccount() {
  clearTimeout(ordersTimer);
  el.overlay.classList.remove('show');
  setTimeout(() => (el.overlay.hidden = true), 220);
  lastFocus?.focus?.();
}
export const accountOpen = () => !el.overlay.hidden;

/** Tarjeta de puntos: saldo, cuánto vale y cuánto falta para el siguiente descuento. */
function paintPoints() {
  const box = document.getElementById('acct-points');
  const L = getStore()?.loyalty;
  box.hidden = !L || !user;
  if (box.hidden) return;
  const p = Number(user.points || 0);
  const ready = Math.floor(p / L.step);
  const left = L.step - (p % L.step);
  box.innerHTML = `<span class="ap-star" aria-hidden="true">⭐</span>
    <div><strong>${p} punto${p === 1 ? '' : 's'}</strong>
    <small>${ready ? `¡Ya tienes ${soles(ready * L.value)} de descuento para usar al pagar!` : `Te faltan ${left} para tu primer descuento de ${soles(L.value)}`}</small>
    <span class="ap-bar" aria-hidden="true"><i style="width:${Math.round(((p % L.step) / L.step) * 100)}%"></i></span>
    <small class="ap-how">Ganas ${L.perSol} punto por cada S/ 1 cuando recibes tu pedido.</small></div>`;
}

async function showProfile() {
  el.auth.hidden = true;
  el.profile.hidden = false;
  el.initial.textContent = (user.name || '?').trim().charAt(0).toUpperCase();
  el.helloName.textContent = `¡Hola, ${user.name.split(/\s+/)[0]}!`;
  el.helloSub.textContent = `@${user.username} · ${user.phone}`;
  el.orders.innerHTML = '<li class="acct-empty">Cargando tus pedidos…</li>';
  paintPoints();
  setTimeout(() => el.cont.focus(), 120);
  try {
    const res = await fetch(`${api}/account/me`, { headers: authHeaders() });
    if (res.status === 401) return logout(true);
    const data = await res.json();
    user = data.user;
    emit();
    paintPoints();
    renderOrders(data.orders);
  } catch {
    el.orders.innerHTML = '<li class="acct-empty">No pudimos cargar tus pedidos.</li>';
  }
}

const ACTIVE = ['pending', 'preparing', 'ready'];
let ordersTimer = null;

function renderOrders(orders) {
  el.orders.innerHTML = orders.length
    ? orders
        .map((o) => {
          const d = new Date(o.createdAt);
          const when = d.toLocaleDateString('es-PE', { day: 'numeric', month: 'short' }) + ' · ' + d.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
          const live = ACTIVE.includes(o.status);
          return `<li class="${live ? 'live' : ''}"><span class="ao-num">#${esc(o.number)}</span><strong class="ao-total">${soles(o.total)}</strong><span class="ao-when">${esc(when)} · ${o.kind === 'bufe' ? 'Bufé' : 'Nikkei'}</span><span class="ao-status s-${esc(o.status)}">${esc(statusLabel(o.status, o.deliveryMode) || STATUS[o.status])}</span>${
            live ? `<button type="button" class="ao-track" data-track="${esc(o.number)}">Seguir mi pedido ↗</button>` : ''
          }${o.canRepeat && o.status !== 'cancelled' ? `<button type="button" class="ao-again" data-again="${esc(o.number)}">🔁 Pedir de nuevo</button>` : ''}</li>`;
        })
        .join('')
    : '<li class="acct-empty">Aún no tienes pedidos. ¡Sírvete el primero!</li>';
  // Mientras la ventana esté abierta y haya pedidos en curso, los estados se actualizan solos
  clearTimeout(ordersTimer);
  if (orders.some((o) => ACTIVE.includes(o.status))) ordersTimer = setTimeout(pollOrders, 10000);
}

async function pollOrders() {
  if (!user || el.profile.hidden || el.overlay.hidden) return;
  try {
    const res = await fetch(`${api}/account/me`, { headers: authHeaders(), cache: 'no-store' });
    if (res.ok) return renderOrders((await res.json()).orders);
  } catch {
    /* se reintenta */
  }
  ordersTimer = setTimeout(pollOrders, 15000);
}

async function logout(expired = false) {
  const t = token;
  token = '';
  user = null;
  localStorage.removeItem(TOKEN_KEY);
  emit();
  if (t && !expired) fetch(`${api}/account/logout`, { method: 'POST', headers: { Authorization: `Bearer ${t}` } }).catch(() => {});
  el.auth.hidden = false;
  el.profile.hidden = true;
  setMode('login');
  if (expired) el.err.textContent = 'Tu sesión venció. Vuelve a entrar.';
}

function fieldError(name, msg) {
  el.err.textContent = msg;
  const input = { username: el.user, password: el.pass, name: el.name, phone: el.phone }[name];
  if (input) {
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }
}

async function submit(e) {
  e.preventDefault();
  if (el.submit.disabled) return;
  el.err.textContent = '';
  el.form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
  if (mode === 'reset') return submitReset();
  const body = { username: el.user.value.trim(), password: el.pass.value };
  if (mode === 'register') {
    body.name = el.name.value.trim();
    body.phone = el.phone.value.trim();
    if (body.name.length < 2) return fieldError('name', 'Escribe tu nombre.');
    if (!/^[0-9+()\-.\s]{6,25}$/.test(body.phone)) return fieldError('phone', 'Escribe un celular válido.');
  }
  if (!body.username) return fieldError('username', 'Escribe tu usuario.');
  if (!body.password) return fieldError('password', 'Escribe tu contraseña.');

  el.submit.disabled = true;
  let redirecting = false;
  const label = el.submit.textContent;
  el.submit.textContent = mode === 'register' ? 'Creando…' : 'Entrando…';
  try {
    const res = await fetch(`${api}/account/${mode === 'register' ? 'register' : 'login'}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return fieldError(data.field || (res.status === 401 ? 'password' : ''), data.error || 'No se pudo entrar. Intenta de nuevo.');
    if (data.admin) {
      // El dueño: al panel, con su sesión ya iniciada
      sessionStorage.setItem('pp_admin', data.token);
      redirecting = true;
      el.submit.textContent = 'Abriendo el panel…';
      location.href = '/admin.html';
      return;
    }
    token = data.token;
    user = data.user;
    localStorage.setItem(TOKEN_KEY, token);
    el.form.reset();
    closeAccount();
    emit(mode === 'register' ? 'registered' : 'logged');
  } catch {
    el.err.textContent = 'Error de conexión. Intenta de nuevo.';
  } finally {
    if (!redirecting) {
      el.submit.disabled = false;
      el.submit.textContent = label;
    }
  }
}

// Nueva contraseña con el enlace del local
async function submitReset() {
  if (el.pass.value.length < 6) return fieldError('password', 'La contraseña debe tener al menos 6 caracteres.');
  el.submit.disabled = true;
  try {
    const res = await fetch(`${api}/account/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: resetToken, password: el.pass.value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return fieldError(data.field || '', data.error || 'No se pudo cambiar. Intenta de nuevo.');
    token = data.token;
    user = data.user;
    localStorage.setItem(TOKEN_KEY, token);
    resetToken = '';
    el.form.reset();
    setMode('login');
    closeAccount();
    emit('logged');
  } catch {
    el.err.textContent = 'Error de conexión. Intenta de nuevo.';
  } finally {
    el.submit.disabled = false;
  }
}

// "¿Olvidaste tu contraseña?": el local manda un enlace por WhatsApp
function showForgot() {
  const msg = $('#acct-forgot-msg');
  const wa = getStore()?.whatsapp;
  const user = el.user.value.trim();
  const text = `Hola, olvidé mi contraseña de Poke Pal${user ? ` (usuario @${user})` : ''}. ¿Me envían un enlace para cambiarla?`;
  msg.hidden = false;
  msg.innerHTML = wa
    ? `Escríbenos y te mandamos un enlace para crear una nueva: <a href="https://wa.me/${esc(wa)}?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">Pedir enlace por WhatsApp ↗</a>`
    : 'Llama o escribe al local y te mandamos por WhatsApp un enlace para crear una nueva.';
}

/** Llamar después de un pedido: el servidor recordó nombre, celular y local. */
export async function refreshUser() {
  if (!token) return;
  try {
    const res = await fetch(`${api}/account/me`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 401) {
      token = '';
      user = null;
      localStorage.removeItem(TOKEN_KEY);
    } else if (res.ok) {
      user = (await res.json()).user;
    }
  } catch {
    /* sin conexión: se queda como estaba */
  }
  emit();
}

// Panel de la cuenta (el mismo en Bufé y Nikkei)
const ACCOUNT_HTML = `
  <div id="acct-overlay" role="dialog" aria-modal="true" aria-labelledby="acct-title" hidden>
    <div id="acct-card">
      <button type="button" class="acct-close" id="acct-close" aria-label="Cerrar">×</button>
      <section class="acct-view" id="acct-auth">
        <div class="acct-tabs" role="tablist" aria-label="Cuenta">
          <button type="button" role="tab" class="acct-tab" data-mode="login" aria-selected="true">Iniciar sesión</button>
          <button type="button" role="tab" class="acct-tab" data-mode="register" aria-selected="false">Crear cuenta</button>
        </div>
        <h2 id="acct-title">¡Hola de nuevo!</h2>
        <p class="acct-sub" id="acct-sub">Entra y tus datos se llenan solos al pagar.</p>
        <form id="acct-form" novalidate>
          <div class="acct-field reg-only">
            <label for="acct-name">Tu nombre</label>
            <input id="acct-name" name="name" type="text" autocomplete="name" placeholder="Rosa Quispe" />
          </div>
          <div class="acct-field reg-only">
            <label for="acct-phone">Celular</label>
            <input id="acct-phone" name="phone" type="tel" autocomplete="tel" placeholder="987 654 321" />
          </div>
          <div class="acct-field user-field">
            <label for="acct-user">Usuario</label>
            <input id="acct-user" name="username" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="rosa.quispe" />
          </div>
          <div class="acct-field">
            <label for="acct-pass">Contraseña</label>
            <div class="acct-pass-wrap">
              <input id="acct-pass" name="password" type="password" autocomplete="current-password" placeholder="Mínimo 6 caracteres" />
              <button type="button" class="acct-eye" id="acct-eye" aria-label="Mostrar contraseña" aria-pressed="false">Ver</button>
            </div>
          </div>
          <div class="acct-err" id="acct-err" role="alert"></div>
          <button type="submit" class="acct-submit" id="acct-submit">Entrar ↗</button>
          <button type="button" class="acct-forgot login-only" id="acct-forgot">¿Olvidaste tu contraseña?</button>
          <p class="acct-forgot-msg" id="acct-forgot-msg" hidden></p>
        </form>
      </section>
      <section class="acct-view" id="acct-profile" hidden>
        <div class="acct-hello">
          <span class="acct-big-ava" id="acct-initial" aria-hidden="true">R</span>
          <div>
            <h2 id="acct-hello-name">¡Hola!</h2>
            <p class="acct-sub" id="acct-hello-sub"></p>
          </div>
        </div>
        <div class="acct-points" id="acct-points" hidden></div>
        <div class="acct-perk">⚡ Al pagar, tu nombre, celular y local ya aparecen llenos.</div>
        <h3 class="acct-h3">Mis pedidos</h3>
        <ul class="acct-orders" id="acct-orders"></ul>
        <div class="acct-actions">
          <button type="button" class="acct-submit" id="acct-continue">Seguir comprando ↗</button>
          <button type="button" class="acct-logout" id="acct-logout">Cerrar sesión</button>
        </div>
      </section>
    </div>
  </div>`;

export function initCuenta({ apiBase }) {
  api = apiBase || api;
  if (!$('#acct-overlay')) document.body.insertAdjacentHTML('beforeend', ACCOUNT_HTML);
  Object.assign(el, {
    btn: $('#user-btn'),
    btnName: $('#user-name'),
    overlay: $('#acct-overlay'),
    auth: $('#acct-auth'),
    profile: $('#acct-profile'),
    tabs: [...document.querySelectorAll('.acct-tab')],
    title: $('#acct-title'),
    sub: $('#acct-sub'),
    form: $('#acct-form'),
    name: $('#acct-name'),
    phone: $('#acct-phone'),
    user: $('#acct-user'),
    pass: $('#acct-pass'),
    eye: $('#acct-eye'),
    err: $('#acct-err'),
    submit: $('#acct-submit'),
    initial: $('#acct-initial'),
    helloName: $('#acct-hello-name'),
    helloSub: $('#acct-hello-sub'),
    orders: $('#acct-orders'),
    cont: $('#acct-continue'),
  });
  el.btn.addEventListener('click', (e) => {
    e.stopPropagation();
    openAccount();
  });
  $('#acct-close').addEventListener('click', closeAccount);
  el.cont.addEventListener('click', closeAccount);
  el.orders.addEventListener('click', (e) => {
    const again = e.target.closest('[data-again]');
    if (again) {
      // La tienda (pedido.js) lo pone en "Tu pedido" con la carta y los precios de hoy
      closeAccount();
      window.dispatchEvent(new CustomEvent('pp:repeat', { detail: { number: again.dataset.again } }));
      return;
    }
    const b = e.target.closest('[data-track]');
    if (!b) return;
    closeAccount();
    openTracker(b.dataset.track);
  });
  $('#acct-logout').addEventListener('click', () => logout());
  el.overlay.addEventListener('click', (e) => {
    if (e.target === el.overlay) closeAccount();
  });
  el.overlay.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeAccount();
    }
  });
  el.tabs.forEach((t) => t.addEventListener('click', () => setMode(t.dataset.mode)));
  el.eye.addEventListener('click', () => {
    const show = el.pass.type === 'password';
    el.pass.type = show ? 'text' : 'password';
    el.eye.textContent = show ? 'Ocultar' : 'Ver';
    el.eye.setAttribute('aria-pressed', String(show));
    el.eye.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
  });
  el.form.addEventListener('submit', submit);
  [el.name, el.phone, el.user, el.pass].forEach((i) => i.addEventListener('input', () => {
    el.err.textContent = '';
    i.removeAttribute('aria-invalid');
  }));
  $('#acct-forgot').addEventListener('click', showForgot);
  paintButton();
  if (token) refreshUser();
  // Enlace para cambiar la contraseña: /#clave=<código> (el código no se queda en el historial)
  const m = /^#clave=([a-f0-9]{32})$/.exec(location.hash);
  if (m) {
    resetToken = m[1];
    history.replaceState(null, '', location.pathname + location.search);
    setTimeout(() => {
      if (user) {
        user = null;
        token = '';
        localStorage.removeItem(TOKEN_KEY);
        paintButton();
      }
      openAccount('reset');
    }, 300);
  }
}

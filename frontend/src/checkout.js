// Checkout compartido por el Bufé criollo y Nikkei, en tres pasos:
//   1. Entrega: recojo (tarjetas con cada local) o delivery (dirección + mapa)
//   2. Tus datos: nombre y celular (se llenan solos con la cuenta)
//   3. Pago: forma de pago, cupón, propina y resumen
// Cada página solo dice qué lleva el pedido (payload) y cuánto cuesta (subtotal).
import { authHeaders, getUser, onUserChange, openAccount, refreshUser } from './cuenta.js';
import { initAddressPicker } from './direccion.js';
import { mountTracker, openTracker, saveTracked, statusLabel } from './seguimiento.js';
import { getStore, onStoreChange } from './tienda.js';
import './checkout.css';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const soles = (n) => `S/ ${(Math.round(Number(n || 0) * 100) / 100).toFixed(2)}`;
const STEPS = ['Entrega', 'Tus datos', 'Pago'];
const PAY_ICONS = { cash: '💵', yape: '📱', card: '💳' };
const PAY_HINT = { cash: 'Paga al recibir o recoger', yape: 'Yapea o plinea al número del local', card: 'Visa o Mastercard al recibir' };

/**
 * opts: {
 *   api, toast, heading, anotherLabel,
 *   subtotal(): número, payload(): campos propios del pedido (kind, plateId, piles…),
 *   onOpenChange(), onPlaced(order), onError(data), onAnother()
 * }
 */
export function initCheckout(opts) {
  const { api = '/api', toast = () => {} } = opts;
  const overlay = document.getElementById('checkout-overlay');
  const card = document.getElementById('checkout-card');
  card.innerHTML = template(opts);
  const $ = (s) => card.querySelector(s);
  const $$ = (s) => [...card.querySelectorAll(s)];

  const st = { open: false, confirmed: false, step: 0, store: null, pay: 'cash', tip: 0, coupon: null, sending: false, when: 'now', slot: '', usePts: 0 };
  let tracker = null;
  const addressPicker = initAddressPicker($('#co-delivery-field'));

  // ------------------------------------------------------------
  // Recojo o delivery: el mismo selector que el ticket (input[name=fulfillment])
  // ------------------------------------------------------------
  const mode = () => document.querySelector('input[name="fulfillment"]:checked')?.value || 'pickup';
  function setMode(m) {
    const radio = document.querySelector(`input[name="fulfillment"][value="${m}"]`);
    if (radio && !radio.checked) {
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    }
    paintMode();
  }
  function paintMode() {
    const delivery = mode() === 'delivery';
    $$('.co-mode-card').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === mode())));
    $('#co-pickup-field').hidden = delivery;
    $('#co-delivery-field').hidden = !delivery;
    if (delivery) addressPicker.show();
    paintWhen();
  }
  $$('.co-mode-card').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  // Locales en tarjetas (en vez de un desplegable)
  function paintStores() {
    const s = getStore();
    const list = s?.stores || [];
    if (!st.store || !list.some((x) => x.id === st.store)) st.store = list[0]?.id || null;
    $('#co-stores').innerHTML = list
      .map(
        (x) => `<button type="button" role="radio" class="co-store" data-id="${esc(x.id)}" aria-checked="${x.id === st.store}">
          <span class="co-store-pin" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 11h18a9 9 0 0 1-18 0z" fill="currentColor"/></svg></span>
          <span class="co-store-txt"><strong>${esc(x.name)}</strong><small>Listo en ${x.prepMinutes} min</small></span>
          <span class="co-check" aria-hidden="true"></span>
        </button>`,
      )
      .join('');
    $$('.co-store').forEach((b) =>
      b.addEventListener('click', () => {
        st.store = b.dataset.id;
        $$('.co-store').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        paintWhen();
      }),
    );
  }

  // ------------------------------------------------------------
  // ¿Para cuándo? Lo antes posible o programado para una hora de hoy
  // ------------------------------------------------------------
  const slotLabel = (v) => new Date(`2000-01-01T${v}:00`).toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit' });
  const scheduled = () => st.when === 'later' && Boolean(st.slot);
  const onlyLater = () => {
    const s = getStore();
    return Boolean(s && !s.open && s.reason === 'closed' && s.slots?.length);
  };
  function paintWhen() {
    const s = getStore();
    const slots = s?.slots || [];
    if (!slots.includes(st.slot)) st.slot = slots[0] || '';
    if (onlyLater()) st.when = 'later';
    if (!slots.length) st.when = 'now';
    const box = $('#co-when');
    box.hidden = !slots.length;
    const delivery = mode() === 'delivery';
    const prep = (s?.stores || []).find((x) => x.id === st.store)?.prepMinutes || 15;
    $('#co-when-now').textContent = onlyLater() ? 'Ahora estamos cerrados' : delivery ? 'Sale apenas esté listo' : `Listo en ~${prep} min`;
    $$('.co-when-opt').forEach((b) => {
      b.setAttribute('aria-checked', String(b.dataset.when === st.when));
      if (b.dataset.when === 'now') b.disabled = onlyLater();
    });
    const sel = $('#co-slot');
    sel.hidden = st.when !== 'later';
    $('#co-slot-lbl').hidden = sel.hidden;
    $('#co-slot-lbl').textContent = delivery ? '¿A qué hora te lo llevamos?' : '¿A qué hora lo recoges?';
    sel.innerHTML = slots.map((v) => `<option value="${v}" ${v === st.slot ? 'selected' : ''}>${delivery ? 'Llega a las' : 'Listo a las'} ${slotLabel(v)}</option>`).join('');
    paintTotals();
  }
  $$('.co-when-opt').forEach((b) =>
    b.addEventListener('click', () => {
      st.when = b.dataset.when;
      paintWhen();
      if (st.when === 'later') $('#co-slot').focus();
    }),
  );
  $('#co-slot').addEventListener('change', (e) => {
    st.slot = e.target.value;
    paintTotals();
  });

  // ------------------------------------------------------------
  // Pago
  // ------------------------------------------------------------
  function paintPayments() {
    const s = getStore();
    const list = s?.payments?.length ? s.payments : [{ id: 'cash', label: 'Efectivo' }];
    if (!list.some((p) => p.id === st.pay)) st.pay = list[0].id;
    $('#co-pays').innerHTML = list
      .map(
        (p) => `<button type="button" role="radio" class="co-pay" data-id="${p.id}" aria-checked="${p.id === st.pay}">
          <span class="co-pay-ico" aria-hidden="true">${PAY_ICONS[p.id] || '💰'}</span>
          <span class="co-pay-txt"><strong>${esc(p.label)}</strong><small>${PAY_HINT[p.id] || ''}</small></span>
          <span class="co-check" aria-hidden="true"></span>
        </button>`,
      )
      .join('');
    $$('.co-pay').forEach((b) =>
      b.addEventListener('click', () => {
        st.pay = b.dataset.id;
        $$('.co-pay').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        paintYape();
      }),
    );
    paintYape();
  }
  function paintYape() {
    const y = getStore()?.yape;
    const box = $('#co-yape');
    box.hidden = !(st.pay === 'yape' && y);
    if (y) box.innerHTML = `Yapea o plinea al <strong>${esc(y.number.replace(/(\d{3})(?=\d)/g, '$1 '))}</strong>${y.name ? ` (${esc(y.name)})` : ''} y muestra la captura al recibir.`;
  }

  $$('.tip-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      st.tip = Number(btn.dataset.tip) || 0;
      $$('.tip-btn').forEach((b) => b.classList.toggle('active', b === btn));
      paintTotals();
    }),
  );

  // Cupón: se revisa en el servidor; el descuento final lo calcula el pedido
  async function applyCoupon() {
    const input = $('#co-coupon');
    const code = input.value.trim();
    const msg = $('#co-coupon-msg');
    if (!code) return;
    $('#co-coupon-btn').disabled = true;
    try {
      const r = await fetch(`${api}/store/coupon`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, subtotal: opts.subtotal() }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'No se pudo revisar el cupón.');
      st.coupon = { code: j.code, label: j.label };
      couponDiscount = j.discount;
      msg.className = 'co-coupon-msg ok';
      msg.textContent = `✓ ${j.code}: ${j.label}`;
      paintCoupon();
    } catch (err) {
      st.coupon = null;
      msg.className = 'co-coupon-msg bad';
      msg.textContent = err.message;
    } finally {
      $('#co-coupon-btn').disabled = false;
      paintTotals();
    }
  }
  function paintCoupon() {
    const has = Boolean(st.coupon);
    $('#co-coupon').hidden = has;
    $('#co-coupon-btn').hidden = has;
    $('#co-coupon-del').hidden = !has;
  }
  $('#co-coupon-btn').addEventListener('click', applyCoupon);
  $('#co-coupon').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyCoupon();
    }
  });
  $('#co-coupon-del').addEventListener('click', () => {
    st.coupon = null;
    $('#co-coupon').value = '';
    $('#co-coupon-msg').textContent = '';
    paintCoupon();
    paintTotals();
  });

  // ------------------------------------------------------------
  // Totales (el servidor vuelve a calcular todo con sus precios)
  // ------------------------------------------------------------
  async function refreshCouponDiscount() {
    if (!st.coupon) return (couponDiscount = 0);
    try {
      const r = await fetch(`${api}/store/coupon`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: st.coupon.code, subtotal: opts.subtotal() }),
      });
      const j = await r.json().catch(() => ({}));
      couponDiscount = r.ok ? j.discount : 0;
      if (!r.ok) $('#co-coupon-msg').textContent = j.error || '';
    } catch {
      /* se recalcula al pedir */
    }
    return couponDiscount;
  }
  let couponDiscount = 0;
  // Puntos de cliente frecuente: de 100 en 100, sin pasar lo que cuesta la comida
  const maxPts = (balance, food) => {
    const L = getStore()?.loyalty;
    return L ? Math.min(Math.floor(Math.max(0, balance) / L.step), Math.floor(Math.max(0, food) / L.value)) * L.step : 0;
  };
  const ptsValue = (pts) => {
    const L = getStore()?.loyalty;
    return L && pts ? Math.round((pts / L.step) * L.value * 100) / 100 : 0;
  };
  function totals() {
    const sub = opts.subtotal();
    const fee = mode() === 'delivery' ? Number(getStore()?.deliveryFee ?? 6) : 0;
    const tip = Math.round(sub * st.tip) / 100;
    const disc = st.coupon ? Math.min(couponDiscount, sub) : 0;
    const u = getUser();
    if (st.usePts > maxPts(u?.points || 0, sub - disc)) st.usePts = maxPts(u?.points || 0, sub - disc); // el pedido bajó
    const pts = ptsValue(st.usePts);
    return { sub, fee, tip, disc, pts, total: sub + fee + tip - disc - pts };
  }
  function paintPoints() {
    const box = $('#co-points');
    const L = getStore()?.loyalty;
    const u = getUser();
    box.hidden = !L;
    if (!L) return;
    const t = totals();
    const earn = Math.max(0, Math.floor((t.sub - t.disc - t.pts) * L.perSol));
    if (!u) {
      box.innerHTML = `<span class="co-pts-ico" aria-hidden="true">⭐</span><span>Con cuenta ganarías <b>${earn} puntos</b> con este pedido (cada ${L.step} puntos = ${soles(L.value)} de descuento). <button type="button" class="co-acct-link" data-acct="register">Crear mi cuenta</button></span>`;
      box.querySelector('[data-acct]').addEventListener('click', () => openAccount('register'));
      return;
    }
    const max = maxPts(u.points, t.sub - t.disc);
    const on = st.usePts > 0;
    box.innerHTML = `<span class="co-pts-ico" aria-hidden="true">⭐</span>
      <span class="co-pts-txt"><span>Tienes <b>${u.points} punto${u.points === 1 ? '' : 's'}</b>${
        max ? '' : u.points < L.step ? ` · te faltan ${L.step - u.points} para tu primer descuento` : ''
      }</span><small>Con este pedido ganas ${earn} punto${earn === 1 ? '' : 's'} al recibirlo</small></span>
      ${max ? `<button type="button" class="co-pts-btn" aria-pressed="${on}">${on ? `✓ Usando ${st.usePts} pts (−${soles(ptsValue(st.usePts))})` : `Usar ${max} pts (−${soles(ptsValue(max))})`}</button>` : ''}`;
    box.querySelector('.co-pts-btn')?.addEventListener('click', () => {
      st.usePts = st.usePts ? 0 : max;
      paintTotals();
      $('#co-points .co-pts-btn')?.focus();
    });
  }
  function paintTotals() {
    const t = totals();
    paintPoints();
    $('#co-total').textContent = soles(t.total);
    const lines = [
      scheduled() ? ['⏰ Programado', `${mode() === 'delivery' ? 'llega' : 'listo'} a las ${slotLabel(st.slot)}`, 'when'] : null,
      ['Pedido', soles(t.sub)],
      t.fee ? ['Delivery', soles(t.fee)] : null,
      t.tip ? [`Propina ${st.tip}%`, soles(t.tip)] : null,
      t.disc ? [`Cupón ${esc(st.coupon.code)}`, `− ${soles(t.disc)}`, 'disc'] : null,
      t.pts ? [`⭐ ${st.usePts} puntos`, `− ${soles(t.pts)}`, 'disc'] : null,
    ]
      .filter(Boolean)
      .map(([a, b, c]) => `<div class="${c || ''}"><dt>${a}</dt><dd>${b}</dd></div>`);
    // Con una sola línea el total ya lo dice todo
    $('#co-lines').innerHTML = lines.length > 1 || scheduled() ? lines.join('') : '';
  }
  const syncTotals = async () => {
    await refreshCouponDiscount();
    paintTotals();
  };

  // ------------------------------------------------------------
  // Tienda abierta o cerrada
  // ------------------------------------------------------------
  function paintStoreState() {
    const s = getStore();
    const closed = s && !s.open;
    const later = onlyLater();
    $('#co-closed').hidden = !closed;
    if (closed) {
      $('#co-closed').innerHTML = `<strong>${s.reason === 'paused' ? 'Pausamos los pedidos' : 'Estamos cerrados'}</strong><span>${esc(s.message)}${
        later ? ` Puedes programar tu pedido para hoy desde las ${slotLabel(s.slots[0])}.` : ''
      }</span>`;
      $('#co-closed').classList.toggle('soft', later);
    }
    $('#co-next').disabled = Boolean(closed) && !later;
    paintStores();
    paintWhen();
    paintPayments();
    paintTotals();
  }
  onStoreChange(() => st.open && paintStoreState());

  // ------------------------------------------------------------
  // Pasos
  // ------------------------------------------------------------
  function goStep(n, focus = true) {
    st.step = Math.max(0, Math.min(2, n));
    $$('.co-step').forEach((s) => (s.hidden = Number(s.dataset.step) !== st.step));
    $$('.co-prog li').forEach((li, i) => {
      li.classList.toggle('done', i < st.step);
      li.classList.toggle('now', i === st.step);
      li.querySelector('button').disabled = i > st.step;
    });
    $('#co-back').hidden = st.step === 0;
    $('#co-next').textContent = st.step === 2 ? 'Hacer mi pedido ↗' : 'Siguiente →';
    $('#co-err').textContent = '';
    card.scrollTop = 0;
    if (!focus) return;
    const first = $(`.co-step[data-step="${st.step}"]`).querySelector(
      st.step === 1 ? (!$('#co-name').value ? '#co-name' : !$('#co-phone').value ? '#co-phone' : 'input') : 'button[aria-checked="true"], input',
    );
    setTimeout(() => first?.focus({ preventScroll: true }), 60);
  }
  $$('.co-prog button').forEach((b, i) => b.addEventListener('click', () => i < st.step && goStep(i)));
  $('#co-back').addEventListener('click', () => goStep(st.step - 1));

  function checkStep(n) {
    if (n === 0) {
      if (mode() === 'delivery') {
        const a = addressPicker.read();
        if (!a.ok) return fail(a.error, a.focus);
      } else if (!st.store) return fail('Elige un local.');
      if (st.when === 'later' && !st.slot) return fail('Elige la hora de tu pedido.', $('#co-slot'));
    }
    if (n === 1) {
      if (!$('#co-name').value.trim()) return fail('Escribe tu nombre.', $('#co-name'));
      if (!/^[0-9+()\-.\s]{6,25}$/.test($('#co-phone').value.trim())) return fail('Escribe un celular válido.', $('#co-phone'));
    }
    return true;
  }
  function fail(msg, el) {
    $('#co-err').textContent = msg;
    el?.focus();
    return false;
  }
  [$('#co-name'), $('#co-phone')].forEach((el) => el.addEventListener('input', () => ($('#co-err').textContent = '')));

  $('#co-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!checkStep(st.step)) return;
    if (st.step < 2) return goStep(st.step + 1);
    placeOrder();
  });

  // ------------------------------------------------------------
  // Cuenta: datos listos o invitación a crear cuenta
  // ------------------------------------------------------------
  function fillFromAccount() {
    const u = getUser();
    const box = $('#co-acct');
    if (u) {
      if (!$('#co-name').value) $('#co-name').value = u.name;
      if (!$('#co-phone').value) $('#co-phone').value = u.phone;
      if (u.location) addressPicker.setValue(u);
      box.innerHTML = `<span class="co-acct-ava" aria-hidden="true">${esc(u.name.charAt(0).toUpperCase())}</span><span>Pidiendo como <strong>@${esc(u.username)}</strong> · tus datos ya están listos</span>`;
      box.className = 'co-acct in';
    } else {
      box.innerHTML = `<span>¿Compras seguido? <button type="button" class="co-acct-link" data-acct="login">Inicia sesión</button> o <button type="button" class="co-acct-link" data-acct="register">crea tu cuenta</button> y no vuelvas a escribir tus datos.</span>`;
      box.className = 'co-acct out';
      box.querySelectorAll('[data-acct]').forEach((b) => b.addEventListener('click', () => openAccount(b.dataset.acct)));
    }
  }
  onUserChange(() => {
    if (!st.open || st.confirmed) return;
    fillFromAccount();
    paintTotals(); // los puntos dependen de la cuenta
  });

  // ------------------------------------------------------------
  // Enviar
  // ------------------------------------------------------------
  async function placeOrder() {
    if (st.sending) return;
    const s = getStore();
    if (s && !s.open && !(onlyLater() && scheduled())) return fail(s.message);
    let place = { location: st.store };
    if (mode() === 'delivery') {
      const a = addressPicker.read();
      if (!a.ok) {
        goStep(0);
        return fail(a.error, a.focus);
      }
      place = a.value;
    }
    st.sending = true;
    const btn = $('#co-next');
    btn.disabled = true;
    btn.textContent = 'Enviando…';
    let order;
    try {
      const res = await fetch(`${api}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          ...opts.payload(),
          name: $('#co-name').value.trim(),
          phone: $('#co-phone').value.trim(),
          deliveryMode: mode(),
          ...place,
          tipPct: st.tip,
          paymentMethod: st.pay,
          couponCode: st.coupon?.code || undefined,
          scheduledFor: scheduled() ? st.slot : undefined,
          usePoints: st.usePts || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        opts.onError?.(data);
        if (data.closed || data.schedule) refreshStoreSoon();
        if (data.schedule) goStep(0);
        if (data.points) {
          st.usePts = 0;
          refreshUser();
          paintTotals();
        }
        if (data.coupon) {
          st.coupon = null;
          paintCoupon();
          $('#co-coupon-msg').className = 'co-coupon-msg bad';
          $('#co-coupon-msg').textContent = data.error;
          paintTotals();
        }
        return fail(data.error || 'No se pudo hacer el pedido. Intenta de nuevo.');
      }
      order = data;
    } catch {
      return fail('Error de conexión. Intenta de nuevo.');
    } finally {
      st.sending = false;
      btn.disabled = false;
      btn.textContent = 'Hacer mi pedido ↗';
    }

    refreshUser(); // la cuenta recuerda los datos para la próxima
    st.confirmed = true;
    card.classList.add('confirmed');
    $('.order-num').textContent = `Pedido #${order.orderNumber}`;
    const at = order.scheduledFor ? new Date(order.scheduledFor).toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit' }) : '';
    const modeText = order.deliveryMode === 'delivery' ? (at ? `⏰ Programado: llega a las ${at} a` : 'Lo enviamos a') : at ? `⏰ Programado: listo a las ${at} en` : 'Listo para recoger en';
    const where = order.deliveryMode === 'delivery' ? order.location : (s?.stores || []).find((x) => x.id === order.location)?.name || order.location;
    const notes = [
      order.tipPct > 0 ? `incluye ${order.tipPct}% de propina` : '',
      order.discount > 0 ? `ahorraste ${soles(order.discount)}` : '',
      order.pointsValue > 0 ? `usaste ${order.pointsUsed} puntos` : '',
      order.pointsEarned > 0 ? `⭐ ganas ${order.pointsEarned} puntos al recibirlo` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const yape = order.paymentMethod === 'yape' && s?.yape ? `<p class="co-yape-done">📱 Yapea <strong>${soles(order.total)}</strong> al <strong>${esc(s.yape.number)}</strong>${s.yape.name ? ` (${esc(s.yape.name)})` : ''}.</p>` : '';
    $('#order-detail').innerHTML = `¡Gracias, ${esc($('#co-name').value.trim())}!<br />${modeText} ${esc(where)} &middot; <strong>${soles(order.total)}</strong>${notes ? ` <small>(${notes})</small>` : ''}${yape}`;
    saveTracked({ number: order.orderNumber, token: order.trackToken, deliveryMode: order.deliveryMode });
    tracker?.destroy();
    tracker = mountTracker($('#co-track'), order.orderNumber, {
      onStatus: (o) => toast(`Tu pedido #${o.number}: ${statusLabel(o.status, o.deliveryMode)}`),
      onExpand: () => openTracker(order.orderNumber),
    });
    opts.onPlaced?.(order);
    opts.onOpenChange?.();
  }
  const refreshStoreSoon = () => import('./tienda.js').then((m) => m.refreshStore());

  // ------------------------------------------------------------
  // Abrir, cerrar y reiniciar
  // ------------------------------------------------------------
  // Antes de abrir, la página puede ofrecer algo (ej. "¿Le agregas una chicha?")
  function open() {
    if (st.open) return;
    if (opts.beforeOpen) return opts.beforeOpen(reallyOpen);
    reallyOpen();
  }
  function reallyOpen() {
    st.open = true;
    st.confirmed = false;
    st.tip = 0;
    st.when = 'now';
    st.usePts = 0;
    refreshStoreSoon(); // horas para programar al día
    $$('.tip-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.tip) === 0));
    card.classList.remove('confirmed');
    fillFromAccount();
    paintStoreState();
    paintMode();
    paintCoupon();
    syncTotals();
    goStep(0, false);
    overlay.classList.add('show');
    opts.onOpenChange?.();
    setTimeout(() => card.querySelector('.co-mode-card[aria-checked="true"]')?.focus({ preventScroll: true }), 120);
  }
  function close() {
    st.open = false;
    overlay.classList.remove('show');
    opts.onOpenChange?.();
  }
  function reset() {
    tracker?.destroy();
    tracker = null;
    st.confirmed = false;
    st.coupon = null;
    $('#co-coupon').value = '';
    $('#co-coupon-msg').textContent = '';
    $('#co-name').value = '';
    $('#co-phone').value = '';
    addressPicker.reset?.();
    card.classList.remove('confirmed');
    close();
  }

  $('#close-checkout').addEventListener('click', () => (st.confirmed ? opts.onAnother?.() : close()));
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay && !st.confirmed) close();
  });
  $('#another-btn').addEventListener('click', () => opts.onAnother?.());
  document.addEventListener('change', (e) => {
    if (e.target.name === 'fulfillment' && st.open) paintMode();
  });

  return {
    open,
    close,
    reset,
    isOpen: () => st.open,
    isConfirmed: () => st.confirmed,
    refreshTotals: syncTotals,
  };
}

function template({ heading = 'Comida rica,<br />en camino.', anotherLabel = 'Pedir otra vez' }) {
  return `
  <button type="button" id="close-checkout" aria-label="Cerrar">×</button>
  <div id="co-form-wrap">
    <h2 id="co-heading">${heading}</h2>
    <ol class="co-prog" aria-label="Pasos del pedido">
      ${STEPS.map((s, i) => `<li><button type="button"><span class="co-prog-n">${i + 1}</span><span>${s}</span></button></li>`).join('')}
    </ol>
    <div class="co-closed" id="co-closed" role="alert" hidden></div>
    <form id="co-form" novalidate>
      <section class="co-step" data-step="0">
        <div class="co-modes" role="radiogroup" aria-label="Cómo recibes tu pedido">
          <button type="button" role="radio" class="co-mode-card" data-mode="pickup"><span class="co-mode-ico" aria-hidden="true">🛍️</span><strong>Recojo</strong><small>Sin costo extra</small></button>
          <button type="button" role="radio" class="co-mode-card" data-mode="delivery"><span class="co-mode-ico" aria-hidden="true">🛵</span><strong>Delivery</strong><small>Te lo llevamos</small></button>
        </div>
        <div class="co-field co-when" id="co-when" hidden>
          <span class="co-label">¿Para cuándo?</span>
          <div class="co-when-seg" role="radiogroup" aria-label="Para cuándo es tu pedido">
            <button type="button" role="radio" class="co-when-opt" data-when="now" aria-checked="true"><strong>⚡ Lo antes posible</strong><small id="co-when-now"></small></button>
            <button type="button" role="radio" class="co-when-opt" data-when="later" aria-checked="false"><strong>⏰ Programar</strong><small>Elige la hora (hoy)</small></button>
          </div>
          <label for="co-slot" id="co-slot-lbl" class="co-slot-lbl" hidden></label>
          <select id="co-slot" class="co-slot" hidden></select>
        </div>
        <div class="co-field" id="co-pickup-field">
          <span class="co-label">¿En qué local lo recoges?</span>
          <div class="co-cards" id="co-stores" role="radiogroup" aria-label="Local"></div>
        </div>
        <div class="co-field co-delivery" id="co-delivery-field" hidden>
          <label for="co-address">Dirección de entrega</label>
          <input id="co-address" name="address" type="text" maxlength="150" placeholder="Av. Larco 412, Dpto. 3B, Miraflores" autocomplete="street-address" />
          <input id="co-ref" name="addressRef" type="text" maxlength="150" placeholder="Referencia: puerta verde, frente al parque" aria-label="Referencia para encontrar tu casa" />
          <div class="co-map-wrap">
            <div id="co-map" class="co-map" aria-label="Mapa: marca dónde te entregamos"></div>
            <button type="button" id="co-locate" class="co-locate">📍 Usar mi ubicación</button>
          </div>
          <p class="co-map-hint" id="co-map-hint">Toca el mapa o arrastra el pin para marcar tu puerta.</p>
        </div>
      </section>

      <section class="co-step" data-step="1" hidden>
        <div class="co-acct" id="co-acct"></div>
        <div class="co-field">
          <label for="co-name">Tu nombre</label>
          <input id="co-name" name="name" type="text" placeholder="Rosa Quispe" autocomplete="name" required />
        </div>
        <div class="co-field">
          <label for="co-phone">Celular</label>
          <input id="co-phone" name="phone" type="tel" placeholder="987 654 321" autocomplete="tel" inputmode="tel" required />
        </div>
      </section>

      <section class="co-step" data-step="2" hidden>
        <div class="co-field">
          <span class="co-label">¿Cómo pagas?</span>
          <div class="co-cards" id="co-pays" role="radiogroup" aria-label="Forma de pago"></div>
          <p class="co-yape" id="co-yape" hidden></p>
        </div>
        <div class="co-field">
          <label for="co-coupon">Cupón de descuento</label>
          <div class="co-coupon-row">
            <input id="co-coupon" type="text" maxlength="20" placeholder="Ej.: PRIMERA10" autocomplete="off" autocapitalize="characters" spellcheck="false" />
            <button type="button" id="co-coupon-btn" class="co-mini">Aplicar</button>
            <button type="button" id="co-coupon-del" class="co-mini ghost" hidden>Quitar cupón</button>
          </div>
          <p class="co-coupon-msg" id="co-coupon-msg" aria-live="polite"></p>
        </div>
        <div class="co-points" id="co-points" hidden></div>
        <div class="co-field">
          <span class="co-label">Propina para el equipo</span>
          <div class="co-tips" role="group" aria-label="Porcentaje de propina">
            <button type="button" class="tip-btn active" data-tip="0">Sin propina</button>
            <button type="button" class="tip-btn" data-tip="10">10%</button>
            <button type="button" class="tip-btn" data-tip="15">15%</button>
            <button type="button" class="tip-btn" data-tip="20">20%</button>
          </div>
        </div>
        <dl class="co-lines" id="co-lines"></dl>
      </section>

      <div class="co-err" id="co-err" role="alert"></div>
      <div class="co-foot">
        <button type="button" id="co-back" class="co-back" hidden>← Atrás</button>
        <div class="co-total"><span>TOTAL</span><span id="co-total" data-testid="co-total">S/ 0.00</span></div>
        <button type="submit" id="co-next" class="co-next">Siguiente →</button>
      </div>
    </form>
  </div>
  <div id="co-confirmed" data-testid="co-confirmed">
    <div class="tick-circle" aria-hidden="true">
      <svg class="tick-svg" width="52" height="52" viewBox="0 0 52 52"><path d="M13 27 L22 36 L39 17" /></svg>
    </div>
    <div class="order-num">Pedido #PP-0000</div>
    <div class="order-detail" id="order-detail"></div>
    <div id="co-track"></div>
    <button type="button" id="another-btn">${anotherLabel}</button>
  </div>`;
}

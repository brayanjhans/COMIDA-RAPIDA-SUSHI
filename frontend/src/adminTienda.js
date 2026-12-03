// Panel del dueño: Reportes, Tienda (horario, pausa y pagos), Cupones y Clientes.
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const soles = (n) => `S/ ${Number(n || 0).toFixed(2)}`;
const DAYS = [
  ['lun', 'Lunes'],
  ['mar', 'Martes'],
  ['mie', 'Miércoles'],
  ['jue', 'Jueves'],
  ['vie', 'Viernes'],
  ['sab', 'Sábado'],
  ['dom', 'Domingo'],
];
const localDay = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const addDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localDay(d);
};
const shortDay = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', month: 'short' });

let ctx = { api: null, toast: () => {}, confirmBox: async () => false };

export function initTiendaUi(c) {
  ctx = c;
  initReports();
  initSettings();
  initCoupons();
  initCustomers();
}

/** Se llama al mostrar cada vista. */
export function showTiendaView(view) {
  if (view === 'reportes') loadReports();
  if (view === 'tienda') loadSettings();
  if (view === 'cupones') loadCoupons();
  if (view === 'clientes') $('#cl-q').focus();
}

// ============================================================
// Reportes
// ============================================================
let report = null;
function initReports() {
  const today = localDay();
  $('#rp-from').value = addDays(today, -6);
  $('#rp-to').value = today;
  document.querySelectorAll('#view-reports [data-range]').forEach((b) =>
    b.addEventListener('click', () => {
      const t = localDay();
      const r = b.dataset.range;
      $('#rp-to').value = t;
      $('#rp-from').value = r === 'today' ? t : r === 'month' ? `${t.slice(0, 8)}01` : addDays(t, -(Number(r) - 1));
      document.querySelectorAll('#view-reports [data-range]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      loadReports();
    }),
  );
  ['#rp-from', '#rp-to'].forEach((s) =>
    $(s).addEventListener('change', () => {
      document.querySelectorAll('#view-reports [data-range]').forEach((x) => x.setAttribute('aria-pressed', 'false'));
      loadReports();
    }),
  );
  $('#rp-csv').addEventListener('click', downloadCsv);
}

async function loadReports() {
  const from = $('#rp-from').value;
  const to = $('#rp-to').value;
  $('#rp-body').setAttribute('aria-busy', 'true');
  $('#rp-body').classList.add('loading');
  try {
    report = await ctx.api(`/store/reports?from=${from}&to=${to}`);
    paintReports();
  } catch (err) {
    if (err.message !== 'sesión') ctx.toast(err.message, true);
  } finally {
    $('#rp-body').removeAttribute('aria-busy');
    $('#rp-body').classList.remove('loading');
  }
}

function barChart(rows, { label, value, fmt, empty }) {
  if (!rows.length) return `<p class="rp-none">${empty}</p>`;
  const max = Math.max(...rows.map(value), 1);
  return `<div class="rbars" role="img" aria-label="${esc(rows.map((r) => `${label(r)}: ${fmt(value(r))}`).join('; '))}">
    ${rows
      .map(
        (r) => `<div class="rb" tabindex="0">
          <span class="rb-fill" style="--h:${Math.max(2, (value(r) / max) * 100)}%"></span>
          <span class="rb-tip" role="tooltip"><strong>${fmt(value(r))}</strong>${esc(label(r))}</span>
          <span class="rb-x">${esc(label(r))}</span>
        </div>`,
      )
      .join('')}
  </div>`;
}

function paintReports() {
  const r = report;
  const t = r.totals;
  // Días del rango completos (los días sin ventas también se ven)
  const days = [];
  for (let d = r.from; d <= r.to && days.length < 370; d = addDays(d, 1)) days.push(d);
  const byDay = new Map(r.byDay.map((x) => [x.day, x]));
  const dayRows = days.map((d) => byDay.get(d) || { day: d, orders: 0, sales: 0 });
  const hourRows = [];
  const byHour = new Map(r.byHour.map((x) => [x.hour, x.orders]));
  const hours = r.byHour.map((x) => x.hour);
  if (hours.length) for (let h = Math.min(...hours); h <= Math.max(...hours); h++) hourRows.push({ hour: h, orders: byHour.get(h) || 0 });
  const peak = r.byHour.reduce((a, b) => (b.orders > (a?.orders || 0) ? b : a), null);

  $('#rp-body').innerHTML = `
    <div class="kpis">
      <div class="kpi"><span>Ventas</span><strong>${soles(t.sales)}</strong><small>${t.orders} pedido${t.orders === 1 ? '' : 's'}</small></div>
      <div class="kpi"><span>Ticket promedio</span><strong>${soles(t.avgTicket)}</strong><small>por pedido</small></div>
      <div class="kpi"><span>Delivery</span><strong>${t.deliveries}</strong><small>${t.orders ? Math.round((t.deliveries / t.orders) * 100) : 0}% de los pedidos</small></div>
      <div class="kpi"><span>Calificación</span><strong>${t.rating == null ? '—' : `★ ${t.rating.toFixed(1)}`}</strong><small>${t.ratings} opinión${t.ratings === 1 ? '' : 'es'}</small></div>
      <div class="kpi muted-kpi"><span>Descuentos · Propinas</span><strong>${soles(t.discounts)} · ${soles(t.tips)}</strong><small>${t.cancelled} cancelado${t.cancelled === 1 ? '' : 's'}</small></div>
    </div>
    <div class="rp-grid">
      <section class="card rp-card wide">
        <h3>Ventas por día</h3>
        ${barChart(dayRows, { label: (x) => shortDay(x.day), value: (x) => x.sales, fmt: soles, empty: 'Sin ventas en estas fechas.' })}
      </section>
      <section class="card rp-card">
        <h3>Horas con más pedidos ${peak ? `<small>· pico a las ${peak.hour}:00</small>` : ''}</h3>
        ${barChart(hourRows, { label: (x) => `${x.hour}h`, value: (x) => x.orders, fmt: (n) => `${n} pedido${n === 1 ? '' : 's'}`, empty: 'Aún no hay pedidos.' })}
      </section>
      <section class="card rp-card">
        <h3>Cómo pagan</h3>
        ${
          r.byPayment.length
            ? `<table class="rp-table"><thead><tr><th>Forma de pago</th><th>Pedidos</th><th>Ventas</th></tr></thead><tbody>
              ${r.byPayment.map((p) => `<tr><td>${esc(p.label)}</td><td>${p.orders}</td><td>${soles(p.sales)}</td></tr>`).join('')}</tbody></table>`
            : '<p class="rp-none">Sin datos.</p>'
        }
      </section>
      <section class="card rp-card">
        <h3>Lo más pedido</h3>
        ${
          r.top.length
            ? `<ol class="rp-top">${r.top
                .map(
                  (x) => `<li><span class="rp-top-name">${esc(x.name)}</span><span class="rp-top-bar" style="--w:${(x.qty / r.top[0].qty) * 100}%"></span><span class="rp-top-n">${x.qty}</span></li>`,
                )
                .join('')}</ol>`
            : '<p class="rp-none">Sin datos.</p>'
        }
      </section>
      <section class="card rp-card">
        <h3>Opiniones de clientes</h3>
        ${
          r.reviews.length
            ? `<ul class="rp-reviews">${r.reviews
                .map(
                  (v) => `<li><span class="stars" aria-label="${v.rating} de 5 estrellas">${'★'.repeat(v.rating)}<i>${'★'.repeat(5 - v.rating)}</i></span>
                  <p>${v.comment ? esc(v.comment) : '<em>Sin comentario</em>'}</p><small>${esc(v.name)} · #${esc(v.number)}</small></li>`,
                )
                .join('')}</ul>`
            : '<p class="rp-none">Todavía no hay calificaciones en estas fechas.</p>'
        }
      </section>
    </div>`;
}

// Descarga para Excel (CSV con ; y BOM para que Excel en español abra bien los acentos)
function downloadCsv() {
  if (!report) return;
  const r = report;
  const rows = [
    ['Reporte Poke Pal', `${r.from} a ${r.to}`],
    [],
    ['Ventas', r.totals.sales.toFixed(2)],
    ['Pedidos', r.totals.orders],
    ['Ticket promedio', r.totals.avgTicket.toFixed(2)],
    ['Descuentos', r.totals.discounts.toFixed(2)],
    ['Propinas', r.totals.tips.toFixed(2)],
    ['Cancelados', r.totals.cancelled],
    [],
    ['Día', 'Pedidos', 'Ventas'],
    ...r.byDay.map((d) => [d.day, d.orders, d.sales.toFixed(2)]),
    [],
    ['Producto', 'Cantidad', 'Ventas'],
    ...r.top.map((x) => [x.name, x.qty, x.sales.toFixed(2)]),
    [],
    ['Forma de pago', 'Pedidos', 'Ventas'],
    ...r.byPayment.map((p) => [p.label, p.orders, p.sales.toFixed(2)]),
  ];
  const csv = '﻿' + rows.map((row) => row.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `reporte-pokepal-${r.from}-a-${r.to}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ============================================================
// Tienda: pausa, horario, formas de pago, Yape y WhatsApp
// ============================================================
let settings = null;
function initSettings() {
  $('#st-hours').innerHTML = DAYS.map(
    ([k, name]) => `<div class="hr-row" data-day="${k}">
      <span class="hr-day">${name}</span>
      <label class="switch"><input type="checkbox" class="hr-open" aria-label="Abre el ${name.toLowerCase()}" /><span></span></label>
      <input type="time" class="hr-from" aria-label="${name}: abre" />
      <span class="hr-sep">a</span>
      <input type="time" class="hr-to" aria-label="${name}: cierra" />
      <span class="hr-closed">Cerrado</span>
    </div>`,
  ).join('');
  $('#st-hours').addEventListener('change', (e) => {
    if (e.target.classList.contains('hr-open')) e.target.closest('.hr-row').classList.toggle('off', !e.target.checked);
  });
  $('#st-pause').addEventListener('click', async () => {
    const paused = !settings?.paused;
    const r = await save({ paused, pauseMessage: $('#st-pause-msg').value }, paused ? 'Pedidos en pausa: la tienda avisa a los clientes.' : '¡Volviste a recibir pedidos!');
    if (r) paintSettings();
  });
  $('#st-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const hours = {};
    document.querySelectorAll('#st-hours .hr-row').forEach((row) => {
      hours[row.dataset.day] = { open: $('.hr-from', row).value, close: $('.hr-to', row).value, closed: !$('.hr-open', row).checked };
    });
    const payments = [...document.querySelectorAll('#st-pays input:checked')].map((i) => i.value);
    const r = await save(
      { hours, payments, yapeNumber: $('#st-yape').value, yapeName: $('#st-yape-name').value, whatsapp: $('#st-wa').value, pauseMessage: $('#st-pause-msg').value },
      'Cambios guardados.',
    );
    if (r) paintSettings();
  });
}
async function save(patch, okMsg) {
  try {
    settings = await ctx.api('/store/settings', { method: 'PUT', body: patch });
    ctx.toast(okMsg);
    return settings;
  } catch (err) {
    if (err.message !== 'sesión') ctx.toast(err.message, true);
    return null;
  }
}
async function loadSettings() {
  try {
    settings = await ctx.api('/store/settings');
    paintSettings();
  } catch (err) {
    if (err.message !== 'sesión') ctx.toast(err.message, true);
  }
}
function paintSettings() {
  const s = settings;
  const st = s.status;
  const box = $('#st-state');
  box.className = `st-state ${st.open ? 'open' : st.reason}`;
  document.getElementById('store-dot').hidden = st.open;
  box.innerHTML = `<span class="st-dot" aria-hidden="true"></span><div><strong>${st.open ? 'Recibiendo pedidos' : st.reason === 'paused' ? 'Pedidos en pausa' : 'Cerrado por horario'}</strong><small>${esc(st.message)}</small></div>`;
  $('#st-pause').textContent = s.paused ? '▶ Volver a recibir pedidos' : '⏸ Pausar pedidos ahora';
  $('#st-pause').classList.toggle('primary', s.paused);
  $('#st-pause').classList.toggle('danger', !s.paused);
  $('#st-pause-msg').value = s.pauseMessage || '';
  for (const [k] of DAYS) {
    const row = $(`#st-hours [data-day="${k}"]`);
    const h = s.hours[k];
    $('.hr-open', row).checked = !h.closed;
    $('.hr-from', row).value = h.open;
    $('.hr-to', row).value = h.close;
    row.classList.toggle('off', h.closed);
  }
  $('#st-pays').innerHTML = Object.entries(s.paymentLabels)
    .map(([id, label]) => `<label class="chk"><input type="checkbox" value="${id}" ${s.payments.includes(id) ? 'checked' : ''} /> ${esc(label)}</label>`)
    .join('');
  $('#st-yape').value = s.yapeNumber || '';
  $('#st-yape-name').value = s.yapeName || '';
  $('#st-wa').value = s.whatsapp || '';
}

// ============================================================
// Cupones
// ============================================================
function initCoupons() {
  const kindSeg = $('#cp-kind');
  kindSeg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-kind]');
    if (!b) return;
    kindSeg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    $('#cp-unit').textContent = b.dataset.kind === 'pct' ? '%' : 'S/';
  });
  $('#cp-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const kind = kindSeg.querySelector('[aria-pressed="true"]').dataset.kind;
    try {
      const c = await ctx.api('/store/coupons', {
        method: 'POST',
        body: {
          code: $('#cp-code').value,
          kind,
          value: $('#cp-value').value,
          minSubtotal: $('#cp-min').value,
          maxUses: $('#cp-max').value,
          expiresAt: $('#cp-exp').value,
        },
      });
      ctx.toast(`Cupón ${c.code} creado.`);
      e.target.reset();
      loadCoupons();
    } catch (err) {
      if (err.message !== 'sesión') ctx.toast(err.message, true);
    }
  });
  $('#cp-list').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const code = b.closest('[data-code]').dataset.code;
    try {
      if (b.dataset.act === 'toggle') await ctx.api(`/store/coupons/${encodeURIComponent(code)}/active`, { method: 'PUT', body: { active: b.dataset.on !== '1' } });
      if (b.dataset.act === 'del') {
        if (!(await ctx.confirmBox(`¿Borrar el cupón ${code}?`, 'Los pedidos que ya lo usaron no cambian.', 'Sí, borrar', true))) return;
        await ctx.api(`/store/coupons/${encodeURIComponent(code)}`, { method: 'DELETE' });
      }
      loadCoupons();
    } catch (err) {
      if (err.message !== 'sesión') ctx.toast(err.message, true);
    }
  });
}
async function loadCoupons() {
  try {
    const list = await ctx.api('/store/coupons');
    $('#cp-list').innerHTML = list.length
      ? list
          .map((c) => {
            const used = c.maxUses != null ? `${c.uses} de ${c.maxUses} usos` : `${c.uses} uso${c.uses === 1 ? '' : 's'}`;
            const expired = c.expiresAt && new Date(c.expiresAt) < new Date();
            return `<li class="cp-item ${c.active && !expired ? '' : 'off'}" data-code="${esc(c.code)}">
              <span class="cp-code">${esc(c.code)}</span>
              <span class="cp-val">${c.kind === 'pct' ? `${c.value}%` : soles(c.value)} de descuento${c.minSubtotal ? ` · desde ${soles(c.minSubtotal)}` : ''}</span>
              <small>${used}${c.expiresAt ? ` · ${expired ? 'venció' : 'vence'} el ${new Date(c.expiresAt).toLocaleDateString('es-PE')}` : ''}</small>
              <span class="cp-acts">
                <button type="button" class="btn ghost small" data-act="toggle" data-on="${c.active ? 1 : 0}">${c.active ? 'Pausar' : 'Activar'}</button>
                <button type="button" class="btn ghost small danger-text" data-act="del" aria-label="Borrar ${esc(c.code)}">Borrar</button>
              </span>
            </li>`;
          })
          .join('')
      : '<li class="rp-none">Aún no hay cupones. Crea el primero, por ejemplo PRIMERA10.</li>';
  } catch (err) {
    if (err.message !== 'sesión') ctx.toast(err.message, true);
  }
}

// ============================================================
// Clientes: buscar y mandar un enlace para cambiar la contraseña
// ============================================================
function initCustomers() {
  let t = null;
  $('#cl-q').addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(searchCustomers, 250);
  });
  $('#cl-list').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-reset]');
    if (!b) return;
    try {
      const r = await ctx.api(`/store/customers/${b.dataset.reset}/reset`, { method: 'POST', body: {} });
      const link = `${location.origin}${r.path}`;
      const digits = String(r.customer.phone).replace(/\D/g, '');
      const msg = `Hola ${r.customer.name.split(/\s+/)[0]}, para cambiar tu contraseña de Poke Pal (usuario @${r.customer.username}) abre este enlace: ${link}\nVence en ${r.minutes} minutos.`;
      const box = b.closest('li').querySelector('.cl-link');
      box.hidden = false;
      box.innerHTML = `<input type="text" readonly value="${esc(link)}" aria-label="Enlace para cambiar la contraseña" />
        <button type="button" class="btn ghost small" data-copy>Copiar</button>
        <a class="btn primary small" target="_blank" rel="noopener" href="https://wa.me/${digits.length === 9 ? '51' + digits : digits}?text=${encodeURIComponent(msg)}">Enviar por WhatsApp</a>
        <small>Sirve una sola vez y vence en ${r.minutes} minutos.</small>`;
      box.querySelector('[data-copy]').addEventListener('click', () => {
        navigator.clipboard?.writeText(link);
        ctx.toast('Enlace copiado.');
      });
    } catch (err) {
      if (err.message !== 'sesión') ctx.toast(err.message, true);
    }
  });
}
async function searchCustomers() {
  const q = $('#cl-q').value.trim();
  if (q.length < 2) {
    $('#cl-list').innerHTML = '';
    return;
  }
  try {
    const list = await ctx.api(`/store/customers?q=${encodeURIComponent(q)}`);
    $('#cl-list').innerHTML = list.length
      ? list
          .map(
            (c) => `<li class="cl-item">
              <span class="cl-ava" aria-hidden="true">${esc(c.name.charAt(0).toUpperCase())}</span>
              <div class="cl-txt"><strong>${esc(c.name)}</strong><small>@${esc(c.username)} · ${esc(c.phone)} · ${c.orders} pedido${c.orders === 1 ? '' : 's'}</small></div>
              <button type="button" class="btn ghost small" data-reset="${c.id}">🔑 Enlace para nueva contraseña</button>
              <div class="cl-link" hidden></div>
            </li>`,
          )
          .join('')
      : '<li class="rp-none">No encontramos clientes con ese dato.</li>';
  } catch (err) {
    if (err.message !== 'sesión') ctx.toast(err.message, true);
  }
}

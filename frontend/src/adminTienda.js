// Panel del dueño: Reportes, Tienda (horario, pausa y pagos), Cupones y Clientes.
import { toCsv } from './csv.js';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const soles = (n) => `S/ ${Number(n || 0).toFixed(2)}`;
/** Celular peruano de 9 dígitos → 51 + número (para wa.me). */
const waNumber = (phone) => {
  const d = String(phone || '').replace(/\D/g, '');
  return d.length === 9 ? `51${d}` : d;
};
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
  initCombos();
  initStockAlerts();
}

/** Se llama al mostrar cada vista. */
export function showTiendaView(view) {
  if (view === 'reportes') loadReports();
  if (view === 'tienda') {
    loadSettings();
    loadCombos();
  }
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
  // Opiniones: el dueño elige cuáles se ven en la tienda (con nombre corto, ej. "Rosa Q.")
  $('#rp-body').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pub]');
    if (!b) return;
    const v = report?.reviews.find((x) => x.number === b.dataset.pub);
    if (!v) return;
    b.disabled = true;
    try {
      await ctx.api(`/store/reviews/${encodeURIComponent(v.number)}`, { method: 'PUT', body: { public: !v.public } });
      v.public = !v.public;
      ctx.toast(v.public ? 'Listo: esta opinión ya se ve en la tienda.' : 'Opinión quitada de la tienda.');
      paintReports();
    } catch (err) {
      b.disabled = false;
      if (err.message !== 'sesión') ctx.toast(err.message, true);
    }
  });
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
  // Lunes a domingo (MySQL: 1 = domingo)
  const WD = ['', 'Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const byWd = new Map((r.byWeekday || []).map((x) => [x.day, x]));
  const wdRows = [2, 3, 4, 5, 6, 7, 1].map((d) => byWd.get(d) || { day: d, orders: 0, sales: 0 });
  const bestWd = wdRows.reduce((a, b) => (b.sales > (a?.sales || 0) ? b : a), null);
  const list = (rows, html, empty) => (rows?.length ? html : `<p class="rp-none">${empty}</p>`);
  const waMsg = (name) =>
    encodeURIComponent(`¡Hola ${String(name).split(/\s+/)[0]}! Te extrañamos en Poke Pal 🍛. Te regalamos un descuento para tu próximo pedido. ¡Te esperamos!`);

  $('#rp-body').innerHTML = `
    <div class="kpis">
      <div class="kpi"><span>Ventas</span><strong>${soles(t.sales)}</strong><small>${t.orders} pedido${t.orders === 1 ? '' : 's'}</small></div>
      <div class="kpi"><span>Ticket promedio</span><strong>${soles(t.avgTicket)}</strong><small>por pedido</small></div>
      <div class="kpi"><span>Delivery</span><strong>${t.deliveries}</strong><small>${t.orders ? Math.round((t.deliveries / t.orders) * 100) : 0}% de los pedidos</small></div>
      <div class="kpi"><span>Calificación</span><strong>${t.rating == null ? '—' : `★ ${t.rating.toFixed(1)}`}</strong><small>${t.ratings} opinión${t.ratings === 1 ? '' : 'es'}</small></div>
      ${r.points ? `<div class="kpi muted-kpi"><span>⭐ Puntos</span><strong>${r.points.earned} ganados</strong><small>${r.points.used} canjeados · −${soles(r.points.value)}</small></div>` : ''}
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
        <h3>Días con más ventas ${bestWd?.sales ? `<small>· el mejor: ${WD[bestWd.day]}</small>` : ''}</h3>
        ${barChart(wdRows, { label: (x) => WD[x.day], value: (x) => x.sales, fmt: soles, empty: 'Aún no hay ventas.' })}
      </section>
      <section class="card rp-card">
        <h3>Menús y combos vendidos</h3>
        ${list(
          r.combos,
          `<table class="rp-table"><thead><tr><th>Combo</th><th>Vendidos</th><th>Ventas</th></tr></thead><tbody>${(r.combos || [])
            .map((c) => `<tr><td>${esc(c.name)}</td><td>${c.qty}</td><td>${soles(c.sales)}</td></tr>`)
            .join('')}</tbody></table>`,
          'Todavía no se vendieron combos en estas fechas. Crea uno en Tienda → Menú del día.',
        )}
      </section>
      <section class="card rp-card">
        <h3>Lo que se pide junto <small>· ideas para combos</small></h3>
        ${list(
          r.pairs,
          `<ul class="rp-pairs">${(r.pairs || [])
            .map((p) => `<li><span>${esc(p.a)} <b>+</b> ${esc(p.b)}</span><small>${p.orders} pedidos</small></li>`)
            .join('')}</ul>`,
          'Aún no hay suficientes pedidos para ver qué se pide junto.',
        )}
      </section>
      <section class="card rp-card">
        <h3>Lo que más piden en las notas</h3>
        ${list(
          r.notes,
          `<ul class="rp-pairs">${(r.notes || []).map((x) => `<li><span>📝 ${esc(x.note)}</span><small>${x.times} vez${x.times === 1 ? '' : 'es'}</small></li>`).join('')}</ul>
          <p class="rp-tip">Si una nota se repite mucho (ej. "sin cebolla"), quizá conviene cambiar la receta o ofrecerlo como opción.</p>`,
          'Sin notas en estas fechas.',
        )}
      </section>
      <section class="card rp-card wide">
        <h3>Clientes que dejaron de pedir <small>· 2 pedidos o más, nada en ${r.lostDays || 21} días</small></h3>
        ${list(
          r.lost,
          `<table class="rp-table"><thead><tr><th>Cliente</th><th>Pedidos</th><th>Gastó</th><th>Último</th><th></th></tr></thead><tbody>${(r.lost || [])
            .map(
              (c) => `<tr><td>${esc(c.name)}</td><td>${c.orders}</td><td>${soles(c.spent)}</td><td>${esc(new Date(c.last).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' }))}</td>
              <td><a class="btn ghost small" href="https://wa.me/${esc(waNumber(c.phone))}?text=${waMsg(c.name)}" target="_blank" rel="noopener">WhatsApp ↗</a></td></tr>`,
            )
            .join('')}</tbody></table><p class="rp-tip">Crea un cupón en <b>Cupones</b> y mándaselo para que vuelvan.</p>`,
          '¡Bien! Ningún cliente frecuente ha dejado de pedir.',
        )}
      </section>
      <section class="card rp-card">
        <h3>Opiniones de clientes</h3>
        ${
          r.reviews.length
            ? `<ul class="rp-reviews">${r.reviews
                .map(
                  (v) => `<li><span class="stars" aria-label="${v.rating} de 5 estrellas">${'★'.repeat(v.rating)}<i>${'★'.repeat(5 - v.rating)}</i></span>
                  <p>${v.comment ? esc(v.comment) : '<em>Sin comentario</em>'}</p><small>${esc(v.name)} · #${esc(v.number)}</small>${
                    v.comment
                      ? `<button type="button" class="btn ghost small rp-pub${v.public ? ' on' : ''}" data-pub="${esc(v.number)}" aria-pressed="${v.public}">${v.public ? '✓ Se ve en la tienda' : 'Mostrar en la tienda'}</button>`
                      : ''
                  }</li>`,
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
    [],
    ['Combo', 'Vendidos', 'Ventas'],
    ...(r.combos || []).map((c) => [c.name, c.qty, c.sales.toFixed(2)]),
    [],
    ['Se piden juntos', '', 'Pedidos'],
    ...(r.pairs || []).map((p) => [p.a, p.b, p.orders]),
    [],
    ['Nota', 'Veces'],
    ...(r.notes || []).map((x) => [x.note, x.times]),
  ];
  const csv = toCsv(rows); // a prueba de fórmulas: las notas las escriben los clientes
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
  $('#sr-save').addEventListener('click', async () => {
    const on = $('#sr-on').checked;
    const time = $('#sr-time').value;
    const r = await save({ stockReset: { on, time } }, on ? `Listo: las bandejas se llenarán solas cada día a las ${time}.` : 'Ya no se llenan solas.');
    if (r) paintSettings();
  });
  $('#sr-now').addEventListener('click', async () => {
    const ok = await ctx.confirmBox('Llenar las bandejas ahora', 'Cada producto con stock vuelve a su cantidad normal del día. Lo que ya se vendió hoy no cambia.', 'Sí, llenar');
    if (!ok) return;
    try {
      const r = await ctx.api('/store/stock-reset', { method: 'POST' });
      ctx.toast(r.refilled ? `Bandejas llenas: ${r.refilled} producto${r.refilled === 1 ? '' : 's'}.` : 'Las bandejas ya estaban llenas.');
      loadSettings();
      refreshStockAlerts();
    } catch (err) {
      if (err.message !== 'sesión') ctx.toast(err.message, true);
    }
  });
  $('#lo-on').addEventListener('change', async (e) => {
    const r = await save({ loyalty: e.target.checked }, e.target.checked ? 'Puntos activos: tus clientes ya los ven.' : 'Puntos desactivados (los clientes conservan los que tienen).');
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
  // Llenar bandejas y puntos
  $('#sr-on').checked = Boolean(s.stockReset?.on);
  $('#sr-time').value = s.stockReset?.time || '10:30';
  $('#lo-on').checked = s.loyalty !== false;
  const last = s.stockResetAt ? new Date(s.stockResetAt) : null;
  $('#sr-last').textContent = last
    ? `Última vez: ${last.toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'short' })} a las ${last.toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit' })}.`
    : 'Todavía no se han llenado desde aquí.';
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
              <div class="cl-txt"><strong>${esc(c.name)}</strong><small>@${esc(c.username)} · ${esc(c.phone)} · ${c.orders} pedido${c.orders === 1 ? '' : 's'} · ⭐ ${Number(c.points || 0)} pts</small></div>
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


// ============================================================
// Menú del día y combos
// ============================================================
let combos = [];
let pub = null; // carta pública (platos y productos disponibles) para armar combos
let editing = null; // índice del combo que se edita (-1 = nuevo)
let pick = { portions: [], extras: [] };

async function loadPublicMenu() {
  const r = await fetch('/api/menu');
  if (!r.ok) throw new Error('No se pudo leer la carta.');
  pub = await r.json();
  pub.byId = new Map(pub.categories.flatMap((c) => c.items.map((it) => [it.id, { ...it, kind: c.kind, cat: c.name }])));
}
async function loadCombos() {
  try {
    const [r] = await Promise.all([ctx.api('/store/combos'), loadPublicMenu()]);
    combos = r.combos;
    paintCombos();
  } catch (err) {
    if (err.message !== 'sesión') ctx.toast(err.message, true);
  }
}
const nameOf = (id) => pub?.byId.get(id)?.name || id;
const plateOf = (id) => pub?.plates.find((p) => p.id === id);

function paintCombos() {
  const list = $('#cb-list');
  if (!combos.length) {
    list.innerHTML = '<p class="muted cb-empty">Aún no tienes combos. Crea tu menú del día: los clientes lo piden con un toque.</p>';
    return;
  }
  list.innerHTML = combos
    .map((c, i) => {
      const save = c.regular != null && c.regular > c.price ? c.regular - c.price : 0;
      const state = c.broken
        ? '<span class="pill warn">Revisar: algo ya no está en la carta</span>'
        : !c.active
          ? '<span class="pill">Oculto</span>'
          : c.today === false
            ? '<span class="pill">Hoy no sale</span>'
            : c.soldOut
              ? '<span class="pill warn">Agotado hoy</span>'
              : '<span class="pill ok">En la carta hoy</span>';
      return `<article class="cb-row${c.active ? '' : ' off'}" data-i="${i}">
        <div class="cb-main">
          <strong>${esc(c.name)}</strong> ${state}
          <p>${esc(c.portions.map(nameOf).join(', '))}${c.extras.length ? ` <b>+</b> ${esc(c.extras.map(nameOf).join(', '))}` : ''} <span class="muted">· ${esc(plateOf(c.plateId)?.name || 'plato')}</span></p>
          <p class="cb-when">📅 ${esc(daysText(c.days))}</p>
        </div>
        <div class="cb-price"><strong>${soles(c.price)}</strong>${save ? `<small>antes ${soles(c.regular)}</small>` : ''}</div>
        <div class="cb-btns">
          <button type="button" class="btn ghost small" data-cb-toggle>${c.active ? 'Ocultar' : 'Mostrar'}</button>
          <button type="button" class="btn ghost small" data-cb-edit>Editar</button>
          <button type="button" class="btn danger ghost small" data-cb-del aria-label="Borrar ${esc(c.name)}">Borrar</button>
        </div>
      </article>`;
    })
    .join('');
}

const rawCombo = (c) => ({ id: c.id, name: c.name, desc: c.desc || '', price: c.price, plateId: c.plateId, portions: c.portions, extras: c.extras, active: c.active, days: c.days || [] });
// Lunes primero (como en el horario)
const daysText = (days) => (!days?.length ? 'Todos los días' : DAYS.filter(([k]) => days.includes(k)).map(([, n]) => n.slice(0, 3)).join(', '));
async function saveCombos(next, okMsg) {
  try {
    const r = await ctx.api('/store/combos', { method: 'PUT', body: { combos: next.map(rawCombo) } });
    combos = r.combos;
    paintCombos();
    ctx.toast(okMsg);
    return true;
  } catch (err) {
    if (err.message !== 'sesión') ctx.toast(err.message, true);
    return false;
  }
}

function openComboForm(i) {
  editing = i;
  const c = i >= 0 ? combos[i] : null;
  const plates = pub.plates;
  $('#cb-plate').innerHTML = plates.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${p.zones.length} porciones</option>`).join('');
  $('#cb-name').value = c?.name || '';
  $('#cb-price').value = c?.price ?? '';
  $('#cb-desc').value = c?.desc || '';
  $('#cb-plate').value = c?.plateId || (plates.find((p) => p.zones.length === 3) || plates[0]).id;
  $('#cb-active').checked = c ? c.active : true;
  pick = { portions: [...(c?.portions || [])], extras: [...(c?.extras || [])] };
  const on = c?.days?.length ? c.days : DAYS.map(([k]) => k);
  $('#cb-days').innerHTML = DAYS.map(
    ([k, n]) => `<label class="cb-day"><input type="checkbox" value="${k}" ${on.includes(k) ? 'checked' : ''} /><span>${n.slice(0, 3)}</span></label>`,
  ).join('');
  paintPick();
  $('#cb-form').hidden = false;
  $('#cb-new').hidden = true;
  $('#cb-name').focus();
}
function closeComboForm() {
  editing = null;
  $('#cb-form').hidden = true;
  $('#cb-new').hidden = false;
}
function paintPick() {
  const plate = plateOf($('#cb-plate').value);
  const zones = plate?.zones.length || 0;
  if (pick.portions.length > zones) pick.portions = pick.portions.slice(0, zones);
  const portionCats = pub.categories.filter((c) => c.kind === 'porcion' && c.items.length);
  const count = (id) => pick.portions.filter((x) => x === id).length;
  $('#cb-portions').innerHTML = portionCats
    .map(
      (cat) => `<div class="cb-cat"><span>${esc(cat.name)}</span>${cat.items
        .map((it) => {
          const n = count(it.id);
          return `<span class="cb-chip${n ? ' on' : ''}"><button type="button" data-padd="${esc(it.id)}" aria-label="Agregar ${esc(it.name)}">${esc(it.name)}${n ? ` <b>×${n}</b>` : ''}</button>${
            n ? `<button type="button" class="cb-minus" data-prem="${esc(it.id)}" aria-label="Quitar ${esc(it.name)}">−</button>` : ''
          }</span>`;
        })
        .join('')}</div>`,
    )
    .join('');
  $('#cb-pn').textContent = `· ${pick.portions.length} de ${zones}`;
  const extraCats = pub.categories.filter((c) => c.kind === 'extra' && c.items.length);
  $('#cb-extras').innerHTML = extraCats
    .map(
      (cat) => `<div class="cb-cat"><span>${esc(cat.name)}</span>${cat.items
        .map((it) => {
          const on = pick.extras.includes(it.id);
          return `<span class="cb-chip${on ? ' on' : ''}"><button type="button" data-xtog="${esc(it.id)}" aria-pressed="${on}">${on ? '✓ ' : ''}${esc(it.name)}</button></span>`;
        })
        .join('')}</div>`,
    )
    .join('');
  // Precio normal vs. precio del combo
  const regular = (plate?.price || 0) + [...pick.portions, ...pick.extras].reduce((sum, id) => sum + (pub.byId.get(id)?.price || 0), 0);
  const price = Number($('#cb-price').value) || 0;
  const calc = $('#cb-calc');
  if (!pick.portions.length) calc.textContent = 'Elige las porciones del plato.';
  else if (price && price >= regular) {
    calc.innerHTML = `Precio normal ${soles(regular)} · <b class="warn">el combo no tiene descuento</b>`;
  } else calc.innerHTML = `Precio normal ${soles(regular)}${price ? ` · el cliente ahorra <b>${soles(regular - price)}</b>` : ''}`;
}

function initCombos() {
  $('#cb-new').addEventListener('click', async () => {
    if (!pub) await loadCombos();
    if (pub) openComboForm(-1);
  });
  $('#cb-cancel').addEventListener('click', closeComboForm);
  $('#cb-plate').addEventListener('change', paintPick);
  $('#cb-price').addEventListener('input', paintPick);
  $('#cb-form').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const zones = plateOf($('#cb-plate').value)?.zones.length || 0;
    if (b.dataset.padd) {
      if (pick.portions.length >= zones) return ctx.toast(`Ese plato tiene ${zones} divisiones. Quita una porción o elige un plato más grande.`, true);
      pick.portions.push(b.dataset.padd);
    } else if (b.dataset.prem) {
      pick.portions.splice(pick.portions.lastIndexOf(b.dataset.prem), 1);
    } else if (b.dataset.xtog) {
      const id = b.dataset.xtog;
      if (pick.extras.includes(id)) pick.extras = pick.extras.filter((x) => x !== id);
      else if (pick.extras.length >= 4) return ctx.toast('Máximo 4 cosas incluidas por combo.', true);
      else pick.extras.push(id);
    } else return;
    paintPick();
    $(`[data-padd="${b.dataset.padd || b.dataset.prem}"], [data-xtog="${b.dataset.xtog}"]`)?.focus();
  });
  $('#cb-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = {
      id: editing >= 0 ? combos[editing].id : '',
      name: $('#cb-name').value,
      desc: $('#cb-desc').value,
      price: Number($('#cb-price').value),
      plateId: $('#cb-plate').value,
      portions: pick.portions,
      extras: pick.extras,
      active: $('#cb-active').checked,
      days: [...document.querySelectorAll('#cb-days input:checked')].map((i) => i.value),
    };
    if (!c.portions.length) return ctx.toast('Elige al menos una porción.', true);
    if (!c.days.length) return ctx.toast('Elige al menos un día.', true);
    const next = [...combos];
    if (editing >= 0) next[editing] = c;
    else next.push(c);
    if (await saveCombos(next, editing >= 0 ? 'Combo actualizado.' : '¡Combo creado! Ya sale en la carta del Bufé.')) closeComboForm();
  });
  $('#cb-list').addEventListener('click', async (e) => {
    const row = e.target.closest('.cb-row');
    if (!row) return;
    const i = Number(row.dataset.i);
    if (e.target.closest('[data-cb-edit]')) return openComboForm(i);
    if (e.target.closest('[data-cb-toggle]')) {
      const next = combos.map((c, j) => (j === i ? { ...c, active: !c.active } : c));
      return saveCombos(next, next[i].active ? 'El combo ya sale en la carta.' : 'Combo oculto.');
    }
    if (e.target.closest('[data-cb-del]')) {
      const ok = await ctx.confirmBox(`Borrar ${combos[i].name}`, 'Deja de salir en la carta. Los pedidos que ya se hicieron no cambian.', 'Sí, borrar', true);
      if (ok) saveCombos(combos.filter((_, j) => j !== i), 'Combo borrado.');
    }
  });
}

// ============================================================
// Aviso de stock bajo (se revisa solo, en cualquier vista)
// ============================================================
let alerts = { threshold: 5, items: [] };
let seenLow = null; // ids ya avisados (para avisar solo lo nuevo)
let stockTimer = 0;

async function checkStock() {
  if (document.hidden || document.getElementById('app')?.hidden) return;
  try {
    alerts = await ctx.api('/store/stock-alerts');
  } catch {
    return;
  }
  const ids = new Set(alerts.items.map((it) => it.id));
  if (seenLow) {
    const fresh = alerts.items.filter((it) => !seenLow.has(it.id));
    if (fresh.length) {
      const it = fresh[0];
      ctx.toast(it.stockLeft <= 0 ? `Se acabó ${it.name}.` : `Stock bajo: quedan ${it.stockLeft} de ${it.name}.`, true);
    }
  }
  seenLow = ids;
  paintStock();
}
function paintStock() {
  const box = $('#stock-alert');
  const badge = $('#stock-badge');
  const n = alerts.items.length;
  badge.hidden = !n;
  badge.textContent = n ? String(n) : '';
  badge.title = n ? `${n} producto${n === 1 ? '' : 's'} con stock bajo` : '';
  box.hidden = !n;
  if (!n) return;
  const out = alerts.items.filter((it) => it.stockLeft <= 0).length;
  box.innerHTML = `<div class="sa-head"><strong>⚠️ Se está acabando</strong>
      <span class="muted">${out ? `${out} agotado${out === 1 ? '' : 's'} · ` : ''}aviso cuando quedan ${alerts.threshold} o menos</span>
      <label class="sa-th">Avisar con <input id="sa-th" type="number" min="0" max="99" value="${alerts.threshold}" aria-label="Avisar cuando queden estas porciones o menos" /> o menos</label></div>
    <ul class="sa-list">${alerts.items
      .map(
        (it) => `<li class="${it.stockLeft <= 0 ? 'out' : ''}" data-id="${esc(it.id)}" data-total="${it.stockTotal}" data-left="${it.stockLeft}">
          <span class="sa-name"><b>${esc(it.name)}</b><small>${esc(it.category)}</small></span>
          <span class="sa-left">${it.stockLeft <= 0 ? 'Agotado' : `Quedan <b>${it.stockLeft}</b>`}</span>
          <span class="sa-acts"><button type="button" class="btn ghost small" data-add="5">+5</button><button type="button" class="btn ghost small" data-add="10">+10</button>${
            it.stockLeft > 0 ? '<button type="button" class="btn danger ghost small" data-out>Agotado</button>' : ''
          }</span></li>`,
      )
      .join('')}</ul>`;
}
async function setStock(id, total, left, msg) {
  try {
    await ctx.api(`/items/${encodeURIComponent(id)}/stock`, { method: 'PUT', body: { total, left } });
    ctx.toast(msg);
    seenLow?.delete(id);
    await checkStock();
  } catch (err) {
    if (err.message !== 'sesión') ctx.toast(err.message, true);
  }
}
function initStockAlerts() {
  $('#stock-alert').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]');
    const b = e.target.closest('button');
    if (!li || !b) return;
    const name = li.querySelector('.sa-name b').textContent;
    const total = Number(li.dataset.total);
    const left = Number(li.dataset.left);
    b.disabled = true;
    if (b.dataset.add) {
      const add = Number(b.dataset.add);
      return setStock(li.dataset.id, Math.max(total, left + add), left + add, `${name}: ahora quedan ${left + add}.`);
    }
    if (b.hasAttribute('data-out')) setStock(li.dataset.id, total, 0, `${name} marcado como agotado.`);
  });
  $('#stock-alert').addEventListener('change', async (e) => {
    if (e.target.id !== 'sa-th') return;
    const v = Math.max(0, Math.min(99, Math.round(Number(e.target.value) || 0)));
    try {
      await ctx.api('/store/settings', { method: 'PUT', body: { lowStock: v } });
      ctx.toast(`Te avisamos cuando queden ${v} o menos.`);
      await checkStock();
    } catch (err) {
      if (err.message !== 'sesión') ctx.toast(err.message, true);
    }
  });
  clearInterval(stockTimer);
  stockTimer = setInterval(checkStock, 20_000);
  document.addEventListener('visibilitychange', () => !document.hidden && checkStock());
  setTimeout(checkStock, 1500);
}
/** Al entrar al panel: revisar el stock enseguida. */
export const refreshStockAlerts = () => checkStock();

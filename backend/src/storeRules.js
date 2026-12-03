// Reglas puras de la tienda: horario de atención, pausa, formas de pago y cupones.
// Todo se calcula en hora de Lima, aunque el servidor esté en otra zona.

export const TIME_ZONE = 'America/Lima';
export const DAYS = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab'];
export const DAY_NAMES = { dom: 'domingo', lun: 'lunes', mar: 'martes', mie: 'miércoles', jue: 'jueves', vie: 'viernes', sab: 'sábado' };

/** Horario por defecto: todos los días de 11:00 a 22:00. */
export const DEFAULT_HOURS = Object.fromEntries(DAYS.map((d) => [d, { open: '11:00', close: '22:00', closed: false }]));

/** Formas de pago. Todas se cobran al entregar o recoger (el pago en línea se suma cuando haya pasarela). */
export const PAYMENT_METHODS = {
  cash: 'Efectivo',
  yape: 'Yape / Plin',
  card: 'Tarjeta (POS al entregar)',
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

/** Limpia el horario que manda el panel. Devuelve { ok, value } o { ok: false, error }. */
export function normalizeHours(input) {
  if (!input || typeof input !== 'object') return { ok: false, error: 'Horario no válido.' };
  const out = {};
  for (const d of DAYS) {
    const v = input[d] || {};
    const closed = Boolean(v.closed);
    const open = String(v.open || '');
    const close = String(v.close || '');
    if (!closed) {
      if (!HHMM.test(open) || !HHMM.test(close)) return { ok: false, error: `Revisa la hora del ${DAY_NAMES[d]} (formato 09:30).` };
      if (open === close) return { ok: false, error: `El ${DAY_NAMES[d]} abre y cierra a la misma hora.` };
    }
    out[d] = { open: HHMM.test(open) ? open : '11:00', close: HHMM.test(close) ? close : '22:00', closed };
  }
  return { ok: true, value: out };
}

/** Día de la semana y minutos desde medianoche en Lima. */
export function limaClock(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const day = { Sun: 'dom', Mon: 'lun', Tue: 'mar', Wed: 'mie', Thu: 'jue', Fri: 'vie', Sat: 'sab' }[parts.weekday];
  return { day, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** ¿Está abierto ese día a esa hora? Soporta horarios que pasan la medianoche (18:00 → 02:00). */
function openAt(hours, day, minutes) {
  const h = hours[day];
  const prev = hours[DAYS[(DAYS.indexOf(day) + 6) % 7]];
  // Lo que quedó de ayer después de medianoche
  if (prev && !prev.closed && toMin(prev.close) < toMin(prev.open) && minutes < toMin(prev.close)) return true;
  if (!h || h.closed) return false;
  const o = toMin(h.open);
  const c = toMin(h.close);
  return c > o ? minutes >= o && minutes < c : minutes >= o;
}

/** Próxima apertura en texto ("hoy a las 11:00", "mañana a las 11:00", "el lunes a las 11:00"). */
function nextOpening(hours, day, minutes) {
  const i = DAYS.indexOf(day);
  for (let k = 0; k < 8; k++) {
    const d = DAYS[(i + k) % 7];
    const h = hours[d];
    if (!h || h.closed) continue;
    if (k === 0 && toMin(h.open) <= minutes) continue;
    const when = k === 0 ? 'hoy' : k === 1 ? 'mañana' : `el ${DAY_NAMES[d]}`;
    return `${when} a las ${h.open}`;
  }
  return null;
}

/**
 * Estado de la tienda para los clientes.
 * settings: { hours, paused, pauseMessage }
 * → { open, reason: 'open'|'paused'|'closed', message, nextOpen }
 */
export function storeStatus(settings, now = new Date()) {
  const hours = settings.hours || DEFAULT_HOURS;
  if (settings.paused) {
    return {
      open: false,
      reason: 'paused',
      message: settings.pauseMessage?.trim() || 'Estamos con muchos pedidos. Volvemos a atender en unos minutos.',
      nextOpen: null,
    };
  }
  const { day, minutes } = limaClock(now);
  if (openAt(hours, day, minutes)) {
    const h = hours[day];
    return { open: true, reason: 'open', message: h && !h.closed ? `Abierto hasta las ${h.close}` : 'Abierto', nextOpen: null };
  }
  const nextOpen = nextOpening(hours, day, minutes);
  return { open: false, reason: 'closed', message: nextOpen ? `Cerrado ahora. Abrimos ${nextOpen}.` : 'Cerrado por ahora.', nextOpen };
}

// ------------------------------------------------------------
// Cupones
// ------------------------------------------------------------
export const COUPON_RE = /^[A-Z0-9]{3,20}$/;
export const cleanCode = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, '');
const round2 = (n) => Math.round(n * 100) / 100;

/** Valida un cupón nuevo del panel. Devuelve { ok, value } o { ok: false, error }. */
export function normalizeCoupon(body) {
  const code = cleanCode(body.code);
  if (!COUPON_RE.test(code)) return { ok: false, error: 'El código lleva de 3 a 20 letras o números, sin espacios.' };
  const kind = body.kind === 'amount' ? 'amount' : 'pct';
  const value = Number(body.value);
  if (!Number.isFinite(value) || value <= 0) return { ok: false, error: 'Escribe cuánto descuenta.' };
  if (kind === 'pct' && value > 90) return { ok: false, error: 'El porcentaje máximo es 90%.' };
  if (kind === 'amount' && value > 500) return { ok: false, error: 'El descuento máximo es S/ 500.' };
  const minSubtotal = body.minSubtotal === '' || body.minSubtotal == null ? 0 : Number(body.minSubtotal);
  if (!Number.isFinite(minSubtotal) || minSubtotal < 0) return { ok: false, error: 'Compra mínima no válida.' };
  const maxUses = body.maxUses === '' || body.maxUses == null ? null : Math.floor(Number(body.maxUses));
  if (maxUses != null && (!Number.isFinite(maxUses) || maxUses < 1)) return { ok: false, error: 'Usos máximos no válidos.' };
  let expiresAt = null;
  if (body.expiresAt) {
    const d = new Date(`${body.expiresAt}T23:59:59-05:00`);
    if (Number.isNaN(d.getTime())) return { ok: false, error: 'Fecha de vencimiento no válida.' };
    expiresAt = d;
  }
  return { ok: true, value: { code, kind, value: round2(value), minSubtotal: round2(minSubtotal), maxUses, expiresAt, active: body.active !== false } };
}

/**
 * Descuento de un cupón sobre el subtotal (no toca delivery ni propina).
 * coupon: { code, kind, value, minSubtotal, maxUses, uses, expiresAt, active } | null
 * → { ok, discount, label } o { ok: false, error }
 */
export function couponDiscount(coupon, subtotal, now = new Date()) {
  if (!coupon || !coupon.active) return { ok: false, error: 'Ese cupón no existe.' };
  if (coupon.expiresAt && new Date(coupon.expiresAt) < now) return { ok: false, error: 'Ese cupón ya venció.' };
  if (coupon.maxUses != null && coupon.uses >= coupon.maxUses) return { ok: false, error: 'Ese cupón ya se agotó.' };
  const min = Number(coupon.minSubtotal) || 0;
  if (subtotal < min) return { ok: false, error: `Ese cupón es para compras desde S/ ${min.toFixed(2)}.` };
  const v = Number(coupon.value);
  const raw = coupon.kind === 'amount' ? v : (subtotal * v) / 100;
  const discount = round2(Math.min(raw, subtotal));
  const label = coupon.kind === 'amount' ? `S/ ${v.toFixed(2)} de descuento` : `${v}% de descuento`;
  return { ok: true, discount, label };
}

// ------------------------------------------------------------
// Calificación del pedido
// ------------------------------------------------------------
export function normalizeRating(body) {
  const stars = Math.round(Number(body?.stars));
  if (!(stars >= 1 && stars <= 5)) return { ok: false, error: 'Elige de 1 a 5 estrellas.' };
  const comment = typeof body.comment === 'string' ? body.comment.trim().replace(/\s+/g, ' ').slice(0, 300) : '';
  return { ok: true, value: { stars, comment: comment || null } };
}

// ------------------------------------------------------------
// Pedidos programados ("recógelo a la 1:30 p. m.")
// ------------------------------------------------------------
export const SCHEDULE_LEAD_MIN = 45; // lo más pronto que se puede programar (antes de eso, mejor "lo antes posible")
export const SCHEDULE_STEP_MIN = 15;
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Fecha de hoy en Lima (YYYY-MM-DD). */
export function limaDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/**
 * Horas de hoy a las que se puede programar un pedido (cada 15 min, desde 45 min más tarde, mientras el local atiende).
 * Con la tienda en pausa no se programa nada. → ['13:30', '13:45', …]
 */
export function scheduleSlots(settings, now = new Date()) {
  if (settings.paused) return [];
  const hours = settings.hours || DEFAULT_HOURS;
  const { day, minutes } = limaClock(now);
  const first = Math.ceil((minutes + SCHEDULE_LEAD_MIN) / SCHEDULE_STEP_MIN) * SCHEDULE_STEP_MIN;
  const out = [];
  for (let m = first; m < 24 * 60; m += SCHEDULE_STEP_MIN) {
    // El local tiene que seguir abierto un rato después (no se programa justo a la hora de cerrar)
    if (openAt(hours, day, m) && openAt(hours, day, Math.min(m + 10, 24 * 60 - 1))) out.push(hhmm(m));
  }
  return out;
}

/** Revisa la hora que eligió el cliente. → { ok, at: Date, label } o { ok: false, error } */
export function checkSchedule(settings, value, now = new Date()) {
  const v = String(value || '');
  if (!HHMM.test(v)) return { ok: false, error: 'Elige una hora válida para tu pedido.' };
  if (!scheduleSlots(settings, now).includes(v)) return { ok: false, error: 'Esa hora ya no está disponible. Elige otra.', schedule: true };
  return { ok: true, at: new Date(`${limaDate(now)}T${v}:00-05:00`), label: v };
}

// ------------------------------------------------------------
// Llenar las bandejas cada día (stock del día vuelve a su cantidad normal)
// ------------------------------------------------------------
/** Limpia { on, time } del panel. */
export function normalizeStockReset(v) {
  const time = String(v?.time || '');
  if (!HHMM.test(time)) return { ok: false, error: 'Escribe la hora para llenar las bandejas (ej. 10:30).' };
  return { ok: true, value: { on: Boolean(v.on), time } };
}
/** ¿Toca llenar las bandejas ahora? Una vez por día, a partir de la hora elegida (hora de Lima). */
export function stockResetDue(settings, now = new Date()) {
  const r = settings.stockReset;
  if (!r?.on || !HHMM.test(r.time || '')) return false;
  if (settings.stockResetDay === limaDate(now)) return false;
  return limaClock(now).minutes >= toMin(r.time);
}
/** Al activar o cambiar la hora: si hoy ya pasó, la primera vez es mañana (no se llena en plena atención). */
export function resetDayAfterSave(value, now = new Date()) {
  return value.on && limaClock(now).minutes >= toMin(value.time) ? limaDate(now) : null;
}

// ------------------------------------------------------------
// Opiniones en la tienda
// ------------------------------------------------------------
/** "Rosa Quispe Huamán" → "Rosa Q." (en la tienda no se muestra el nombre completo). */
export function shortName(full) {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Cliente';
  const first = parts[0].charAt(0).toUpperCase() + parts[0].slice(1).toLowerCase();
  return parts[1] ? `${first} ${parts[1].charAt(0).toUpperCase()}.` : first;
}

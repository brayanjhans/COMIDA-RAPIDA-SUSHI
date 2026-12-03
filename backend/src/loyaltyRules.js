// Puntos de cliente frecuente: cada S/ 1 de comida pagada da 1 punto, y cada 100 puntos son S/ 10 de descuento.
// Los puntos se ganan cuando el pedido se entrega (si se cancela, no cuentan) y se canjean al pagar.

export const POINTS_PER_SOL = 1;
export const REDEEM_STEP = 100; // puntos por cada canje
export const REDEEM_VALUE = 10; // soles por cada canje
const round2 = (n) => Math.round(n * 100) / 100;

/** Lo que el cliente ve en la tienda. */
export const loyaltyInfo = () => ({ perSol: POINTS_PER_SOL, step: REDEEM_STEP, value: REDEEM_VALUE });

/** Puntos que gana un pedido: solo la comida que de verdad paga (sin delivery, propina ni descuentos). */
export function pointsFor(order) {
  const paid = order.subtotal - (order.discount || 0) - (order.pointsValue || 0);
  return Math.max(0, Math.floor(paid * POINTS_PER_SOL));
}

/** Cuántos puntos se pueden canjear como máximo (de 100 en 100, sin pasar lo que cuesta la comida). */
export function maxRedeem(balance, foodTotal) {
  const bySteps = Math.floor(Math.max(0, balance) / REDEEM_STEP);
  const byMoney = Math.floor(Math.max(0, foodTotal) / REDEEM_VALUE);
  return Math.min(bySteps, byMoney) * REDEEM_STEP;
}

/** Revisa el canje que pidió el cliente. → { ok, points, value } o { ok: false, error } */
export function redeem(requested, balance, foodTotal) {
  const want = Number(requested);
  if (!Number.isInteger(want) || want < 0) return { ok: false, error: 'Cantidad de puntos no válida.' };
  if (want === 0) return { ok: true, points: 0, value: 0 };
  if (want % REDEEM_STEP) return { ok: false, error: `Los puntos se usan de ${REDEEM_STEP} en ${REDEEM_STEP}.` };
  if (want > balance) return { ok: false, error: `Solo tienes ${balance} puntos.` };
  if (want > maxRedeem(balance, foodTotal)) return { ok: false, error: 'El descuento con puntos no puede ser mayor que tu pedido.' };
  return { ok: true, points: want, value: round2((want / REDEEM_STEP) * REDEEM_VALUE) };
}

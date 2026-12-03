// Reglas puras de los pedidos en el panel (sin base de datos, para poder probarlas).

export const STATUSES = ['pending', 'preparing', 'ready', 'delivered', 'cancelled'];

/**
 * A qué estado puede pasar cada pedido.
 * Se puede retroceder un paso (por si el dueño se equivocó de botón).
 * Cancelado es final: al cancelar se devuelven las porciones a las bandejas.
 */
export const TRANSITIONS = {
  pending: ['preparing', 'cancelled'],
  preparing: ['ready', 'pending', 'cancelled'],
  ready: ['delivered', 'preparing', 'cancelled'],
  delivered: ['ready'],
  cancelled: [],
};

export const canMove = (from, to) => Boolean(TRANSITIONS[from]?.includes(to));

/** "2026-12-03" -> rango [inicio, fin) de ese día en la hora local del servidor. null si no es válido. */
export function dayRange(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  if (!m) return null;
  const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (start.getDate() !== Number(m[3])) return null; // 2026-02-31 y similares
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
}

/** Resumen del día: ventas solo de lo que no se canceló. */
export function summarize(orders) {
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  let sales = 0;
  let paid = 0;
  for (const o of orders) {
    byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    if (o.status !== 'cancelled') {
      sales += Number(o.total);
      paid++;
    }
  }
  sales = Math.round(sales * 100) / 100;
  return {
    count: orders.length,
    active: byStatus.pending + byStatus.preparing + byStatus.ready,
    sales,
    avgTicket: paid ? Math.round((sales / paid) * 100) / 100 : 0,
    byStatus,
  };
}

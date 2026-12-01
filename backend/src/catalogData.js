// Funciones puras del menú del bufé (sin acceso a la base de datos, se pueden probar sin MySQL).

/** Convierte las filas de MySQL en el menú que usa el frontend y la validación de pedidos. */
export function buildMenu(categoryRows, itemRows, plateRows) {
  const categories = categoryRows.map((c) => ({
    id: c.id,
    name: c.name,
    kind: c.kind,
    items: itemRows
      .filter((it) => it.category_id === c.id)
      .map((it) => ({
        id: it.id,
        name: it.name,
        price: Number(it.price),
        icon: it.icon,
        image: it.image,
        portionImage: it.portion_image,
        color: it.color,
      })),
  }));

  const plates = plateRows.map((p) => ({
    id: p.id,
    name: p.name,
    shortName: p.short_name,
    price: Number(p.price),
    image: p.image,
    zones: typeof p.zones === 'string' ? JSON.parse(p.zones) : p.zones,
  }));

  return { currency: 'S/', categories, plates };
}

/** Índices para validar pedidos: id -> { ...item, kind } y id -> plato */
export function indexMenu(menu) {
  const items = new Map();
  for (const c of menu.categories) {
    for (const it of c.items) items.set(it.id, { ...it, kind: c.kind, categoryId: c.id });
  }
  const plates = new Map(menu.plates.map((p) => [p.id, p]));
  return { items, plates };
}

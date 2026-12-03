// Funciones puras del menú del bufé (sin acceso a la base de datos, se pueden probar sin MySQL).

/** Convierte las filas de MySQL en el menú que usa el frontend y la validación de pedidos. */
export function buildMenu(categoryRows, itemRows, plateRows) {
  const categories = categoryRows.map((c) => ({
    id: c.id,
    name: c.name,
    kind: c.kind,
    main: Boolean(c.main),
    hot: Boolean(c.hot),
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
        serve: it.serve || 'esparcido',
        hot: it.hot == null ? Boolean(c.hot) : Boolean(it.hot),
        // null = sin límite de porciones
        stockTotal: it.stock_total == null ? null : Number(it.stock_total),
        badge: it.badge || null,
        stockLeft: it.stock_left == null ? null : Math.max(0, Number(it.stock_left)),
        levels: Boolean(it.levels),
        levelImages: customLevels(it),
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

/** Fotos de nivel que subió el dueño: { medio, poco, vacio } solo con las que existen. */
export function customLevels(it) {
  const out = {};
  for (const l of ['medio', 'poco', 'vacio']) if (it[`level_${l}`]) out[l] = it[`level_${l}`];
  return out;
}

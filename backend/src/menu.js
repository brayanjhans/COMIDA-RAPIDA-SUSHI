// Precios oficiales (en soles) de la sección Nikkei y datos comunes a todos los pedidos.
// El backend recalcula el total con estos valores, así el cliente no puede manipular el precio.
// El menú del Bufé criollo vive en MySQL (tablas menu_*, ver src/catalog.js).

export const CURRENCY = 'S/';
export const RICE_PRICE = 18.0;
export const DELIVERY_FEE = 6.0;
export const MAX_PILES = 8;
export const MAX_DRINK_QTY = 20;
export const ALLOWED_TIPS = [0, 10, 15, 20];

export const INGREDIENTS = {
  salmon: { name: 'Salmón', price: 8.0 },
  tuna: { name: 'Atún', price: 8.0 },
  avocado: { name: 'Palta', price: 3.0 },
  edamame: { name: 'Edamame', price: 2.5 },
  cucumber: { name: 'Pepino', price: 2.0 },
  mango: { name: 'Mango', price: 3.0 },
  seaweed: { name: 'Ensalada de wakame', price: 2.5 },
};

export const SAUCES = {
  shoyu: { name: 'Shoyu', price: 0 },
  spicymayo: { name: 'Mayo picante', price: 0 },
  ponzu: { name: 'Ponzu', price: 0 },
};

export const SIDES = {
  miso: { name: 'Sopa miso', price: 7.0 },
  gyoza: { name: 'Gyozas', price: 12.0 },
  crackers: { name: 'Galletas de langostino', price: 9.0 },
};

export const DRINKS = {
  yuzu: { name: 'Yuzu con gas', price: 8.0 },
  matcha: { name: 'Té matcha helado', price: 9.0 },
  ramune: { name: 'Ramune de melón', price: 10.0 },
  coconut: { name: 'Agua de coco', price: 8.0 },
};

// Locales para recoger y direcciones de delivery de ejemplo (en la fase 4 se pedirá la dirección real)
export const LOCATIONS = {
  pickup: [
    'Poke Pal — Miraflores (listo en 15 min)',
    'Poke Pal — San Isidro (listo en 20 min)',
  ],
  delivery: ['Av. Larco 412, Dpto. 3B, Miraflores', 'Calle Las Begonias 88, Of. 200, San Isidro'],
};

// Imágenes: clave pública -> { archivo en el CDN privado, ancho }
export const ASSETS = {
  bg: { file: 'hf_20261114_042539_bee90308-05ef-4b87-a91f-6b86c7e02f94.png', w: 2400 },
  tr: { file: 'hf_20261114_042539_ad6880ac-f262-4716-90ed-24c287232feb.png', w: 1500 },
  pl: { file: 'hf_20261114_042538_7987a8aa-885b-4db2-a664-50e7ee9fb13f.png', w: 1500 },
  bw: { file: 'hf_20261114_042538_efc215bc-128e-481e-a1e2-3d026dd6ab81.png', w: 1500 },
  bt: { file: 'hf_20261114_042538_a703fa03-9bb4-49d9-be23-1bde093c65c4.png', w: 1500 },
  sd: { file: 'hf_20261114_042538_c8c2be5c-8263-42df-b8b8-08a5f89d3532.png', w: 1500 },
  bxo: { file: 'hf_20261114_042538_bdab28e0-83c2-48fc-8f65-12d376fddcaf.png', w: 1500 },
  bxc: { file: 'hf_20261114_042539_7e258e75-50d8-422c-8395-8506fa6fa210.png', w: 1500 },
};

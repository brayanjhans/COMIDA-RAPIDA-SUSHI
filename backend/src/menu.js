// Precios oficiales del menú. El backend recalcula el total con estos valores,
// así el cliente no puede manipular el precio del pedido.

export const RICE_PRICE = 8.0;
export const DELIVERY_FEE = 4.0;
export const MAX_PILES = 8;
export const MAX_DRINK_QTY = 20;
export const ALLOWED_TIPS = [0, 10, 15, 20];

export const INGREDIENTS = {
  salmon: { name: 'Salmon', price: 3.0 },
  tuna: { name: 'Tuna', price: 3.0 },
  avocado: { name: 'Avocado', price: 1.0 },
  edamame: { name: 'Edamame', price: 0.75 },
  cucumber: { name: 'Cucumber', price: 0.75 },
  mango: { name: 'Mango', price: 1.0 },
  seaweed: { name: 'Seaweed salad', price: 0.75 },
};

export const SAUCES = {
  shoyu: { name: 'Shoyu', price: 0 },
  spicymayo: { name: 'Spicy mayo', price: 0 },
  ponzu: { name: 'Ponzu', price: 0 },
};

export const SIDES = {
  miso: { name: 'Miso soup', price: 2.5 },
  gyoza: { name: 'Gyoza', price: 4.0 },
  crackers: { name: 'Prawn crackers', price: 3.5 },
};

export const DRINKS = {
  yuzu: { name: 'Yuzu Sparkling', price: 3.0 },
  matcha: { name: 'Matcha Iced Tea', price: 3.5 },
  ramune: { name: 'Melon Ramune', price: 3.25 },
  coconut: { name: 'Chilled Coconut Water', price: 3.0 },
};

export const LOCATIONS = {
  pickup: [
    'Poke Pal — Harbor St (Ready in 15 min)',
    'Poke Pal — Bayside Market (Ready in 20 min)',
  ],
  delivery: ['412 Coral Ave, Apt 3B', '88 Tidewater Way, Suite 200'],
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

// Productos del Nikkei (bowls de poke). Lo usan la escena del bowl y la carta única de la tienda.
const API = '/api';

export const SHEETS = {
  bg: `${API}/assets/bg`,
  tr: `${API}/assets/tr`,
  pl: `${API}/assets/pl`,
  bw: `${API}/assets/bw`,
  bt: `${API}/assets/bt`,
  sd: `${API}/assets/sd`,
  bxo: `${API}/assets/bxo`,
  bxc: `${API}/assets/bxc`,
};

export const INGREDIENTS = [
  {
    id: 'rice',
    name: 'Arroz de sushi',
    role: 'base',
    price: 18.0,
    priceLabel: 'S/ 18.00',
    icon: '🍚',
    tr: [1539, 687, 2020, 1204],
    pl: [1569, 742, 2000, 1207],
    x: 2.4,
    y: 11.8,
  },
  {
    id: 'salmon',
    name: 'Salmón',
    role: 'protein',
    price: 8.0,
    priceLabel: '+S/ 8.00',
    icon: '🍣',
    tr: [51, 149, 511, 638],
    pl: [48, 185, 490, 647],
    x: 12.4,
    y: 11.8,
  },
  {
    id: 'tuna',
    name: 'Atún',
    role: 'protein',
    price: 8.0,
    priceLabel: '+S/ 8.00',
    icon: '🐟',
    tr: [542, 146, 1009, 632],
    pl: [564, 187, 1006, 641],
    x: 2.4,
    y: 21.4,
  },
  {
    id: 'avocado',
    name: 'Palta',
    role: 'topping',
    price: 3.0,
    priceLabel: '+S/ 3.00',
    icon: '🥑',
    tr: [1043, 150, 1535, 629],
    pl: [1075, 197, 1501, 656],
    x: 12.4,
    y: 21.4,
  },
  {
    id: 'edamame',
    name: 'Edamame',
    role: 'topping',
    price: 2.5,
    priceLabel: '+S/ 2.50',
    icon: '🫛',
    tr: [1536, 149, 1998, 631],
    pl: [1548, 193, 1982, 646],
    x: 2.4,
    y: 31.0,
  },
  {
    id: 'cucumber',
    name: 'Pepino',
    role: 'topping',
    price: 2.0,
    priceLabel: '+S/ 2.00',
    icon: '🥒',
    tr: [33, 687, 508, 1203],
    pl: [45, 740, 497, 1214],
    x: 12.4,
    y: 31.0,
  },
  {
    id: 'mango',
    name: 'Mango',
    role: 'topping',
    price: 3.0,
    priceLabel: '+S/ 3.00',
    icon: '🥭',
    tr: [535, 689, 1009, 1201],
    pl: [557, 744, 992, 1214],
    x: 2.4,
    y: 40.6,
  },
  {
    id: 'seaweed',
    name: 'Wakame',
    role: 'topping',
    price: 2.5,
    priceLabel: '+S/ 2.50',
    icon: '🌿',
    tr: [1044, 687, 1519, 1198],
    pl: [1057, 740, 1501, 1217],
    x: 12.4,
    y: 40.6,
  },
];

export const BOTTLES = [
  { id: 'shoyu', name: 'Shoyu', price: 0, color: '#3a1c0e', box: [302, 104, 691, 1222], x: 31 },
  { id: 'spicymayo', name: 'Mayo picante', price: 0, color: '#ee8a3a', box: [826, 102, 1222, 1221], x: 38 },
  { id: 'ponzu', name: 'Ponzu', price: 0, color: '#e9dcae', box: [1354, 107, 1746, 1218], x: 45 },
];

export const SIDES = [
  { id: 'miso', name: 'Sopa miso', price: 7.0, box: [26, 323, 619, 1033], y: 8.2 },
  { id: 'gyoza', name: 'Gyozas', price: 12.0, box: [628, 447, 1458, 1037], y: 21.8 },
  { id: 'crackers', name: 'Galletas de langostino', price: 9.0, box: [1457, 304, 2036, 1048], y: 35.4 },
];

export const DRINKS = [
  { id: 'yuzu', name: 'Yuzu con gas', price: 8.0, icon: '🍋' },
  { id: 'matcha', name: 'Té matcha helado', price: 9.0, icon: '🍵' },
  { id: 'ramune', name: 'Ramune de melón', price: 10.0, icon: '🫧' },
  { id: 'coconut', name: 'Agua de coco', price: 8.0, icon: '🥥' },
];

export const SIGNATURE_BOWLS = [
  {
    id: 'salmon-crunch',
    name: 'Clásico salmón crocante',
    desc: 'Arroz de sushi, salmón, palta, pepino, edamame, mayo picante y sopa miso.',
    toppings: ['salmon', 'avocado', 'cucumber', 'edamame'],
    sauces: ['spicymayo'],
    sideId: 'miso',
  },
  {
    id: 'tuna-wave',
    name: 'Ola de atún y mango',
    desc: 'Arroz de sushi, atún, mango, palta, wakame, ponzu y galletas de langostino.',
    toppings: ['tuna', 'mango', 'avocado', 'seaweed'],
    sauces: ['ponzu'],
    sideId: 'crackers',
  },
  {
    id: 'double-catch',
    name: 'Doble pesca deluxe',
    desc: 'Arroz de sushi, salmón, atún, palta, edamame, shoyu + mayo picante y gyozas.',
    toppings: ['salmon', 'tuna', 'avocado', 'edamame'],
    sauces: ['shoyu', 'spicymayo'],
    sideId: 'gyoza',
  },
];

// Procesado de fotos del menú: recorte automático del fondo, WebP y bandejas que se van vaciando.
// Todo corre en Node con sharp (sin servicios externos).
import sharp from 'sharp';

const MAX_SIDE = { bandeja: 640, porcion: 560 };

// ------------------------------------------------------------
// Utilidades de píxeles (RGBA en un Uint8ClampedArray)
// ------------------------------------------------------------
const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

function boxBlur(src, w, h, radius) {
  // Desenfoque separable de un canal Float32
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const r = Math.max(1, Math.round(radius));
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / (2 * r + 1);
      acc += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/** Ruido Perlin determinista (sin cuadrículas visibles) para que cada bandeja se vacíe distinto. */
function makeNoise(seed) {
  let st = seed >>> 0 || 1;
  const rnd = () => ((st = (st * 1664525 + 1013904223) >>> 0) / 4294967296);
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  const grad = perm.map(() => {
    const a = rnd() * Math.PI * 2;
    return [Math.cos(a), Math.sin(a)];
  });
  const g = (i, j) => grad[perm[(perm[i & 255] + j) & 255]];
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const perlin = (x, y) => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const fx = x - i;
    const fy = y - j;
    const d = (gi, gj, dx, dy) => {
      const v = g(gi, gj);
      return v[0] * dx + v[1] * dy;
    };
    const u = fade(fx);
    const v = fade(fy);
    const a = d(i, j, fx, fy) + (d(i + 1, j, fx - 1, fy) - d(i, j, fx, fy)) * u;
    const b = d(i, j + 1, fx, fy - 1) + (d(i + 1, j + 1, fx - 1, fy - 1) - d(i, j + 1, fx, fy - 1)) * u;
    return 0.5 + (a + (b - a) * v) * 0.7; // ~0..1
  };
  // fBm: varias escalas sumadas
  return (x, y, oct = 3) => {
    let sum = 0;
    let amp = 1;
    let norm = 0;
    let f = 1;
    for (let o = 0; o < oct; o++) {
      sum += perlin(x * f + o * 17.3, y * f - o * 9.1) * amp;
      norm += amp;
      amp *= 0.5;
      f *= 2.03;
    }
    return sum / norm;
  };
}

function hashStr(str) {
  let h = 2166136261;
  for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

// ------------------------------------------------------------
// Recorte automático del fondo
// ------------------------------------------------------------
/**
 * Quita el fondo de una foto con fondo liso (blanco o de un color parejo).
 * Rellena desde los bordes los píxeles parecidos al color del borde, suaviza el contorno,
 * se queda con el objeto principal y recorta al tamaño justo.
 * Devuelve { data, width, height, info } con info.coverage (cuánto quedó) para avisar si salió mal.
 */
export async function cutout(input, { kind = 'bandeja' } = {}) {
  const max = MAX_SIDE[kind] ? MAX_SIDE[kind] * 2 : 1200;
  const { data, info } = await sharp(input)
    .rotate() // respeta la orientación de las fotos del celular
    .resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  const px = new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);

  // ¿La foto ya viene sin fondo (PNG transparente)?
  let transparent = 0;
  for (let i = 3; i < px.length; i += 16) if (px[i] < 20) transparent++;
  const alreadyCut = transparent / (px.length / 16) > 0.08;

  const bgMask = new Uint8Array(w * h);
  if (alreadyCut) {
    for (let i = 0; i < w * h; i++) if (px[i * 4 + 3] < 128) bgMask[i] = 1;
  } else {
    // Color del fondo = mediana de los bordes
    const border = [];
    for (let x = 0; x < w; x += 2) border.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y += 2) border.push(y * w, y * w + w - 1);
    const ch = (c) => border.map((i) => px[i * 4 + c]).sort((a, b) => a - b)[border.length >> 1];
    const bg = [ch(0), ch(1), ch(2)];
    // Tolerancia: fondos claros y parejos permiten más; las sombras grises suaves también son fondo.
    const bgLum = lum(...bg);
    const tol = bgLum > 200 ? 46 : 34;
    const dist = (i) => {
      const r = px[i * 4] - bg[0];
      const g = px[i * 4 + 1] - bg[1];
      const b = px[i * 4 + 2] - bg[2];
      return Math.sqrt(r * r + g * g + b * b);
    };
    const isBg = (i) => {
      if (dist(i) < tol) return true;
      if (kind === 'porcion' && bgLum > 200) {
        // sombra gris clara sin color alrededor de la comida
        const r = px[i * 4];
        const g = px[i * 4 + 1];
        const b = px[i * 4 + 2];
        return Math.min(r, g, b) > 185 && Math.max(r, g, b) - Math.min(r, g, b) < 22;
      }
      return false;
    };
    const stack = [];
    for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
    while (stack.length) {
      const i = stack.pop();
      if (bgMask[i] || !isBg(i)) continue;
      bgMask[i] = 1;
      const x = i % w;
      const y = (i / w) | 0;
      if (x > 0) stack.push(i - 1);
      if (x < w - 1) stack.push(i + 1);
      if (y > 0) stack.push(i - w);
      if (y < h - 1) stack.push(i + w);
    }
  }

  // Objeto principal: el componente más grande que no es fondo (más los cercanos grandes)
  const label = new Int32Array(w * h).fill(-1);
  const sizes = [];
  for (let s = 0; s < w * h; s++) {
    if (bgMask[s] || label[s] >= 0) continue;
    const id = sizes.length;
    let n = 0;
    const st = [s];
    label[s] = id;
    while (st.length) {
      const i = st.pop();
      n++;
      const x = i % w;
      const y = (i / w) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) if (j >= 0 && !bgMask[j] && label[j] < 0) {
        label[j] = id;
        st.push(j);
      }
    }
    sizes.push(n);
  }
  const biggest = Math.max(0, ...sizes);
  const keep = new Set(sizes.map((n, id) => (n >= biggest * 0.04 ? id : -1)).filter((id) => id >= 0));

  // Alfa suave en el borde
  const alpha = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) alpha[i] = label[i] >= 0 && keep.has(label[i]) ? 1 : 0;
  const soft = boxBlur(alpha, w, h, 1.2);
  let x0 = w;
  let y0 = h;
  let x1 = 0;
  let y1 = 0;
  let covered = 0;
  for (let i = 0; i < w * h; i++) {
    const a = Math.min(1, soft[i] * 1.6 - 0.25) * (alreadyCut ? px[i * 4 + 3] / 255 : 1);
    const v = Math.max(0, Math.round(a * 255));
    px[i * 4 + 3] = v;
    if (v > 24) {
      covered++;
      const x = i % w;
      const y = (i / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (covered === 0) throw new Error('No se encontró el plato en la foto.');

  const pad = 4;
  const left = Math.max(0, x0 - pad);
  const top = Math.max(0, y0 - pad);
  const cw = Math.min(w - left, x1 - x0 + 1 + pad * 2);
  const chh = Math.min(h - top, y1 - y0 + 1 + pad * 2);
  const side = MAX_SIDE[kind] || 600;
  const { data: out, info: oi } = await sharp(Buffer.from(px.buffer, px.byteOffset, px.length), { raw: { width: w, height: h, channels: 4 } })
    .extract({ left, top, width: cw, height: chh })
    .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    data: new Uint8ClampedArray(out.buffer, out.byteOffset, out.length),
    width: oi.width,
    height: oi.height,
    info: { coverage: covered / (w * h), background: alreadyCut ? 'transparente' : 'liso' },
  };
}

export async function toWebp(img, quality = 86) {
  return sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length), {
    raw: { width: img.width, height: img.height, channels: 4 },
  })
    .webp({ quality, alphaQuality: 90, effort: 5 })
    .toBuffer();
}

export async function readRgba(input) {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height };
}

// ------------------------------------------------------------
// Bandejas que se van acabando
// ------------------------------------------------------------
/** Zona de la comida dentro de la bandeja (la boca del recipiente), en píxeles. */
function foodArea(img) {
  const { data: px, width: w, height: h } = img;
  let x0 = w;
  let y0 = h;
  let x1 = 0;
  let y1 = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] > 128) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  const W = x1 - x0 + 1;
  const H = y1 - y0 + 1;
  // Medido en las bandejas del bufé: la comida ocupa ~6–93 % del ancho y ~4–81 % del alto
  return { x0: x0 + W * 0.065, x1: x0 + W * 0.935, y0: y0 + H * 0.035, y1: y0 + H * 0.818, W, H };
}

/**
 * Genera las versiones "medio", "poco" y "vacio" de una bandeja.
 * Se quita comida desde el frente (como si se hubiera servido con cucharón), debajo se ve
 * el acero, y al final quedan restos pegados en el fondo y las esquinas.
 */
export function trayLevels(img, seedKey = '') {
  const { data: src, width: w, height: h } = img;
  const A = foodArea(img);
  const noise = makeNoise(hashStr(seedKey) || 7);
  const N = w * h;

  // 1) Acero de la bandeja vacía: se rellena la boca por difusión desde sus bordes (paredes de acero)
  const inside = new Uint8Array(N);
  const rx = (A.x1 - A.x0) / 2;
  const ry = (A.y1 - A.y0) / 2;
  const cx = (A.x0 + A.x1) / 2;
  const cy = (A.y0 + A.y1) / 2;
  const corner = Math.min(rx, ry) * 0.18;
  const inRoundRect = (x, y) => {
    const dx = Math.max(0, Math.abs(x - cx) - (rx - corner));
    const dy = Math.max(0, Math.abs(y - cy) - (ry - corner));
    return dx * dx + dy * dy <= corner * corner;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inRoundRect(x + 0.5, y + 0.5)) inside[y * w + x] = 1;

  // Color de referencia del acero: píxeles poco saturados del borde de la bandeja
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let sn = 0;
  for (let i = 0; i < N; i++) {
    if (inside[i] || src[i * 4 + 3] < 200) continue;
    const r = src[i * 4];
    const g = src[i * 4 + 1];
    const b = src[i * 4 + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) < 18) {
      sr += r;
      sg += g;
      sb += b;
      sn++;
    }
  }
  const steel = sn ? [sr / sn, sg / sn, sb / sn] : [176, 178, 180];

  // Bandeja vacía vista desde arriba-adelante: pared del fondo (arriba), paredes laterales y piso,
  // con un reflejo suave y el cepillado del acero a lo largo.
  const smoothstep = (e0, e1, v) => {
    const t = Math.max(0, Math.min(1, (v - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const floor = new Float32Array(N * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!inside[i]) continue;
      const ty = (y - A.y0) / (A.y1 - A.y0);
      const tx = (x - A.x0) / (A.x1 - A.x0);
      const back = 1 - smoothstep(0.1, 0.16, ty); // pared del fondo
      const side = 1 - smoothstep(0.045, 0.08, Math.min(tx, 1 - tx)); // paredes laterales
      // piso: un poco más oscuro, con un reflejo diagonal ancho
      const refl = Math.exp(-(((tx - 0.62) + (ty - 0.45) * 0.55) ** 2) / 0.02);
      let shade = 0.97 + refl * 0.13 - ty * 0.07;
      // paredes: la del fondo recibe luz, las laterales en sombra; pliegue oscuro en la unión
      const crease = Math.exp(-((ty - 0.13) ** 2) / 0.0004) * (1 - side) + Math.exp(-((Math.min(tx, 1 - tx) - 0.065) ** 2) / 0.0003) * (1 - back);
      shade = shade * (1 - back) + (1.1 - ty * 0.8) * back;
      shade = shade * (1 - side) + (0.95 - Math.abs(0.5 - tx) * 0.15) * side;
      shade -= crease * 0.12;
      const brushed = (noise(x * 0.015, y * 0.9, 2) - 0.5) * 7;
      for (let c = 0; c < 3; c++) floor[i * 3 + c] = Math.max(0, Math.min(255, steel[c] * shade + brushed));
    }
  }

  // Color promedio de la comida (para los restos)
  let fr = 0;
  let fg = 0;
  let fb = 0;
  let fn = 0;
  for (let i = 0; i < N; i++) {
    if (!inside[i]) continue;
    fr += src[i * 4];
    fg += src[i * 4 + 1];
    fb += src[i * 4 + 2];
    fn++;
  }
  const food = fn ? [fr / fn, fg / fn, fb / fn] : [150, 110, 70];
  const S = 1 / Math.max(A.x1 - A.x0, A.y1 - A.y0); // escala para que el ruido no dependa del tamaño

  /**
   * keepAmount: fracción de comida que queda (0..1).
   * El frente (abajo) se acaba primero; el ruido da bordes de cucharón irregulares;
   * las esquinas y paredes guardan comida hasta el final.
   */
  const make = (keepAmount) => {
    const out = new Uint8ClampedArray(src);
    const field = new Float32Array(N);
    const vals = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!inside[i]) continue;
        const ty = (y - A.y0) / (A.y1 - A.y0);
        const tx = (x - A.x0) / (A.x1 - A.x0);
        const edge = Math.min(tx, 1 - tx, ty, 1 - ty);
        const v = (1 - ty) * 0.75 + noise(x * S * 2.6, y * S * 2.6 + 5) * 0.9 + (1 - smoothstep(0, 0.1, edge)) * 0.25;
        field[i] = v;
        vals.push(v);
      }
    }
    vals.sort((a, b) => a - b);
    // en "vacío" solo quedan pegotes en esquinas/paredes (~3 %)
    const amount = keepAmount <= 0 ? 0.03 : keepAmount;
    const thr = vals[Math.floor(vals.length * (1 - amount))];

    const keepM = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (!inside[i] || field[i] < thr) continue;
      if (keepAmount <= 0) {
        // restos: solo pegados a las paredes
        const x = i % w;
        const y = (i / w) | 0;
        const tx = (x - A.x0) / (A.x1 - A.x0);
        const ty = (y - A.y0) / (A.y1 - A.y0);
        if (Math.min(tx, 1 - tx, ty, 1 - ty) > 0.1) continue;
      }
      keepM[i] = 1;
    }
    const keepS = boxBlur(keepM, w, h, Math.max(1.2, w * 0.003));
    const shadowSrc = boxBlur(keepM, w, h, Math.max(3, w * 0.018));
    // zona por donde pasó el cucharón: cerca de lo que queda hay más manchas
    const near = boxBlur(keepM, w, h, Math.max(6, w * 0.06));
    const drop = Math.round(w * 0.016);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!inside[i]) continue;
        const tx = (x - A.x0) / (A.x1 - A.x0);
        const ty = (y - A.y0) / (A.y1 - A.y0);
        const k = keepS[i];
        // sombra de la comida sobre el acero (cae hacia el frente)
        const sh = shadowSrc[Math.max(0, y - drop) * w + x] * (1 - k) * 0.55;
        // manchas de la comida pegadas al acero: orgánicas, más cerca de las paredes y de la comida
        const edge = Math.min(tx, 1 - tx, ty, 1 - ty);
        const splot = smoothstep(0.56, 0.72, noise(x * S * 9, y * S * 9 + 40, 3));
        const streak = smoothstep(0.6, 0.75, noise(x * S * 3, y * S * 22 + 80, 2)) * 0.5;
        const nearW = Math.min(1, near[i] * 1.6) * (keepAmount > 0 ? 1 : 0) + (1 - smoothstep(0.02, 0.2, edge));
        const resid = Math.min(0.7, (splot + streak) * (0.25 + 0.6 * Math.min(1, nearW)));
        const wallMix = (1 - smoothstep(0, 0.025, Math.min(tx, 1 - tx, ty * 1.5, 1 - ty))) * 0.6;
        for (let c = 0; c < 3; c++) {
          let base = floor[i * 3 + c];
          base = base * (1 - resid) + food[c] * 0.72 * resid;
          base *= 1 - sh;
          const empty = base * (1 - wallMix) + src[i * 4 + c] * wallMix * 0.85;
          // espesor de la comida en el borde del corte: más oscura
          const rim = k < 1 ? 0.7 + 0.3 * k : 1;
          out[i * 4 + c] = src[i * 4 + c] * rim * k + empty * (1 - k);
        }
      }
    }
    return { data: out, width: w, height: h };
  };

  return { medio: make(0.5), poco: make(0.2), vacio: make(0) };
}

/** Nombre del archivo de un nivel: /img/x/arroz.webp -> /img/x/arroz_medio.webp */
export const levelPath = (path, level) => path.replace(/\.webp$/i, `_${level}.webp`);
export const LEVELS = ['medio', 'poco', 'vacio'];

import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { cutout, levelPath, trayLevels } from '../src/images.js';

/** Foto falsa: un rectángulo naranja sobre fondo blanco con algo de ruido de cámara. */
async function fakePhoto(bg = { r: 250, g: 250, b: 248 }) {
  const w = 400;
  const h = 300;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const inside = x > 120 && x < 300 && y > 80 && y < 240;
      const n = ((x * 7 + y * 13) % 5) - 2;
      raw[i] = (inside ? 220 : bg.r) + n;
      raw[i + 1] = (inside ? 120 : bg.g) + n;
      raw[i + 2] = (inside ? 40 : bg.b) + n;
    }
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg().toBuffer();
}

test('recorta el fondo liso y se queda solo con el plato', async () => {
  const img = await cutout(await fakePhoto(), { kind: 'bandeja' });
  // queda el rectángulo de 180x160 (+ un margen), no la foto entera de 400x300
  assert.ok(img.width < 200 && img.height < 180, `${img.width}x${img.height}`);
  assert.equal(img.data[3], 0); // esquina transparente
  const mid = ((img.height >> 1) * img.width + (img.width >> 1)) * 4;
  assert.equal(img.data[mid + 3], 255); // centro opaco
});

test('también funciona con fondo de color parejo (no solo blanco)', async () => {
  const img = await cutout(await fakePhoto({ r: 40, g: 90, b: 160 }), { kind: 'bandeja' });
  assert.ok(img.width < 200, `${img.width}`);
});

test('genera la bandeja medio vacía, casi vacía y acabada', async () => {
  const img = await cutout(await fakePhoto(), { kind: 'bandeja' });
  const lv = trayLevels(img, 'prueba');
  assert.deepEqual(Object.keys(lv), ['medio', 'poco', 'vacio']);
  const orange = (d) => {
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && d[i] - d[i + 2] > 120) n++;
    return n;
  };
  const full = orange(img.data);
  // cada nivel tiene menos comida que el anterior
  assert.ok(orange(lv.medio.data) < full);
  assert.ok(orange(lv.poco.data) < orange(lv.medio.data));
  assert.ok(orange(lv.vacio.data) < orange(lv.poco.data));
  assert.equal(levelPath('/img/a/arroz.webp', 'poco'), '/img/a/arroz_poco.webp');
});

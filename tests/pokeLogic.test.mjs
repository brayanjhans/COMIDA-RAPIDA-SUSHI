import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Extract the pure logic block directly from index.html so tests verify the exact app code
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(scriptMatch, 'Inline <script> should exist in index.html');

const pureStart = scriptMatch[1].indexOf('const SHEET_W = 2048;');
const pureEnd = scriptMatch[1].indexOf('window.__POKE_LOGIC__ = {');
assert.ok(pureStart !== -1 && pureEnd !== -1, 'Pure logic section should exist in index.html');

const pureSnippet = scriptMatch[1].slice(pureStart, pureEnd) + `
  globalThis.EXPORTED = {
    computeSpriteLayout,
    placeToppingInRice,
    calculateTotal,
    buildAutoSauceStroke,
    generateRandomBowl,
    computeStepStates,
    isInsideRiceEllipse,
    RICE_ELLIPSE,
  };
`;

const sandbox = { Math, globalThis: {} };
vm.runInNewContext(pureSnippet, sandbox);
const {
  computeSpriteLayout,
  placeToppingInRice,
  calculateTotal,
  computeStepStates,
  isInsideRiceEllipse,
  RICE_ELLIPSE,
} = sandbox.globalThis.EXPORTED;

test('computeSpriteLayout contain-fits and centers exact sprite box without clipping', () => {
  const layout = computeSpriteLayout([259, 141, 1879, 1216], 42, 28);
  const bw = 1879 - 259; // 1620
  const bh = 1216 - 141; // 1075
  const expectedK = Math.min(42 / bw, 28 / bh);
  assert.ok(Math.abs(layout.k - expectedK) < 1e-9);
  assert.ok(Math.abs(layout.w - bw * expectedK) < 1e-9);
  assert.ok(Math.abs(layout.h - bh * expectedK) < 1e-9);
  assert.ok(Math.abs(layout.bgW - 2048 * expectedK) < 1e-9);
  assert.ok(Math.abs(layout.bgH - 1360 * expectedK) < 1e-9);
  assert.ok(Math.abs(layout.bgX - -259 * expectedK) < 1e-9);
  assert.ok(Math.abs(layout.bgY - -141 * expectedK) < 1e-9);
  assert.ok(layout.ml >= 0 && layout.mt >= 0);
});

test('placeToppingInRice snaps outside drops within radius 0.62 of rice ellipse', () => {
  const res = placeToppingInRice(0.99, 0.99, []);
  const dx = (res.nx - RICE_ELLIPSE.cx) / RICE_ELLIPSE.rx;
  const dy = (res.ny - RICE_ELLIPSE.cy) / RICE_ELLIPSE.ry;
  const r = Math.hypot(dx, dy);
  assert.ok(r <= 0.6201, `Expected radius <= 0.62, got ${r}`);
});

test('placeToppingInRice nudges overlapping piles apart by at least 0.38 normalized gap', () => {
  const first = placeToppingInRice(0.5, 0.375, []);
  const second = placeToppingInRice(0.5, 0.375, [first]);
  const dx = (second.nx - first.nx) / RICE_ELLIPSE.rx;
  const dy = (second.ny - first.ny) / RICE_ELLIPSE.ry;
  const dist = Math.hypot(dx, dy);
  assert.ok(dist >= 0.375, `Expected gap >= 0.38, got ${dist}`);
});

test('calculateTotal sums rice, toppings, side, and optional delivery fee accurately', () => {
  const st = {
    hasRice: true,
    piles: [
      { id: 'salmon', nx: 0.4, ny: 0.35 },
      { id: 'avocado', nx: 0.6, ny: 0.35 },
      { id: 'edamame', nx: 0.5, ny: 0.45 },
    ],
    sauces: [{ id: 'spicymayo', color: '#ee8a3a', points: [] }],
    sideId: 'gyoza',
    deliveryMode: 'delivery',
  };
  assert.equal(calculateTotal(st, false), 16.75); // 8 + 3 + 1 + 0.75 + 4
  assert.equal(calculateTotal(st, true), 20.75); // +4 delivery
});

test('computeStepStates tracks progression and Top it off enablement', () => {
  const norm = (v) => JSON.parse(JSON.stringify(v));
  const empty = { hasRice: false, piles: [], sauces: [] };
  assert.deepEqual(norm(computeStepStates(empty)), {
    done: [false, false, false, false],
    current: 0,
    canTopOff: false,
  });

  const riceOnly = { hasRice: true, piles: [], sauces: [] };
  assert.deepEqual(norm(computeStepStates(riceOnly)), {
    done: [true, false, false, false],
    current: 1,
    canTopOff: false,
  });

  const riceAndSalmon = { hasRice: true, piles: [{ id: 'salmon' }], sauces: [] };
  assert.deepEqual(norm(computeStepStates(riceAndSalmon)), {
    done: [true, true, false, false],
    current: 2,
    canTopOff: true,
  });

  const allDone = {
    hasRice: true,
    piles: [{ id: 'tuna' }, { id: 'mango' }],
    sauces: [{ id: 'shoyu' }],
  };
  assert.deepEqual(norm(computeStepStates(allDone)), {
    done: [true, true, true, true],
    current: -1,
    canTopOff: true,
  });
});

test('isInsideRiceEllipse accurately checks center vs corners', () => {
  assert.equal(isInsideRiceEllipse(0.5, 0.375), true);
  assert.equal(isInsideRiceEllipse(0.02, 0.95), false);
});

test('calculateTotal includes drinks quantities and tip percentage accurately', () => {
  const st = {
    hasRice: true,
    piles: [{ id: 'salmon', nx: 0.5, ny: 0.37 }],
    sideId: 'miso',
    drinks: { yuzu: 2, matcha: 1 }, // 2*3.00 + 3.50 = 9.50
    deliveryMode: 'delivery',
  };
  // Subtotal: 8 + 3 + 2.50 + 9.50 = 23.00
  assert.equal(calculateTotal(st, false, 0), 23.0);
  // With delivery +4 = 27.00
  assert.equal(calculateTotal(st, true, 0), 27.0);
  // With 15% tip on subtotal (23 * 0.15 = 3.45) + delivery 4 = 30.45
  assert.equal(calculateTotal(st, true, 15), 30.45);
});

test('buildAutoSauceStroke and generateRandomBowl produce valid bowls inside rice ellipse', () => {
  const stroke = sandbox.globalThis.EXPORTED.buildAutoSauceStroke('spicymayo', 0);
  assert.ok(stroke && stroke.points.length >= 10);
  assert.equal(stroke.color, '#ee8a3a');

  let seed = 0.42;
  const detRng = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  const bowl = sandbox.globalThis.EXPORTED.generateRandomBowl(detRng);
  assert.equal(bowl.hasRice, true);
  assert.ok(bowl.piles.length >= 3 && bowl.piles.length <= 5);
  assert.equal(bowl.sauces.length, 1);
  assert.ok(Boolean(bowl.sideId));
  for (const p of bowl.piles) {
    assert.equal(isInsideRiceEllipse(p.nx, p.ny, 1.0), true);
  }
});

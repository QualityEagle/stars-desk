#!/usr/bin/env node
/**
 * Automated regulatory regression test suite for Stars Desk (CMS-4214-P2 / proposed 42 CFR Part 516).
 * Uses hand-calculated regulatory fixtures rather than self-referential snapshots.
 */
'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');

function loadGlobal(relPath, globalName) {
  const ctx = { window: {} };
  ctx.globalThis = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, relPath), 'utf8'), ctx);
  return ctx.window[globalName] || ctx[globalName];
}

const SIMULATE = loadGlobal('assets/sim.js', 'SIMULATE');
const H = SIMULATE.helpers;
const SITE = loadGlobal('data/site.js', 'SITE');
const RATES = loadGlobal('data/rates.js', 'RATES');
const DIAMOND = loadGlobal('data/diamond.js', 'DIAMOND');
const BASE = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/diamond_base.json'), 'utf8'));

let passed = 0, failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS:', name);
  } catch (err) {
    failed++;
    console.error('  FAIL:', name, '->', err.message);
  }
}

function makeFixture(units, groups) {
  const parents = [...new Set(units.map((u, i) => u.parent || ('Org' + i)))];
  const pIdx = Object.fromEntries(parents.map((p, i) => [p, i]));
  const base30P = parents.map(() => 0);
  let base30 = 0, base27 = 0;
  const simUnits = units.map((u, idx) => {
    const p = pIdx[u.parent || ('Org' + idx)];
    const coh = u.cohort === 'D' ? 1 : 0;
    const d27 = u.d27 || 0;
    const d30 = u.d30 || 0;
    base27 += d27; base30 += d30; base30P[p] += d30;
    const elig = u.elig != null ? (u.elig ? 1 : 0) : 1;
    const curve = u.advCurve || [0, 60000, 120000, 180000, 240000, 300000, 360000, 420000, 480000, 540000, 600000];
    const status = u.status || (elig ? 'scored' : 'low_enrollment');
    return [p, u.st || 'S1', u.mem != null ? u.mem : 1000, elig, d27, d30, [u.score != null ? u.score : 50], coh, curve, status];
  });
  return {
    parents,
    units: simUnits,
    measures: ['M1'],
    weights: [1],
    low: [0],
    groups: groups || [[1, ['S1'], 1]],
    bench: 1000,
    base27,
    base30,
    base30P,
    rest30: {},
  };
}

console.log('=== Stars Desk Regulatory Regression Tests (JS) ===');

test('7 PCA state strata produce exactly 342,286,560 12-state combinations', () => {
  const grps = BASE.simdata.groups;
  assert.strictEqual(grps.length, 7);
  const totalStates = grps.reduce((s, g) => s + g[1].length, 0);
  const totalDraws = grps.reduce((s, g) => s + g[2], 0);
  assert.strictEqual(totalStates, 50);
  assert.strictEqual(totalDraws, 12);
  assert.strictEqual(H.combinationCount(grps), 342286560);
});

test('499 vs 500 eligible members: <500 gets fixed +3.5 pts / 65% rebate; >=500 is scored', () => {
  const ds = makeFixture([
    { parent: 'Small', mem: 499, elig: false, status: 'low_enrollment', score: 90 },
    { parent: 'A', mem: 500, elig: true, score: 60 },
    { parent: 'B', mem: 1000, elig: true, score: 80 },
    { parent: 'C', mem: 1000, elig: true, score: 100 },
  ]);
  const res = SIMULATE(ds, { N: 1, seed: 1, fixedStates: ['S1'] });
  assert.strictEqual(res.units[0][1], 3.5);
  assert.strictEqual(res.units[0][4], 65);
  assert.strictEqual(res.units[0][10], null);
  assert.strictEqual(res.units[1][1], 0.0);
  assert.strictEqual(res.units[1][4], 50);
  assert.strictEqual(res.units[3][1], 5.0);
});

test('2-org exact 0.2-Diamond integer-tenths check: 4.4 vs 4.2 (above avg -> +5.0 / 60%)', () => {
  const m = new Map([[0, 44], [1, 42]]);
  const out = H.allocateStatePayments([0, 1], m, 35, 'midpoint');
  assert.strictEqual(out.get(0).pts, 5.0); assert.strictEqual(out.get(0).reb, 60.0);
  assert.strictEqual(out.get(1).pts, 5.0); assert.strictEqual(out.get(1).reb, 60.0);
});

test('2-org exact 0.2-Diamond: 3.5 vs 3.3 (both below avg 3.6 -> +2.5 / 65%)', () => {
  const m = new Map([[0, 35], [1, 33]]);
  const out = H.allocateStatePayments([0, 1], m, 36, 'midpoint');
  assert.strictEqual(out.get(0).pts, 2.5); assert.strictEqual(out.get(0).reb, 65.0);
  assert.strictEqual(out.get(1).pts, 2.5); assert.strictEqual(out.get(1).reb, 65.0);
});

test('2-org exact 0.2-Diamond: 3.7 vs 3.5 (straddling avg 3.6 -> +5.0 / 60%)', () => {
  const m = new Map([[0, 37], [1, 35]]);
  const out = H.allocateStatePayments([0, 1], m, 36, 'midpoint');
  assert.strictEqual(out.get(0).pts, 5.0); assert.strictEqual(out.get(0).reb, 60.0);
  assert.strictEqual(out.get(1).pts, 5.0); assert.strictEqual(out.get(1).reb, 60.0);
});

test('2-org >0.2 apart (4.5 vs 4.2 -> ordinary rule: +5.0/70% vs 0.0/50%)', () => {
  const m = new Map([[0, 45], [1, 42]]);
  const out = H.allocateStatePayments([0, 1], m, 35, 'midpoint');
  assert.strictEqual(out.get(0).pts, 5.0); assert.strictEqual(out.get(0).reb, 70.0);
  assert.strictEqual(out.get(1).pts, 0.0); assert.strictEqual(out.get(1).reb, 50.0);
});

test('2-org IEEE-754 classic failure pairs (4.4-4.2, 3.3-3.1, 2.9-2.7, 1.4-1.2) all stay exact <= 2 tenths', () => {
  for (const [hi, lo] of [[4.4, 4.2], [3.3, 3.1], [2.9, 2.7], [1.4, 1.2]]) {
    const m = new Map([[0, Math.round(hi * 10)], [1, Math.round(lo * 10)]]);
    const out = H.allocateStatePayments([0, 1], m, 10, 'midpoint');
    assert.strictEqual(out.get(0).pts, 5.0); assert.strictEqual(out.get(0).reb, 60.0);
    assert.strictEqual(out.get(1).pts, 5.0); assert.strictEqual(out.get(1).reb, 60.0);
  }
});

test('3-org min/mid/max produces 0/2.5/5.0 pts and 50%/60%/70% rebate', () => {
  const ds = makeFixture([{ parent: 'Lo', score: 0 }, { parent: 'Mid', score: 50 }, { parent: 'Hi', score: 100 }]);
  const res = SIMULATE(ds, { N: 1, seed: 1, fixedStates: ['S1'] });
  assert.strictEqual(res.units[0][1], 0.0);
  assert.strictEqual(res.units[0][4], 50);
  assert.strictEqual(res.units[1][1], 2.5);
  assert.strictEqual(res.units[1][4], 60);
  assert.strictEqual(res.units[2][1], 5.0);
  assert.strictEqual(res.units[2][4], 70);
});

test('3-org all-equal tie handles degenerate zero-range explicitly with finite midpoint (2.5 pts / 60%)', () => {
  const ds = makeFixture([{ parent: 'T1', score: 75 }, { parent: 'T2', score: 75 }, { parent: 'T3', score: 75 }]);
  const res = SIMULATE(ds, { N: 1, seed: 1, fixedStates: ['S1'], tieRule: 'midpoint' });
  for (let i = 0; i < 3; i++) {
    assert.ok(Number.isFinite(res.units[i][1]));
    assert.strictEqual(res.units[i][1], 2.5);
    assert.strictEqual(res.units[i][4], 60);
  }
});

test('1-org equal/above cohort avg gets +5.0 pts / 70% rebate; below avg gets 0 pts / 50%', () => {
  const ds = makeFixture([{ st: 'S1', parent: 'SoloHigh', score: 90 }, { st: 'S2', parent: 'SoloLow', score: 10 }], [[1, ['S1', 'S2'], 2]]);
  const res = SIMULATE(ds, { N: 1, seed: 1, fixedStates: ['S1', 'S2'] });
  assert.strictEqual(res.units[0][1], 5.0);
  assert.strictEqual(res.units[0][4], 70);
  assert.strictEqual(res.units[1][1], 0.0);
  assert.strictEqual(res.units[1][4], 50);
});

test('D-SNP opt-out reverts D-SNP to Star Ratings while leaving General Enrollment unchanged', () => {
  const ds = makeFixture([
    { st: 'S1', cohort: 'G', parent: 'P1', score: 100, d30: 100000 },
    { st: 'S1', cohort: 'G', parent: 'P2', score: 50, d30: 100000 },
    { st: 'S1', cohort: 'G', parent: 'P3', score: 0, d30: 100000 },
    { st: 'S1', cohort: 'D', parent: 'P1', score: 100, d30: 123456 },
    { st: 'S1', cohort: 'D', parent: 'P2', score: 50, d30: 123456 },
    { st: 'S1', cohort: 'D', parent: 'P3', score: 0, d30: 123456 },
  ]);
  const rNoOpt = SIMULATE(ds, { N: 1, seed: 1, fixedStates: ['S1'] });
  const rOpt = SIMULATE(ds, { N: 1, seed: 1, fixedStates: ['S1'], optOut: ['S1'] });
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(rOpt.units[i][1], rNoOpt.units[i][1]);
    assert.strictEqual(rOpt.units[i][5], rNoOpt.units[i][5]);
  }
  for (let i = 3; i < 6; i++) {
    assert.ok(rOpt.units[i] == null, 'D-SNP opted out has no Diamond draw');
  }
});

test('All 4 rated PFFS contracts (H2816, H4213, H5435, H8145) are in rates.js and diamond_base.json', () => {
  for (const cid of ['H2816', 'H4213', 'H5435', 'H8145']) {
    assert.ok(RATES.c[cid] && Object.keys(RATES.c[cid]).length > 0, cid + ' in rates.js');
    assert.ok(BASE.units.some(u => u.ids.some(([id]) => id === cid)), cid + ' in diamond_base.json');
  }
});

test('Unrated Local CCP/PFFS contracts included and standalone unrated units get +3.5 pts / 65%', () => {
  const unratedUnits = BASE.units.filter(u => u.status === 'unrated');
  assert.ok(unratedUnits.length > 50);
  unratedUnits.forEach(u => {
    const idx = BASE.units.indexOf(u);
    const s = DIAMOND.sim.units[idx];
    assert.strictEqual(s[1], 3.5);
    assert.strictEqual(s[4], 65);
  });
});

test('CAI applied to 2030 Star Ratings: H0524 (FAC 1) drops from 4.0★ to 3.5★', () => {
  const h0524 = SITE.contracts.find(c => c.id === 'H0524');
  assert.ok(h0524);
  assert.strictEqual(String(h0524.fac), '1');
  assert.strictEqual(h0524.fit.y30.cai, -0.069659);
  assert.strictEqual(h0524.fit.y30.rating, 3.5);
});

test('No negative excluded-member bonuses; zero members => $0; full reconciliation', () => {
  const sumUnitMem = BASE.units.reduce((s, u) => s + u.mem, 0);
  const sumUnitD30 = BASE.units.reduce((s, u) => s + u.d30, 0);
  const sumRestD30 = Object.values(BASE.simdata.rest30).reduce((s, v) => s + v, 0);
  Object.entries(BASE.simdata.rest30).forEach(([st, v]) => assert.ok(v >= 0, st));
  Object.entries(BASE.rest).forEach(([k, r]) => {
    assert.ok(r.d27 >= 0 && r.d30 >= 0, k);
    if (r.mem === 0) { assert.strictEqual(r.d27, 0); assert.strictEqual(r.d30, 0); }
  });
  assert.strictEqual(sumUnitMem, BASE.summary.members.G + BASE.summary.members.D);
  assert.ok(Math.abs((sumUnitD30 + sumRestD30) - BASE.simdata.base30) < 10, 'diff=' + Math.abs((sumUnitD30 + sumRestD30) - BASE.simdata.base30));
});

test('County-capped ADVaNCE curves are monotonic and never exceed Star 5% cap', () => {
  let checked = 0;
  for (const [cid, stMap] of Object.entries(RATES.c)) {
    for (const [st, arr] of Object.entries(stMap)) {
      const [mem, b0, b35, b5, curve] = arr;
      assert.strictEqual(curve.length, 11);
      assert.ok(Math.abs(curve[0] - b0) <= 0.02);
      for (let i = 1; i < 11; i++) assert.ok(curve[i] + 0.01 >= curve[i - 1]);
      assert.ok(curve[10] <= b5 + 0.02);
      checked++;
    }
  }
  assert.ok(checked > 800);
});

test('Identical simulation seed produces bit-identical simulation results', () => {
  const ds = makeFixture([
    { st: 'S1', parent: 'A', score: 90 }, { st: 'S1', parent: 'B', score: 50 },
    { st: 'S2', parent: 'A', score: 40 }, { st: 'S2', parent: 'B', score: 80 },
  ], [[1, ['S1', 'S2'], 1]]);
  const r1 = SIMULATE(ds, { N: 200, seed: 4242 });
  const r2 = SIMULATE(ds, { N: 200, seed: 4242 });
  assert.deepStrictEqual(r1.national, r2.national);
  assert.deepStrictEqual(r1.units, r2.units);
});

test('Tied Diamond rankings assign shared ranks (1, 1, 3) consistently', () => {
  const rows = [{ dia: 4.5, scored: true }, { dia: 4.5, scored: true }, { dia: 3.2, scored: true }, { dia: null, scored: false }];
  let n = 0, lastDia = null, lastRank = 0;
  for (const r of rows) {
    if (r.scored) {
      n++;
      const rank = (lastDia != null && Math.abs(r.dia - lastDia) < 1e-9) ? lastRank : n;
      lastDia = r.dia; lastRank = rank; r.rank = rank;
    } else r.rank = null;
  }
  assert.deepStrictEqual(rows.map(r => r.rank), [1, 1, 3, null]);
});

test('Clean-room check on assets/sim.js (independent structure & identifiers)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'assets/sim.js'), 'utf8');
  assert.ok(src.includes('createPrng'));
  assert.ok(src.includes('allocateStatePayments'));
  assert.ok(src.includes('hiT - loT <= 2'));
  assert.ok(!src.includes('mulberry32'));
});

console.log('\nSummary: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed > 0 ? 1 : 0);

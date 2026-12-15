/**
 * ADVaNCE MA simulation.
 *
 * Draws 12 states the way the CY2028 proposed rule describes (2 from each of
 * groups 1–5, 1 from each of groups 6–7), rescales 2027 measure rates inside
 * the drawn states, assigns Diamond scores, and pays a within-state bonus.
 * The random generator is fixed so a seed repeats a draw sequence exactly.
 *
 * Unit row: [parentIndex, state, members, eligible, bonusToday, bonus2030, values]
 * Eligible = 1 when the parent-state is Diamond-scored; 0 receives a fixed
 * +3.5 points and a 65% rebate.
 */
function SIMULATE(SD, N, seed, progress, fixedSel) {
  const W = SD.weights, LOW = SD.low, NM = W.length, BM = SD.bench * 12 / 100;
  const U = SD.units, NU = U.length;
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const byState = {};
  U.forEach((u, i) => { (byState[u[1]] = byState[u[1]] || []).push(i); });
  const pct = (a, p) => {
    if (!a.length) return NaN;
    const b = Float64Array.from(a).sort();
    const x = (b.length - 1) * p, lo = Math.floor(x), hi = Math.ceil(x);
    return b[lo] + (b[hi] - b[lo]) * (x - lo);
  };
  const acc = U.map(() => ({ pts: [], usd: [], reb: [], dia: 0, rmin: 1e9, rmax: 0 }));
  const stAcc = {};
  const parentMem = new Float64Array(SD.parents.length);
  U.forEach(u => { parentMem[u[0]] += u[2]; });
  const base30P = new Float64Array(SD.parents.length);
  U.forEach(u => { base30P[u[0]] += u[5]; });
  const bigP = [];
  parentMem.forEach((m, i) => { if (m >= 20000) bigP.push(i); });
  const bigIdx = new Int32Array(SD.parents.length).fill(-1);
  bigP.forEach((p, k) => { bigIdx[p] = k; });
  const pDraws = bigP.map(() => new Float64Array(N));
  const pSum = new Float64Array(SD.parents.length);
  const nat = new Float64Array(N);

  for (let d = 0; d < N; d++) {
    const sel = [];
    if (fixedSel) sel.push(...fixedSel);
    else {
      for (const [g, sts, k] of SD.groups) {
        const a = sts.slice();
        for (let i = 0; i < k; i++) {
          const j = i + Math.floor(rnd() * (a.length - i));
          [a[i], a[j]] = [a[j], a[i]];
          sel.push(a[i]);
        }
      }
    }
    const X = [];
    sel.forEach(st => (byState[st] || []).forEach(i => X.push(i)));
    const n = X.length;
    const el = X.map(i => U[i][3] === 1);
    const R = Array.from({ length: n }, () => new Float64Array(NM).fill(NaN));
    for (let j = 0; j < NM; j++) {
      const e = [];
      for (let k = 0; k < n; k++) {
        const v = U[X[k]][6][j];
        if (el[k] && v != null) e.push(v);
      }
      if (!e.length) continue;
      const q1 = pct(e, .25), q3 = pct(e, .75);
      const lo = q1 - 3 * (q3 - q1), hi = q3 + 3 * (q3 - q1);
      const vc = X.map(i => {
        const v = U[i][6][j];
        return v == null ? NaN : Math.min(hi, Math.max(lo, v));
      });
      let mn = Infinity, mx = -Infinity;
      for (let k = 0; k < n; k++) if (el[k] && !isNaN(vc[k])) { mn = Math.min(mn, vc[k]); mx = Math.max(mx, vc[k]); }
      for (let k = 0; k < n; k++) {
        if (isNaN(vc[k])) continue;
        let r = mx > mn ? (vc[k] - mn) / (mx - mn) * 100 : 50;
        R[k][j] = LOW[j] ? 100 - r : r;
      }
    }
    const ov = new Float64Array(n).fill(NaN);
    for (let k = 0; k < n; k++) {
      let sw = 0, sx = 0;
      for (let j = 0; j < NM; j++) if (!isNaN(R[k][j])) { sw += W[j]; sx += W[j] * R[k][j]; }
      if (sw > 0) ov[k] = sx / sw;
    }
    const ok = el.map((e, k) => e && !isNaN(ov[k]));
    const okv = [];
    for (let k = 0; k < n; k++) if (ok[k]) okv.push(ov[k]);
    const p1 = pct(okv, .01), p99 = pct(okv, .99);
    const dia = Array.from(ov, v => isNaN(v) ? NaN : Math.floor(Math.min(5, Math.max(1, 1 + 4 * (v - p1) / (p99 - p1))) * 10 + 0.5) / 10);
    let dw = 0, dm = 0;
    for (let k = 0; k < n; k++) if (ok[k]) { dw += U[X[k]][2]; dm += U[X[k]][2] * dia[k]; }
    const avg = dm / dw;
    const pts = new Float64Array(n), reb = new Float64Array(n);
    for (let k = 0; k < n; k++) if (!ok[k]) { pts[k] = 3.5; reb[k] = 65; }
    const rank = new Float64Array(n).fill(NaN);
    for (const st of sel) {
      const I = [];
      for (let k = 0; k < n; k++) if (ok[k] && U[X[k]][1] === st) I.push(k);
      I.forEach(k => { let r = 1; I.forEach(m => { if (dia[m] > dia[k]) r++; }); rank[k] = r; });
      if (I.length >= 3) {
        let mn = Infinity, mx = -Infinity;
        I.forEach(k => { mn = Math.min(mn, dia[k]); mx = Math.max(mx, dia[k]); });
        I.forEach(k => {
          const f = mx > mn ? (dia[k] - mn) / (mx - mn) : 1;
          pts[k] = Math.floor(f * 50 + 0.5) / 10;
          reb[k] = Math.floor(50 + f * 20 + 0.5);
        });
      } else if (I.length === 2) {
        const [a, b] = dia[I[0]] >= dia[I[1]] ? I : [I[1], I[0]];
        if (dia[a] - dia[b] <= 0.2) {
          const straddle = (dia[a] >= avg) !== (dia[b] >= avg);
          [a, b].forEach(k => {
            if (straddle || dia[k] >= avg) { pts[k] = 5; reb[k] = 60; }
            else { pts[k] = 2.5; reb[k] = 65; }
          });
        } else {
          pts[a] = 5; reb[a] = 70;
          if (dia[b] >= avg) { pts[b] = 2.5; reb[b] = 65; }
          else { pts[b] = 0; reb[b] = 50; }
        }
      } else if (I.length === 1) {
        const k = I[0];
        if (dia[k] >= avg) { pts[k] = 5; reb[k] = 70; }
        else { pts[k] = 0; reb[k] = 50; }
      }
    }
    let tot = SD.base30;
    const pd = new Map();
    for (let k = 0; k < n; k++) {
      const i = X[k], u = U[i], usd = BM * u[2] * pts[k];
      tot += usd - u[5];
      const a = acc[i];
      a.pts.push(pts[k]); a.usd.push(usd); a.reb.push(reb[k]);
      if (!isNaN(dia[k]) && ok[k]) a.dia += dia[k];
      if (!isNaN(rank[k])) { a.rmin = Math.min(a.rmin, rank[k]); a.rmax = Math.max(a.rmax, rank[k]); }
      const sa = stAcc[u[1]] = stAcc[u[1]] || { n: 0, d: -1, sum: 0, draws: [] };
      if (sa.d !== d) { sa.d = d; sa.n++; sa.draws.push(0); }
      sa.draws[sa.draws.length - 1] += usd;
      sa.sum += usd;
      pd.set(u[0], (pd.get(u[0]) || 0) + usd - u[5]);
    }
    nat[d] = tot;
    for (let p = 0; p < pSum.length; p++) pSum[p] += base30P[p];
    pd.forEach((v, p) => { pSum[p] += v; });
    bigP.forEach((p, k2) => { pDraws[k2][d] = base30P[p] + (pd.get(p) || 0); });
    if (progress && (d + 1) % 250 === 0) progress(d + 1, N);
  }

  const r0 = (x, k = 0) => isNaN(x) ? null : +x.toFixed(k);
  const res = { N, seed, nat: {}, units: {}, states: {}, parents: {} };
  const na = Array.from(nat);
  res.nat = {
    mean: r0(na.reduce((a, b) => a + b, 0) / N),
    p5: r0(pct(na, .05)), p25: r0(pct(na, .25)), p50: r0(pct(na, .5)),
    p75: r0(pct(na, .75)), p95: r0(pct(na, .95)),
    min: r0(Math.min(...na)), max: r0(Math.max(...na))
  };
  const lo = Math.floor(res.nat.min / 2e8) * 2e8, hi = Math.ceil(res.nat.max / 2e8) * 2e8;
  const nb = Math.round((hi - lo) / 2e8);
  const h = new Array(nb).fill(0);
  na.forEach(v => { h[Math.min(nb - 1, Math.floor((v - lo) / 2e8))]++; });
  res.nat.hist = h.map((c, i) => [lo + i * 2e8, lo + (i + 1) * 2e8, c]);
  acc.forEach((a, i) => {
    if (!a.pts.length) return;
    const m = a.pts.length;
    res.units[i] = [
      m,
      r0(a.pts.reduce((x, y) => x + y, 0) / m, 2),
      r0(pct(a.pts, .05), 2),
      r0(pct(a.pts, .95), 2),
      r0(a.reb.reduce((x, y) => x + y, 0) / m, 1),
      r0(a.usd.reduce((x, y) => x + y, 0) / m),
      r0(pct(a.usd, .05)),
      r0(pct(a.usd, .95)),
      a.rmax ? a.rmin : null,
      a.rmax || null,
      U[i][3] ? r0(a.dia / m, 2) : null
    ];
  });
  Object.entries(stAcc).forEach(([st, a]) => {
    res.states[st] = [a.n, r0(a.sum / a.n), r0(pct(a.draws, .05)), r0(pct(a.draws, .95))];
  });
  for (let p = 0; p < pSum.length; p++) {
    const k = bigIdx[p];
    res.parents[p] = k >= 0
      ? [r0(pSum[p] / N), r0(pct(Array.from(pDraws[k]), .05)), r0(pct(Array.from(pDraws[k]), .95))]
      : [r0(pSum[p] / N), null, null];
  }
  return res;
}

if (typeof module !== 'undefined' && module.exports) module.exports = SIMULATE;
if (typeof window !== 'undefined') window.SIMULATE = SIMULATE;

if (typeof module !== 'undefined' && require.main === module) {
  const fs = require('fs');
  const sd = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const draws = +(process.argv[4] || 10000);
  const seed = +(process.argv[5] || 2026);
  const t = Date.now();
  const res = SIMULATE(sd, draws, seed);
  fs.writeFileSync(process.argv[3], JSON.stringify(res));
  console.log('draws', draws, 'ms', Date.now() - t, 'nat', res.nat.mean, 'NY', JSON.stringify(res.states.NY));
}

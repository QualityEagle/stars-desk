/**
 * ADVaNCE MA simulation (cohort-aware).
 *
 * Draws 12 states the way the CY2028 proposed rule describes (2 from each of
 * groups 1–5, 1 from each of groups 6–7; proposed § 516.100(e)(1)), then, within
 * the drawn states and separately for each cohort (General Enrollment and D-SNP;
 * § 516.5 "Cohort", preamble section VIII.F.3.a), trims outliers, rescales 2027
 * measure rates, assigns Diamond scores, and pays a within-state, within-cohort bonus.
 * The random generator is fixed so a seed repeats a draw sequence exactly.
 *
 * Unit row: [parentIndex, state, members, scored, bonusToday, bonus2030, values, cohort]
 *   scored = 1 when the parent-cohort-state is Diamond-scored; 0 (low enrollment
 *   or too few measures) receives a fixed +3.5 points and a 65% rebate.
 *   cohort = 0 General Enrollment, 1 D-SNP.
 * [12] = average Overall Score (0–100, proposed § 516.215(d)(2)(iii)) across the unit's
 * draws, averaged the same way as the Diamond score in [10]; null when not scored.
 * Each unit result also carries [11] = [[points, rebate %, draws], ...], the joint
 * distribution used for the rebate-dollar estimate (bid held fixed, so it is not linear).
 * Members outside the model (EGWP, I-SNP, MSA, regional PPO, and D-SNPs in a state
 * that opted out) keep their 2030 Star Rating bonus. SD.base30 and SD.base30P
 * already include them, and SD.rest30[state] carries their dollars for state totals.
 *
 * opts.optOut: array of state abbreviations whose Medicaid agency opts all
 * D-SNPs out of the model (proposed § 516.100(c)).
 */
function SIMULATE(SD, N, seed, progress, fixedSel, opts) {
  const W = SD.weights, LOW = SD.low, NM = W.length, BM = SD.bench * 12 / 100;
  const U = SD.units, NU = U.length;
  const optOut = new Set((opts && opts.optOut) || []);
  const REST = SD.rest30 || {};
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const coh = i => U[i][7] || 0;
  const byState = {};
  U.forEach((u, i) => { (byState[u[1]] = byState[u[1]] || []).push(i); });
  const pct = (a, p) => {
    if (!a.length) return NaN;
    const b = Float64Array.from(a).sort();
    const x = (b.length - 1) * p, lo = Math.floor(x), hi = Math.ceil(x);
    return b[lo] + (b[hi] - b[lo]) * (x - lo);
  };
  const acc = U.map(() => ({ pts: [], usd: [], reb: [], dia: 0, rmin: 1e9, rmax: 0, pr: new Map(), ov: 0 }));
  const stAcc = {};
  const NP = SD.parents.length;
  const parentMem = new Float64Array(NP);
  U.forEach(u => { parentMem[u[0]] += u[2]; });
  const base30P = new Float64Array(NP);
  if (SD.base30P) SD.base30P.forEach((v, p) => { base30P[p] = v || 0; });
  else U.forEach(u => { base30P[u[0]] += u[5]; });
  const bigP = [];
  parentMem.forEach((m, i) => { if (m >= 20000) bigP.push(i); });
  const bigIdx = new Int32Array(NP).fill(-1);
  bigP.forEach((p, k) => { bigIdx[p] = k; });
  const pDraws = bigP.map(() => new Float64Array(N));
  const pSum = new Float64Array(NP);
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
    const stDraw = {};
    sel.forEach(st => { stDraw[st] = REST[st] || 0; });
    const X = [];
    sel.forEach(st => (byState[st] || []).forEach(i => {
      if (coh(i) === 1 && optOut.has(st)) stDraw[st] += U[i][5];
      else X.push(i);
    }));
    const n = X.length;
    const el = X.map(i => U[i][3] === 1);
    const cx = X.map(i => coh(i));
    const R = Array.from({ length: n }, () => new Float64Array(NM).fill(NaN));
    const dia = new Float64Array(n).fill(NaN);
    const ovs = new Float64Array(n).fill(NaN);
    const ok = new Array(n).fill(false);
    const avgC = [NaN, NaN];
    for (let c = 0; c < 2; c++) {
      const K = [];
      for (let k = 0; k < n; k++) if (cx[k] === c) K.push(k);
      if (!K.length) continue;
      for (let j = 0; j < NM; j++) {
        const e = [];
        K.forEach(k => { const v = U[X[k]][6][j]; if (el[k] && v != null) e.push(v); });
        if (!e.length) continue;
        const q1 = pct(e, .25), q3 = pct(e, .75);
        const lo = q1 - 3 * (q3 - q1), hi = q3 + 3 * (q3 - q1);
        const vc = {};
        K.forEach(k => { const v = U[X[k]][6][j]; vc[k] = v == null ? NaN : Math.min(hi, Math.max(lo, v)); });
        let mn = Infinity, mx = -Infinity;
        K.forEach(k => { if (el[k] && !isNaN(vc[k])) { mn = Math.min(mn, vc[k]); mx = Math.max(mx, vc[k]); } });
        K.forEach(k => {
          if (isNaN(vc[k])) return;
          const r = mx > mn ? (vc[k] - mn) / (mx - mn) * 100 : 50;
          R[k][j] = LOW[j] ? 100 - r : r;
        });
      }
      const ov = {};
      K.forEach(k => {
        let sw = 0, sx = 0;
        for (let j = 0; j < NM; j++) if (!isNaN(R[k][j])) { sw += W[j]; sx += W[j] * R[k][j]; }
        ov[k] = sw > 0 ? sx / sw : NaN;
        ovs[k] = ov[k];
        ok[k] = el[k] && !isNaN(ov[k]);
      });
      const okv = K.filter(k => ok[k]).map(k => ov[k]);
      const p1 = pct(okv, .01), p99 = pct(okv, .99);
      K.forEach(k => {
        const v = ov[k];
        dia[k] = isNaN(v) ? NaN : Math.floor(Math.min(5, Math.max(1, p99 > p1 ? 1 + 4 * (v - p1) / (p99 - p1) : 3)) * 10 + 0.5) / 10;
      });
      let dw = 0, dm = 0;
      K.forEach(k => { if (ok[k]) { dw += U[X[k]][2]; dm += U[X[k]][2] * dia[k]; } });
      avgC[c] = dw ? dm / dw : NaN;
    }
    const pts = new Float64Array(n), reb = new Float64Array(n);
    for (let k = 0; k < n; k++) if (!ok[k]) { pts[k] = 3.5; reb[k] = 65; }
    const rank = new Float64Array(n).fill(NaN);
    for (const st of sel) {
      for (let c = 0; c < 2; c++) {
        const I = [];
        for (let k = 0; k < n; k++) if (ok[k] && cx[k] === c && U[X[k]][1] === st) I.push(k);
        const avg = avgC[c];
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
    }
    let tot = SD.base30;
    const pd = new Map();
    for (let k = 0; k < n; k++) {
      const i = X[k], u = U[i], usd = BM * u[2] * pts[k];
      tot += usd - u[5];
      const a = acc[i];
      a.pts.push(pts[k]); a.usd.push(usd); a.reb.push(reb[k]);
      const pk = pts[k].toFixed(1) + "|" + reb[k];
      a.pr.set(pk, (a.pr.get(pk) || 0) + 1);
      if (!isNaN(dia[k]) && ok[k]) { a.dia += dia[k]; a.ov += ovs[k]; }
      if (!isNaN(rank[k])) { a.rmin = Math.min(a.rmin, rank[k]); a.rmax = Math.max(a.rmax, rank[k]); }
      stDraw[u[1]] += usd;
      pd.set(u[0], (pd.get(u[0]) || 0) + usd - u[5]);
    }
    Object.keys(stDraw).forEach(st => {
      const sa = stAcc[st] = stAcc[st] || { n: 0, sum: 0, draws: [] };
      sa.n++; sa.sum += stDraw[st]; sa.draws.push(stDraw[st]);
    });
    nat[d] = tot;
    for (let p = 0; p < NP; p++) pSum[p] += base30P[p];
    pd.forEach((v, p) => { pSum[p] += v; });
    bigP.forEach((p, k2) => { pDraws[k2][d] = base30P[p] + (pd.get(p) || 0); });
    if (progress && (d + 1) % 250 === 0) progress(d + 1, N);
  }

  const r0 = (x, k = 0) => isNaN(x) ? null : +x.toFixed(k);
  const res = { N, seed, optOut: [...optOut].sort(), nat: {}, units: {}, states: {}, parents: {} };
  const na = Array.from(nat);
  res.nat = {
    mean: r0(na.reduce((a, b) => a + b, 0) / N),
    p5: r0(pct(na, .05)), p25: r0(pct(na, .25)), p50: r0(pct(na, .5)),
    p75: r0(pct(na, .75)), p95: r0(pct(na, .95)),
    min: r0(Math.min(...na)), max: r0(Math.max(...na))
  };
  const lo = Math.floor(res.nat.min / 2e8) * 2e8, hi = Math.ceil(res.nat.max / 2e8) * 2e8;
  const nb = Math.max(1, Math.round((hi - lo) / 2e8));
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
      U[i][3] ? r0(a.dia / m, 2) : null,
      [...a.pr].map(([k, n]) => { const [p, r] = k.split("|"); return [+p, +r, n]; }),
      U[i][3] ? r0(a.ov / m, 2) : null
    ];
  });
  Object.entries(stAcc).forEach(([st, a]) => {
    res.states[st] = [a.n, r0(a.sum / a.n), r0(pct(a.draws, .05)), r0(pct(a.draws, .95))];
  });
  for (let p = 0; p < NP; p++) {
    const k = bigIdx[p];
    res.parents[p] = k >= 0
      ? [r0(pSum[p] / N), r0(pct(Array.from(pDraws[k]), .05)), r0(pct(Array.from(pDraws[k]), .95))]
      : [r0(pSum[p] / N), null, null];
  }
  return res;
}

if (typeof module !== 'undefined' && module.exports) module.exports = SIMULATE;
if (typeof window !== 'undefined') window.SIMULATE = SIMULATE;

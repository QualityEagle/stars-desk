/**
 * ADVaNCE MA Diamond Ratings Monte Carlo Engine
 * Clean-room implementation from proposed 42 CFR Part 516 (CMS-4214-P2, FR Doc. 2026-23960).
 *
 * Key regulatory provisions implemented:
 *   - § 516.100(e)(1): Stratified selection of 12 states across 7 CMS PCA strata (2 from Groups 1-5, 1 from Groups 6-7)
 *   - § 516.100(c):    State Medicaid Director D-SNP opt-out
 *   - § 516.215(d):    Tukey 3xIQR winsorization, 0-100 min-max rescaling, lower-is-better flip,
 *                      weighted Overall Score rounded to 2 decimal places (§ 516.215(d)(2)(iii)(C))
 *   - § 516.220(b):    1st/99th percentile linear mapping to [1.0, 5.0] Diamonds in integer tenths (10..50)
 *   - § 516.230(b)-(c): 1-org, 2-org (exact integer-tenths <= 2 check for 0.2-Diamond rule), 3+-org relative
 *                      distance formulas, and +3.5 pts / 65% rebate for low-enrollment/unrated/insufficient units
 *   - § 516.600(j)(2): County-capped CY2027 benchmark bonus curves without double-bonus
 */
function buildAdvanceEngine(root) {
  "use strict";

  const STRATA_DRAWS = [2, 2, 2, 2, 2, 1, 1];
  const LOW_ENROLL_PTS = 3.5;
  const LOW_ENROLL_REB = 65.0;

  /** Deterministic PRNG (SplitMix32) for reproducible 12-state draws. */
  function createPrng(seedValue) {
    let state = (seedValue >>> 0) || 1;
    return function nextFloat() {
      state = (state + 0x9e3779b9) >>> 0;
      let z = state;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
      return ((z ^ (z >>> 16)) >>> 0) / 4294967296;
    };
  }

  /** Linearly interpolated quantile on a sorted numeric array. */
  function quantileSorted(sorted, q) {
    const n = sorted.length;
    if (!n) return NaN;
    if (n === 1) return sorted[0];
    const idx = (n - 1) * q;
    const lo = Math.floor(idx);
    const hi = Math.min(n - 1, lo + 1);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  }

  function quantile(values, q) {
    if (!values.length) return NaN;
    return quantileSorted(values.slice().sort((a, b) => a - b), q);
  }

  /** Evaluate an 11-point county-capped annual bonus dollar curve (p = 0.0, 0.5, ..., 5.0). */
  function evalCurve(curve, pts) {
    if (!curve || !curve.length) return 0;
    const clamped = Math.max(0, Math.min(5, pts));
    const pos = clamped * 2;
    const lo = Math.floor(pos);
    const hi = Math.min(curve.length - 1, lo + 1);
    if (lo === hi) return curve[lo];
    return curve[lo] + (curve[hi] - curve[lo]) * (pos - lo);
  }

  /** Normalize group entries from either [id, states[], drawCount] or states[]. */
  function normalizeGroups(groups) {
    return groups.map((entry, idx) => {
      if (Array.isArray(entry) && entry.length >= 2 && Array.isArray(entry[1])) {
        return { states: entry[1], draw: entry[2] || STRATA_DRAWS[idx] || 1 };
      }
      return { states: entry, draw: STRATA_DRAWS[idx] || 1 };
    });
  }

  /** Count total stratified 12-state combinations across the 7 CMS PCA strata. */
  function combinationCount(groups) {
    const norm = normalizeGroups(groups);
    let total = 1;
    for (let g = 0; g < norm.length; g++) {
      const n = norm[g].states.length;
      const k = norm[g].draw;
      let c = 1;
      for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1);
      total *= c;
    }
    return total;
  }

  /** Validate user-supplied forced state list against the 7 CMS PCA strata. */
  function validateForcedStates(groups, forced) {
    if (!forced) return null;
    if (!Array.isArray(forced) || forced.length === 0) {
      throw new Error("Forced states must be a non-empty array.");
    }
    const norm = normalizeGroups(groups);
    const validSet = new Set();
    for (const grp of norm) for (const st of grp.states) validSet.add(st);
    const seen = new Set();
    for (const raw of forced) {
      const st = String(raw).trim().toUpperCase();
      if (!validSet.has(st)) throw new Error("State '" + st + "' is not an eligible ADVaNCE MA state.");
      if (seen.has(st)) throw new Error("Duplicate state '" + st + "' in forced state selection.");
      seen.add(st);
    }
    return [...seen];
  }

  /** Draw 12 states without replacement within each of the 7 PCA strata (§ 516.100(e)(1)). */
  function sampleTwelveStates(groups, rng) {
    const norm = normalizeGroups(groups);
    const picked = [];
    for (let g = 0; g < norm.length; g++) {
      const pool = norm[g].states;
      const need = norm[g].draw;
      if (need === 1) {
        picked.push(pool[Math.floor(rng() * pool.length)]);
      } else {
        const first = Math.floor(rng() * pool.length);
        let second = Math.floor(rng() * (pool.length - 1));
        if (second >= first) second += 1;
        picked.push(pool[first], pool[second]);
      }
    }
    return picked;
  }

  /**
   * Score one cohort (General Enrollment or D-SNP) across the active drawn states.
   * Implements § 516.215(d) (Tukey 3xIQR, 0-100 rescaling, 2-decimal Overall Score)
   * and § 516.220(b) (p1/p99 linear mapping to integer tenths 10..50).
   */
  function scoreCohort(scoredUnits, measureCount, weights, lowIsBetterFlags) {
    const count = scoredUnits.length;
    const diaTenths = new Map();
    const overallScores = new Map();
    if (!count) return { diaTenths, overallScores, avgTenths: 30 };

    const rescaledByUnit = Array.from({ length: count }, () => new Array(measureCount).fill(null));
    for (let m = 0; m < measureCount; m++) {
      const rawVals = [];
      for (let idx = 0; idx < count; idx++) {
        const v = scoredUnits[idx].vals[m];
        if (v !== null && v !== undefined && Number.isFinite(v)) rawVals.push(v);
      }
      if (!rawVals.length) continue;
      rawVals.sort((a, b) => a - b);
      const q1 = quantileSorted(rawVals, 0.25);
      const q3 = quantileSorted(rawVals, 0.75);
      const fenceSpan = 3 * (q3 - q1);
      const lowerFence = q1 - fenceSpan;
      const upperFence = q3 + fenceSpan;

      const winsorized = new Array(count).fill(null);
      let minW = Infinity;
      let maxW = -Infinity;
      for (let idx = 0; idx < count; idx++) {
        const v = scoredUnits[idx].vals[m];
        if (v === null || v === undefined || !Number.isFinite(v)) continue;
        const w = v < lowerFence ? lowerFence : (v > upperFence ? upperFence : v);
        winsorized[idx] = w;
        if (w < minW) minW = w;
        if (w > maxW) maxW = w;
      }

      const span = maxW - minW;
      const invert = Boolean(lowIsBetterFlags[m]);
      for (let idx = 0; idx < count; idx++) {
        const w = winsorized[idx];
        if (w === null) continue;
        let score0100 = span > 0 ? ((w - minW) / span) * 100 : 50.0;
        if (invert) score0100 = 100.0 - score0100;
        rescaledByUnit[idx][m] = score0100;
      }
    }

    const roundedOverallList = [];
    for (let idx = 0; idx < count; idx++) {
      let weightedSum = 0;
      let weightTotal = 0;
      for (let m = 0; m < measureCount; m++) {
        const s = rescaledByUnit[idx][m];
        if (s !== null) {
          weightedSum += s * weights[m];
          weightTotal += weights[m];
        }
      }
      const rounded = weightTotal > 0 ? Math.round((weightedSum / weightTotal) * 100) / 100 : 50.0;
      overallScores.set(scoredUnits[idx].id, rounded);
      roundedOverallList.push(rounded);
    }

    const sortedOveralls = roundedOverallList.slice().sort((a, b) => a - b);
    const p01 = quantileSorted(sortedOveralls, 0.01);
    const p99 = quantileSorted(sortedOveralls, 0.99);
    const pSpan = p99 - p01;

    let sumTenths = 0;
    for (let idx = 0; idx < count; idx++) {
      const uid = scoredUnits[idx].id;
      const ov = overallScores.get(uid);
      let tenths;
      if (pSpan <= 0) {
        tenths = 30;
      } else {
        const clamped = ov < p01 ? p01 : (ov > p99 ? p99 : ov);
        const rawDia = 1.0 + 4.0 * ((clamped - p01) / pSpan);
        tenths = Math.max(10, Math.min(50, Math.round(rawDia * 10)));
      }
      diaTenths.set(uid, tenths);
      sumTenths += tenths;
    }

    return { diaTenths, overallScores, avgTenths: sumTenths / count };
  }

  /**
   * Allocate ADVaNCE MA benchmark bonus points and rebate shares for one state-cohort (§ 516.230).
   * Uses exact integer tenths (10..50) so the 0.2-Diamond rule (<= 2 tenths) has zero floating-point error.
   */
  function allocateStatePayments(stateScoredIds, diaTenths, avgTenths, tieRule) {
    const out = new Map();
    const k = stateScoredIds.length;
    if (k === 0) return out;

    if (k === 1) {
      const uid = stateScoredIds[0];
      const aboveOrEq = diaTenths.get(uid) >= avgTenths;
      out.set(uid, aboveOrEq ? { pts: 5.0, reb: 70.0 } : { pts: 0.0, reb: 50.0 });
      return out;
    }

    if (k === 2) {
      const u0 = stateScoredIds[0];
      const u1 = stateScoredIds[1];
      const t0 = diaTenths.get(u0);
      const t1 = diaTenths.get(u1);
      const hiId = t0 >= t1 ? u0 : u1;
      const loId = t0 >= t1 ? u1 : u0;
      const hiT = Math.max(t0, t1);
      const loT = Math.min(t0, t1);

      if (hiT - loT <= 2) {
        if (hiT < avgTenths) {
          out.set(hiId, { pts: 2.5, reb: 65.0 });
          out.set(loId, { pts: 2.5, reb: 65.0 });
        } else {
          out.set(hiId, { pts: 5.0, reb: 60.0 });
          out.set(loId, { pts: 5.0, reb: 60.0 });
        }
      } else {
        out.set(hiId, { pts: 5.0, reb: 70.0 });
        out.set(loId, { pts: 0.0, reb: 50.0 });
      }
      return out;
    }

    let minT = Infinity;
    let maxT = -Infinity;
    for (const uid of stateScoredIds) {
      const t = diaTenths.get(uid);
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
    }
    const spanT = maxT - minT;
    for (const uid of stateScoredIds) {
      if (spanT === 0) {
        out.set(uid, tieRule === "max" ? { pts: 5.0, reb: 70.0 } : { pts: 2.5, reb: 60.0 });
      } else {
        const rel = (diaTenths.get(uid) - minT) / spanT;
        out.set(uid, { pts: 5.0 * rel, reb: 50.0 + 20.0 * rel });
      }
    }
    return out;
  }

  function roundDec(val, digits) {
    if (!Number.isFinite(val)) return null;
    const f = Math.pow(10, digits || 0);
    return Math.round(val * f) / f;
  }

  /**
   * Main Monte Carlo entry point.
   * Accepts either SIMULATE(data, opts) or legacy positional SIMULATE(data, N, seed, progress, forced, opt).
   */
  function SIMULATE(data, optsOrN, legacySeed, legacyProgress, legacyForced, legacyOpt) {
    let cfg;
    if (typeof optsOrN === "number" || optsOrN === undefined) {
      const lo = legacyOpt || {};
      cfg = {
        N: optsOrN,
        seed: legacySeed,
        progress: legacyProgress,
        fixedStates: legacyForced,
        optOut: lo.optOut,
        tieRule: lo.tieRule
      };
    } else {
      cfg = optsOrN || {};
    }

    const groups = data.groups;
    const forcedInput = cfg.fixedStates || cfg.forced || null;
    const forcedStates = validateForcedStates(groups, forcedInput);
    const draws = forcedStates ? 1 : Math.max(1, Math.floor(cfg.N || 10000));
    const seed = (cfg.seed === undefined || cfg.seed === null ? 2026 : cfg.seed) >>> 0;
    const optOutSet = new Set((cfg.optOut || []).map(s => String(s).trim().toUpperCase()));
    const tieRule = cfg.tieRule === "max" ? "max" : "midpoint";
    const progressCb = typeof cfg.progress === "function" ? cfg.progress : null;

    const rawUnits = data.units;
    const unitCount = rawUnits.length;
    const parentCount = data.parents.length;
    const measureCount = data.measures.length;
    const weights = data.weights;
    const lowFlags = data.low || [];
    const base30National = data.base30;
    const base30ByParent = data.base30P || new Array(parentCount).fill(0);

    const unitsByState = new Map();
    const parsedUnits = new Array(unitCount);
    for (let i = 0; i < unitCount; i++) {
      const u = rawUnits[i];
      const item = {
        id: i,
        parentIdx: u[0],
        st: u[1],
        mem: u[2],
        scored: u[3] === 1,
        d27: u[4],
        d30: u[5],
        vals: u[6],
        cohort: u[7] ? 1 : 0,
        curve: u[8] || null,
        status: u[9] || (u[3] === 1 ? "scored" : "low_enrollment")
      };
      parsedUnits[i] = item;
      if (!unitsByState.has(item.st)) unitsByState.set(item.st, []);
      unitsByState.get(item.st).push(item);
    }

    const bigParentSlot = new Int32Array(parentCount).fill(-1);
    const parentOrder = Array.from({ length: parentCount }, (_, i) => i)
      .sort((a, b) => (base30ByParent[b] || 0) - (base30ByParent[a] || 0));
    const trackedParentCount = Math.min(40, parentCount);
    for (let k = 0; k < trackedParentCount; k++) bigParentSlot[parentOrder[k]] = k;

    const nationalDraws = new Float64Array(draws);
    const parentSum = new Float64Array(parentCount);
    const parentDraws = Array.from({ length: trackedParentCount }, () => new Float64Array(draws));

    const unitAcc = Array.from({ length: unitCount }, () => ({
      pts: [],
      reb: [],
      usd: [],
      diaSum: 0,
      ovSum: 0,
      minRank: Infinity,
      maxRank: 0,
      pairCounts: new Map()
    }));
    const stateAcc = new Map();
    const rng = createPrng(seed);

    for (let d = 0; d < draws; d++) {
      const selectedStates = forcedStates || sampleTwelveStates(groups, rng);
      let nationalTotal = base30National;
      const parentDelta = new Map();

      const cohortScored = [[], []];
      const cohortAll = [[], []];
      for (let s = 0; s < selectedStates.length; s++) {
        const st = selectedStates[s];
        const stUnits = unitsByState.get(st);
        if (!stUnits) continue;
        const dsnpOptedOut = optOutSet.has(st);
        for (let j = 0; j < stUnits.length; j++) {
          const item = stUnits[j];
          if (item.cohort === 1 && dsnpOptedOut) continue;
          cohortAll[item.cohort].push(item);
          if (item.scored) cohortScored[item.cohort].push(item);
        }
      }

      const stateDelta = new Map();

      for (let coh = 0; coh < 2; coh++) {
        const active = cohortAll[coh];
        if (!active.length) continue;
        const scoredList = cohortScored[coh];
        const scoredResult = scoreCohort(scoredList, measureCount, weights, lowFlags);

        const scoredByState = new Map();
        for (let j = 0; j < scoredList.length; j++) {
          const it = scoredList[j];
          if (!scoredByState.has(it.st)) scoredByState.set(it.st, []);
          scoredByState.get(it.st).push(it.id);
        }

        const payByUnit = new Map();
        const rankByUnit = new Map();
        for (const [, uids] of scoredByState) {
          const alloc = allocateStatePayments(uids, scoredResult.diaTenths, scoredResult.avgTenths, tieRule);
          for (const [uid, pr] of alloc) payByUnit.set(uid, pr);

          const ordered = uids.slice().sort((a, b) => scoredResult.diaTenths.get(b) - scoredResult.diaTenths.get(a));
          let currentRank = 1;
          for (let r = 0; r < ordered.length; r++) {
            if (r > 0 && scoredResult.diaTenths.get(ordered[r]) < scoredResult.diaTenths.get(ordered[r - 1])) {
              currentRank = r + 1;
            }
            rankByUnit.set(ordered[r], currentRank);
          }
        }

        for (let j = 0; j < active.length; j++) {
          const item = active[j];
          const pr = item.scored ? payByUnit.get(item.id) : { pts: LOW_ENROLL_PTS, reb: LOW_ENROLL_REB };
          const pts = pr.pts;
          const reb = pr.reb;
          const advUsd = item.curve
            ? Math.round(evalCurve(item.curve, pts))
            : Math.round((item.mem * 12 * (data.bench || 1350) * pts) / 100);
          const diff = advUsd - item.d30;

          nationalTotal += diff;
          stateDelta.set(item.st, (stateDelta.get(item.st) || 0) + diff);
          parentDelta.set(item.parentIdx, (parentDelta.get(item.parentIdx) || 0) + diff);

          const acc = unitAcc[item.id];
          acc.pts.push(pts);
          acc.reb.push(reb);
          acc.usd.push(advUsd);
          if (item.scored) {
            acc.diaSum += scoredResult.diaTenths.get(item.id) / 10;
            acc.ovSum += scoredResult.overallScores.get(item.id);
            const rk = rankByUnit.get(item.id);
            if (rk < acc.minRank) acc.minRank = rk;
            if (rk > acc.maxRank) acc.maxRank = rk;
          }
          const pairKey = pts.toFixed(2) + "|" + reb.toFixed(1);
          acc.pairCounts.set(pairKey, (acc.pairCounts.get(pairKey) || 0) + 1);
        }
      }

      nationalDraws[d] = nationalTotal;

      for (let s = 0; s < selectedStates.length; s++) {
        const st = selectedStates[s];
        let stModelBase = (data.rest30 && data.rest30[st]) || 0;
        const stUnits = unitsByState.get(st);
        if (stUnits) {
          for (let j = 0; j < stUnits.length; j++) stModelBase += stUnits[j].d30;
        }
        const stTotal = stModelBase + (stateDelta.get(st) || 0);
        if (!stateAcc.has(st)) stateAcc.set(st, { count: 0, sum: 0, draws: [] });
        const sa = stateAcc.get(st);
        sa.count += 1;
        sa.sum += stTotal;
        sa.draws.push(stTotal);
      }

      for (let p = 0; p < parentCount; p++) {
        const val = (base30ByParent[p] || 0) + (parentDelta.get(p) || 0);
        parentSum[p] += val;
        const slot = bigParentSlot[p];
        if (slot >= 0) parentDraws[slot][d] = val;
      }

      if (progressCb && (d + 1) % 250 === 0) progressCb(d + 1, draws);
    }

    const natArr = Array.from(nationalDraws);
    const natMin = natArr.reduce((a, b) => (b < a ? b : a), Infinity);
    const natMax = natArr.reduce((a, b) => (b > a ? b : a), -Infinity);
    const natMean = natArr.reduce((a, b) => a + b, 0) / draws;

    const binWidth = 2e8;
    const histLo = Math.floor(natMin / binWidth) * binWidth;
    const histHi = Math.ceil(natMax / binWidth) * binWidth;
    const binCount = Math.max(1, Math.round((histHi - histLo) / binWidth));
    const bins = new Array(binCount).fill(0);
    for (let i = 0; i < natArr.length; i++) {
      const idx = Math.min(binCount - 1, Math.floor((natArr[i] - histLo) / binWidth));
      bins[idx] += 1;
    }

    const res = {
      N: draws,
      seed,
      optOut: [...optOutSet].sort(),
      fixedStates: forcedStates,
      tieRule,
      combinations: combinationCount(groups),
      nat: {
        mean: roundDec(natMean, 0),
        p5: roundDec(quantile(natArr, 0.05), 0),
        p25: roundDec(quantile(natArr, 0.25), 0),
        p50: roundDec(quantile(natArr, 0.50), 0),
        p75: roundDec(quantile(natArr, 0.75), 0),
        p95: roundDec(quantile(natArr, 0.95), 0),
        min: roundDec(natMin, 0),
        max: roundDec(natMax, 0),
        hist: bins.map((c, idx) => [histLo + idx * binWidth, histLo + (idx + 1) * binWidth, c])
      },
      units: {},
      states: {},
      parents: {}
    };

    for (let i = 0; i < unitCount; i++) {
      const acc = unitAcc[i];
      const n = acc.pts.length;
      if (!n) continue;
      const scored = parsedUnits[i].scored;
      res.units[i] = [
        n,
        roundDec(acc.pts.reduce((a, b) => a + b, 0) / n, 2),
        roundDec(quantile(acc.pts, 0.05), 2),
        roundDec(quantile(acc.pts, 0.95), 2),
        roundDec(acc.reb.reduce((a, b) => a + b, 0) / n, 1),
        roundDec(acc.usd.reduce((a, b) => a + b, 0) / n, 0),
        roundDec(quantile(acc.usd, 0.05), 0),
        roundDec(quantile(acc.usd, 0.95), 0),
        acc.maxRank ? acc.minRank : null,
        acc.maxRank || null,
        scored ? roundDec(acc.diaSum / n, 2) : null,
        [...acc.pairCounts].map(([key, cnt]) => {
          const parts = key.split("|");
          return [Number(parts[0]), Number(parts[1]), cnt];
        }),
        scored ? roundDec(acc.ovSum / n, 2) : null
      ];
    }

    for (const [st, sa] of stateAcc) {
      res.states[st] = [
        sa.count,
        roundDec(sa.sum / sa.count, 0),
        roundDec(quantile(sa.draws, 0.05), 0),
        roundDec(quantile(sa.draws, 0.95), 0)
      ];
    }

    for (let p = 0; p < parentCount; p++) {
      const slot = bigParentSlot[p];
      if (slot >= 0) {
        const arr = Array.from(parentDraws[slot]);
        res.parents[p] = [
          roundDec(parentSum[p] / draws, 0),
          roundDec(quantile(arr, 0.05), 0),
          roundDec(quantile(arr, 0.95), 0)
        ];
      } else {
        res.parents[p] = [roundDec(parentSum[p] / draws, 0), null, null];
      }
    }

    return res;
  }

  SIMULATE.helpers = {
    createPrng,
    quantile,
    evalCurve,
    normalizeGroups,
    combinationCount,
    validateForcedStates,
    sampleTwelveStates,
    scoreCohort,
    allocateStatePayments
  };
  SIMULATE.workerSource = function workerSource() {
    return buildAdvanceEngine.toString() + ";buildAdvanceEngine(self);";
  };

  if (root) root.SIMULATE = SIMULATE;
  return SIMULATE;
}

const _SIM = buildAdvanceEngine(typeof window !== "undefined" ? window : globalThis);
if (typeof module !== "undefined" && module.exports) module.exports = _SIM;

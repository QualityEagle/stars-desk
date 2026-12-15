(function () {
  const S = window.SITE;
  const GEO = window.GEO;
  const main = document.getElementById("main");
  if (!S || !GEO || typeof SIMULATE !== "function") {
    main.innerHTML = "<p>The data files did not load. Open <code>index.html</code> from this folder so <code>data/site.js</code>, <code>data/geo.js</code>, and <code>assets/sim.js</code> load with it. A server is not required.</p>";
    return;
  }

  const contracts = S.contracts;
  const byId = Object.fromEntries(contracts.map(c => [c.id, c]));
  const measures = S.measures;
  const byKey = Object.fromEntries(measures.map(m => [m.key, m]));
  const local = contracts.filter(c => c.scope === "local");
  const PRE = {};
  Object.values(S.states).forEach(s => { PRE[s.pre] = s.st; });
  const byFips = {};
  contracts.forEach(c => (c.fips || []).forEach(f => { (byFips[f] = byFips[f] || []).push(c.id); }));
  const unitBy = {};
  S.units.forEach(u => { unitBy[u.parent + "|" + u.st] = u; });
  const BENCH = S.meta.benchmark;
  const BM = BENCH * 12 / 100;
  const EDGES = [3, 3.5, 3.75, 4, 4.25, 4.5];
  const STAR_LABS = ["3.00 or less", "3.01–3.50", "3.51–3.75", "3.76–4.00", "4.01–4.25", "4.26–4.50", "Above 4.50"];
  const LENS = {
    clin: m => ["HEDIS", "HOS", "PHARM"].includes(m.domain) || m.key === "FLU" || m.key === "SNP_CM",
    exp: m => (m.domain === "CAHPS" && m.key !== "FLU") || ["CTM_C", "CTM_D", "MCLP_C", "MCLP_D"].includes(m.key)
  };

  const state = {
    view: "atlas",
    scope: "local",
    measure: "OV",
    weight: "members",
    lens: "clin",
    focus: "",
    county: "",
    contract: "",
    openMeasure: "",
    set: "27",
    domain: "HEDIS",
    oppTarget: "4",
    oppAll: false,
    ruleMetric: "p30",
    ruleState: "NY",
    ruleSort: { k: "mem", d: -1 },
    simRun: null,
    simLabel: "Published draw: 10,000 simulations, seed 2026",
    simBusy: false,
    pick: [],
    compareKind: "contracts",
    compareIds: [],
    compareParents: [],
    dirQ: "",
    dirScope: "all",
    dirStar: "",
    dirState: "",
    advState: {}
  };

  const tip = document.createElement("div");
  tip.className = "ttip";
  tip.hidden = true;
  document.body.appendChild(tip);

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }
  function num(n) { return n == null || !isFinite(n) ? "—" : Math.round(n).toLocaleString(); }
  function stars(n, d) {
    if (n == null || !isFinite(+n)) return "—";
    return (+n).toFixed(d == null ? 1 : d) + "★";
  }
  function money(v) {
    if (v == null || !isFinite(+v)) return "—";
    const sign = v < 0 ? "−" : "";
    const a = Math.abs(v);
    if (a >= 1e9) return sign + "$" + (a / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return sign + "$" + (a / 1e6).toFixed(1) + "M";
    return sign + "$" + Math.round(a).toLocaleString();
  }
  function moneyFull(v) {
    if (v == null || !isFinite(+v)) return "—";
    const sign = v < 0 ? "−" : "";
    const a = Math.abs(v);
    if (a >= 1e9) return sign + "$" + (a / 1e9).toFixed(2) + " billion";
    if (a >= 1e6) return sign + "$" + (a / 1e6).toFixed(1) + " million";
    return sign + "$" + Math.round(a).toLocaleString();
  }
  function pct(v) { return v == null || !isFinite(v) ? "—" : Math.round(v * 100) + "%"; }
  function pct1(v) { return v == null || !isFinite(v) ? "—" : (v * 100).toFixed(1) + "%"; }
  function chg(a, b) { return a == null || !b ? null : a / b - 1; }
  function fmtChg(x) {
    if (x == null || !isFinite(x)) return "—";
    const p = Math.round(x * 100);
    return (p > 0 ? "+" : "") + p + "%";
  }
  function clsChg(x) { return x == null ? "" : x < 0 ? "neg" : x > 0 ? "pos" : ""; }
  function pool() { return state.scope === "all" ? contracts : local; }
  function starOf(c, m, year) {
    const rec = (year === 26 ? c.m26 : c.m27)[m.key];
    return rec && rec[1] != null ? rec[1] : null;
  }
  function valueOf(c, m, year) {
    const rec = (year === 26 ? c.m26 : c.m27)[m.key];
    if (!rec) return null;
    return m.fmt === "star" ? rec[1] : rec[0];
  }
  function domainStars(c, domain, year) {
    const vals = measures.filter(m => m.domain === domain).map(m => starOf(c, m, year)).filter(v => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }
  function weightOf(m, set) {
    if (set === "29") return m.w29;
    if (set === "30") return m.w30;
    return m.w27;
  }
  function qPoints(s) { return s == null ? null : s >= 4 ? 5 : 0; }
  function rebateOf(s) { return s == null ? null : s >= 4.5 ? 70 : s >= 3.5 ? 65 : 50; }
  function dollars(members, points) { return members * BM * points; }
  function countyName(fips) {
    const o = S.counties[fips];
    return o ? o[0] + ", " + o[1] : "County " + fips;
  }
  function stateName(ab) { return S.states[ab] ? S.states[ab].name : ab; }
  function pickLabel(st) {
    if (!st.eligible) return "Not eligible";
    return "Group " + st.group + " · " + (100 * st.pick[0] / st.pick[1]).toFixed(1) + "%";
  }
  function unitSim(u) {
    if (!u) return null;
    if (state.simRun) return state.simRun.units[u.i] || state.simRun.units[String(u.i)] || null;
    return u.sim || null;
  }
  function advOf(ab) {
    if (state.simRun && state.simRun.states[ab]) {
      const s = state.simRun.states[ab];
      return { n: s[0], mean: s[1], p5: s[2], p95: s[3] };
    }
    const s = S.states[ab];
    return s && s.adv != null ? { n: s.advDraws, mean: s.adv, p5: s.advP5, p95: s.advP95 } : null;
  }
  function natNow() {
    if (state.simRun) return state.simRun.nat;
    return S.meta.national;
  }

  const csvStore = {};
  let csvN = 0;
  function csvBtn(filename, rows) {
    const id = "csv" + (++csvN);
    csvStore[id] = { filename, rows };
    return '<button type="button" class="ghost csv" data-csv="' + id + '">Download CSV</button>';
  }
  function bindCsv(root) {
    root.querySelectorAll("[data-csv]").forEach(b => b.addEventListener("click", () => {
      const item = csvStore[b.dataset.csv];
      const text = item.rows.map(r => r.map(v => {
        const s = v == null ? "" : String(v);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(",")).join("\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
      a.download = item.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    }));
  }
  function downloadName(stem) { return "stars-desk-" + stem + ".csv"; }

  function metric(key) {
    if (key === "OV") return { key, label: "Overall star rating", get: c => c.ov27, low: 0, dp: 3, unit: "★" };
    if (key.indexOf("D:") === 0) {
      const k = key.slice(2);
      return { key, label: S.domains[k] + " domain stars", get: c => domainStars(c, k, 27), low: 0, dp: 2, unit: "★" };
    }
    const m = byKey[key];
    if (!m) return metric("OV");
    return {
      key, label: m.name, m, low: m.low, dp: m.fmt === "rate" ? 2 : 1,
      unit: m.fmt === "star" ? "★" : m.fmt === "pct" ? "%" : "",
      get: c => valueOf(c, m, 27)
    };
  }
  function fmtM(M, v) {
    if (v == null || !isFinite(+v)) return "—";
    const n = (+v).toFixed(M.dp);
    return M.unit === "★" ? n + "★" : M.unit === "%" ? n + "%" : n;
  }
  function starIdx(v) { let k = 0; while (k < 6 && v > EDGES[k]) k++; return k; }
  function cutIdx(m, v) {
    const G = x => m.low ? -x : x;
    const c = [2, 3, 4, 5].map(s => +m.cuts[String(s)]);
    let k = 0;
    while (k < 4 && G(v) >= G(c[k])) k++;
    return k;
  }
  function binOf(M, v) {
    if (v == null || !isFinite(+v)) return { cls: "kn", label: "No rated contracts" };
    if (M.unit === "★") {
      const i = starIdx(v);
      return { cls: "q" + i, label: STAR_LABS[i] };
    }
    const map = [0, 1, 2, 4, 6];
    const names = ["Below 2★", "2★", "3★", "4★", "5★"];
    const i = cutIdx(M.m, v);
    return { cls: "q" + map[i], label: names[i] };
  }
  function legendHtml(M) {
    if (M.unit === "★") {
      return '<div class="legend">' + STAR_LABS.map((lab, i) => '<span><i style="background:var(--b' + i + ')"></i>' + lab + "</span>").join("") + '<span class="muted">Warm colors are below 3.75, which rounds below 4 stars. The same bins are used on both maps.</span></div>';
    }
    const names = ["Below 2★", "2★", "3★", "4★", "5★"];
    const map = [0, 1, 2, 4, 6];
    return '<div class="legend">' + names.map((n, i) => '<span><i style="background:var(--b' + map[i] + ')"></i>' + n + "</span>").join("") + "<span class=\"muted\">Bins are this measure’s 2027 CMS cut points. Better is always the cooler color.</span></div>";
  }

  function agg(M, level) {
    const A = {};
    const weighted = state.weight === "members";
    pool().forEach(c => {
      const v = M.get(c);
      if (v == null) return;
      const h = level === "state" ? c.st : c.ec;
      Object.entries(h || {}).forEach(([k, n]) => {
        if (!n) return;
        if (level === "county" && !GEO.counties[k]) return;
        const a = A[k] = A[k] || { s: 0, n: 0, ws: 0, wt: 0 };
        a.s += v; a.n += 1; a.ws += v * n; a.wt += n;
      });
    });
    Object.values(A).forEach(a => {
      a.u = a.n ? a.s / a.n : null;
      a.w = a.wt ? a.ws / a.wt : null;
      a.v = weighted ? a.w : a.u;
    });
    return A;
  }
  function wavg(get, focus) {
    let ws = 0, wt = 0, s = 0, n = 0;
    pool().forEach(c => {
      const v = get(c);
      if (v == null) return;
      const w = focus ? (c.st[focus] || 0) : (c.mem || 0);
      if (focus && w <= 0) return;
      ws += v * w; wt += w; s += v; n += 1;
    });
    const weighted = state.weight === "members";
    return { v: weighted ? (wt ? ws / wt : null) : (n ? s / n : null), n, m: wt, u: n ? s / n : null, w: wt ? ws / wt : null };
  }
  function geoMem(c) {
    return state.focus ? (c.st[state.focus] || 0) : (c.mem || 0);
  }

  function vbox(ids) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    ids.forEach(id => {
      const q = GEO.counties[id];
      if (!q) return;
      const b = q[1];
      x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
    });
    if (x0 > x1) return "0 0 975 610";
    const w = x1 - x0, h = y1 - y0, p = Math.max(w, h) * 0.07;
    return (x0 - p).toFixed(0) + " " + (y0 - p).toFixed(0) + " " + (w + 2 * p).toFixed(0) + " " + (h + 2 * p).toFixed(0);
  }

  function measureOptions(selected) {
    let o = '<option value="OV">Overall star rating</option><optgroup label="Domain stars">';
    Object.entries(S.domains).forEach(([k, name]) => { o += '<option value="D:' + k + '">' + esc(name) + " domain</option>"; });
    o += "</optgroup>";
    Object.entries(S.domains).forEach(([k, name]) => {
      const ms = measures.filter(m => m.domain === k && m.fmt !== "star");
      if (!ms.length) return;
      o += '<optgroup label="' + esc(name) + '">';
      ms.forEach(m => { o += '<option value="' + m.key + '">' + esc(m.name) + (m.low ? " (lower is better)" : "") + "</option>"; });
      o += "</optgroup>";
    });
    return o;
  }
  function stateOptions(selected, blank) {
    const list = Object.values(S.states).filter(s => GEO.states[s.pre]).sort((a, b) => a.name.localeCompare(b.name));
    return (blank ? '<option value="">' + blank + "</option>" : "") + list.map(s => '<option value="' + s.st + '">' + esc(s.name) + "</option>").join("");
  }

  function wquantile(pairs, p) {
    const s = pairs.slice().sort((a, b) => a[0] - b[0]);
    const tot = s.reduce((t, x) => t + x[1], 0);
    let acc = 0;
    for (const [v, w] of s) { acc += w; if (acc >= p * tot) return v; }
    return s.length ? s[s.length - 1][0] : null;
  }
  function starPos(m) {
    const G = x => m.low ? -x : x;
    const c = [2, 3, 4, 5].map(s => G(+m.cuts[String(s)]));
    return v => {
      const x = G(v);
      if (x >= c[3]) return 5;
      if (x < c[0]) { const w = c[1] - c[0] || 1; return Math.max(1, 2 - (c[0] - x) / w); }
      for (let i = 0; i < 3; i++) if (x < c[i + 1]) return 2 + i + (x - c[i]) / ((c[i + 1] - c[i]) || 1);
      return 5;
    };
  }
  function measureStats() {
    const out = [];
    measures.filter(m => m.fmt !== "star" && LENS[state.lens](m) && m.cuts && m.cuts["2"] != null).forEach(m => {
      const pr = [];
      const d = [0, 0, 0, 0, 0, 0];
      let wt = 0, n = 0, sx = 0, sxx = 0, vs = 0, vw = 0;
      pool().forEach(c => {
        const s = starOf(c, m, 27);
        if (s == null) return;
        const w = geoMem(c);
        if (w <= 0) return;
        d[s] += w; wt += w; n += 1; sx += s * w; sxx += s * s * w;
        const v = valueOf(c, m, 27);
        if (v != null) { vs += v * w; vw += w; pr.push([v, w]); }
      });
      if (n < 3 || !wt || pr.length < 3) return;
      const mean = sx / wt;
      const med = wquantile(pr, 0.5), p10 = wquantile(pr, 0.1), p90 = wquantile(pr, 0.9);
      const sp = starPos(m);
      const lvl = 5 - sp(med);
      const spr = Math.abs(sp(p90) - sp(p10));
      out.push({ m, d: d.map(x => x / wt), sd: Math.sqrt(Math.max(0, sxx / wt - mean * mean)), mean, n, avg: vw ? vs / vw : null, w: m.w27 || 1, med, p10, p90, lvl, spr, opp: lvl + spr });
    });
    return out;
  }

  function renderAtlas() {
    const M = metric(state.measure);
    const AS = agg(M, "state");
    const AC = agg(M, "county");
    const US = wavg(M.get, null);
    const here = state.focus ? wavg(M.get, state.focus) : US;
    const place = state.focus ? stateName(state.focus) : "United States";
    const pre = state.focus && S.states[state.focus] ? S.states[state.focus].pre : "";
    let statesSvg = '<svg class="map" viewBox="0 0 975 610" role="img" aria-label="' + esc(M.label) + ' by state"><g>';
    Object.entries(GEO.states).forEach(([p, pair]) => {
      const ab = PRE[p] || "";
      const a = ab && AS[ab];
      statesSvg += '<path d="' + pair[1] + '" data-a="' + ab + '" class="a ' + binOf(M, a ? a.v : null).cls + '"/>';
    });
    statesSvg += "</g>";
    if (pre && GEO.states[pre]) statesSvg += '<path class="outline" d="' + GEO.states[pre][1] + '"/>';
    statesSvg += '<path class="nation" d="' + GEO.nation + '"/></svg>';

    const fc = pre ? Object.keys(GEO.counties).filter(f => f.slice(0, 2) === pre) : Object.keys(GEO.counties);
    let countySvg = '<svg class="map" viewBox="' + (pre ? vbox(fc) : "0 0 975 610") + '" role="img" aria-label="' + esc(M.label) + ' by county"><g>';
    fc.forEach(f => {
      const a = AC[f];
      countySvg += '<path d="' + GEO.counties[f][0] + '" data-a="' + f + '" class="a ' + binOf(M, a ? a.v : null).cls + '"/>';
    });
    countySvg += "</g>";
    if (state.county && GEO.counties[state.county] && fc.indexOf(state.county) >= 0) {
      countySvg += '<path class="outline" d="' + GEO.counties[state.county][0] + '"/>';
    }
    if (pre && GEO.states[pre]) countySvg += '<path class="nation" d="' + GEO.states[pre][1] + '"/>';
    else countySvg += '<path class="mesh" d="' + GEO.stmesh + '"/><path class="nation" d="' + GEO.nation + '"/>';
    countySvg += "</svg>";

    const doms = Object.entries(S.domains).map(([k, name]) => ({ k, name, ...wavg(c => domainStars(c, k, 27), state.focus || null) }));
    const lowest = doms.filter(d => d.v != null).reduce((a, b) => (!a || b.v < a.v ? b : a), null);
    let m4 = 0, mt = 0, gc = 0, gm = 0;
    pool().forEach(c => {
      const w = geoMem(c);
      if (w > 0) { gc += 1; gm += w; }
      if (c.ov27 == null || w <= 0) return;
      mt += w;
      if (c.ov27 >= 4) m4 += w;
    });
    const ny = nyLocal();
    const counts = S.meta.counts;
    const banner = state.scope === "local"
      ? "Showing <b>" + counts.localRated + " local MA contracts</b> with a 2027 overall rating. <b>" + (counts.overallRated - counts.localRated) + "</b> other contracts also have one (regional PPO, PFFS, and cost). They are searchable and listed, and the scope switch puts them on this map."
      : "Showing <b>all " + counts.overallRated + " contracts</b> with a 2027 overall rating, including regional PPOs, PFFS, and 1876 cost plans. Bonus dollars on the rule page stay on local MA so they can be compared with the local baseline.";

    const sm = measureStats();
    const vari = sm.slice().sort((a, b) => b.sd - a.sd).slice(0, 5);
    const opp = sm.slice().sort((a, b) => b.opp - a.opp).slice(0, 5);
    const lowo = sm.slice().sort((a, b) => a.opp - b.opp).slice(0, 5);
    const fx = (m, v) => v == null ? "—" : m.fmt === "rate" ? v.toFixed(2) : Math.round(v) + (m.fmt === "pct" ? "%" : "");

    function spotRow(x, stat) {
      return '<button type="button" class="mi" data-k="' + x.m.key + '"><span>' + esc(x.m.name) + ' <span class="muted">×' + x.w + "</span></span><span>" + stat + '</span><span class="dbar">' +
        [1, 2, 3, 4, 5].map(s => x.d[s] > 0 ? '<i style="width:' + (100 * x.d[s]).toFixed(1) + "%;background:var(--b" + [0, 0, 1, 2, 4, 6][s] + ')" title="' + s + "★ " + Math.round(100 * x.d[s]) + '% of members"></i>' : "").join("") +
        "</span></button>";
    }
    function oppRow(x) {
      const pts = [x.p10, x.p90, +x.m.cuts["5"], +x.m.cuts["2"]];
      let lo = Math.min.apply(null, pts), hi = Math.max.apply(null, pts);
      const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
      const X = v => {
        const p = (v - lo) / (hi - lo) * 100;
        return (x.m.low ? 100 - p : p).toFixed(1) + "%";
      };
      const a = Math.min(parseFloat(X(x.p10)), parseFloat(X(x.p90)));
      const b = Math.max(parseFloat(X(x.p10)), parseFloat(X(x.p90)));
      return '<button type="button" class="mi" data-k="' + x.m.key + '"><span>' + esc(x.m.name) + ' <span class="muted">×' + x.w + '</span></span><span><b>' + (5 - x.lvl).toFixed(1) + "★</b> median</span>" +
        '<span class="rbar"><span class="rr" style="left:' + a + "%;width:" + (b - a).toFixed(1) + '%"></span><span class="rm" style="left:' + X(x.med) + '"></span><span class="r5" style="left:' + X(+x.m.cuts["5"]) + '"></span></span>' +
        '<span class="muted">Median ' + fx(x.m, x.med) + " · middle 80% " + fx(x.m, Math.min(x.p10, x.p90)) + "–" + fx(x.m, Math.max(x.p10, x.p90)) + "</span></button>";
    }

    const ord = (a, b) => M.low ? a.v - b.v : b.v - a.v;
    const rk = Object.entries(AS).filter(([st, a]) => a.v != null && a.n >= 3 && S.states[st])
      .map(([st, a]) => ({ id: st, name: stateName(st), v: a.v })).sort(ord);
    const minN = pre ? 2 : 3;
    const ck = fc.filter(f => AC[f] && AC[f].v != null && AC[f].n >= minN)
      .map(f => ({ id: f, name: countyName(f), v: AC[f].v })).sort(ord);

    function rankTable(rows, kind) {
      if (!rows.length) return "<p class=\"muted\">Not enough contracts.</p>";
      const center = US.v;
      const maxDev = Math.max.apply(null, rows.map(r => Math.abs(r.v - center)).concat([1e-9]));
      let placed = false;
      const body = [];
      const csv = [["Rank", kind === "st" ? "State" : "County", "Value", "U.S. average"]];
      rows.forEach((r, i) => {
        if (!placed && (M.low ? r.v > center : r.v < center)) {
          placed = true;
          body.push('<tr class="avg"><td></td><td>U.S. average</td><td class="r">' + fmtM(M, center) + "</td><td></td></tr>");
        }
        const dv = r.v - center;
        const w = (50 * Math.abs(dv) / maxDev).toFixed(1);
        body.push('<tr class="click" data-' + kind + '="' + r.id + '"><td>' + (i + 1) + "</td><td>" + esc(r.name) + '</td><td class="r">' + fmtM(M, r.v) + '</td><td><span style="display:inline-block;height:8px;width:' + w + "%;" + (dv >= 0 ? "" : "") + "background:var(--" + (binOf(M, r.v).cls === "kn" ? "hn" : "b" + binOf(M, r.v).cls.slice(1)) + ')"></span></td></tr>');
        csv.push([i + 1, r.name, r.v, center]);
      });
      return { html: '<div class="tw"><table><thead><tr><th>#</th><th>' + (kind === "st" ? "State" : "County") + '</th><th class="r">Value</th><th>vs U.S.</th></tr></thead><tbody>' + body.join("") + "</tbody></table></div>", csv };
    }
    const stRank = rankTable(rk, "st");
    const coRank = rankTable(ck, "co");

    const domainTiles = doms.map(d => '<button type="button" class="domain-tile' + (state.measure === "D:" + d.k ? " on" : "") + '" data-k="D:' + d.k + '"><span class="muted">' + esc(d.name) + "</span><b>" + (d.v == null ? "—" : d.v.toFixed(2) + "★") + "</b><span class=\"muted\">" + (d === lowest ? "Lowest · " : "") + d.n + " contracts</span></button>").join("");

    main.innerHTML =
      "<h1>Where Star Ratings are strong, and where they lag</h1>" +
      '<p class="lede">Each state and county is colored by the 2027 ratings of the contracts its members are enrolled in. A color is not a local clinical score. It is the contract-level result, weighted by who lives there.</p>' +
      '<div class="banner"><div>' + banner + "</div>" +
      '<div>Local MA in New York: <b>' + ny.wavg.toFixed(3) + "★</b> member-weighted, <b>" + moneyFull(ny.d27) + "</b> illustrative bonus today. <a href=\"#/atlas?state=NY\">Open New York</a> · <a href=\"#/rule?state=NY\">Bonus detail</a></div></div>" +
      '<div class="card controls">' +
      '<label>Measure<select id="am">' + measureOptions() + "</select></label>" +
      '<div class="cl"><span>Averaging</span><div class="toggle"><button type="button" data-w="members" class="' + (state.weight === "members" ? "on" : "") + '">Member-weighted</button><button type="button" data-w="equal" class="' + (state.weight === "equal" ? "on" : "") + '">Each plan once</button></div></div>' +
      '<div class="cl"><span>Contracts on the map</span><div class="toggle"><button type="button" data-scope="local" class="' + (state.scope === "local" ? "on" : "") + '">Local MA</button><button type="button" data-scope="all" class="' + (state.scope === "all" ? "on" : "") + '">All rated</button></div></div>' +
      '<label>Geography<select id="af">' + stateOptions(state.focus, "Whole country") + "</select></label>" +
      "</div>" +
      '<div class="card" style="margin-top:14px"><div class="grid-2"><div><h3>' + esc(place) + " · " + esc(M.label) + '</h3><div class="big">' + fmtM(M, here.v) + "</div>" +
      '<div class="muted">' + (state.focus && US.v != null ? "United States " + fmtM(M, US.v) + " · " : "") + here.n + " contracts rated on this measure" + (here.m ? " · " + num(here.m) + " members in the weighted average" : "") + "</div></div>" +
      '<div><h3>' + esc(place) + " at a glance</h3><div class=\"stats\"><span>" + (state.focus ? "<b>" + gc + "</b> contracts with members here" : "<b>" + gc + "</b> of " + pool().length + " rated contracts have members in a published county cell") + "</span><span><b>" + num(gm) + "</b> members in published county cells</span>" +
      (mt ? "<span><b>" + pct(m4 / mt) + "</b> of members in 4-star or higher plans</span>" : "") + "</div>" +
      '<p class="muted" style="margin:8px 0 4px">Average stars by measure type. These five groups are an analyst grouping, not the official CMS domains. Select one to map it.</p><div class="doms">' + domainTiles + "</div></div></div></div>" +
      '<div class="grid-2" style="margin-top:14px">' +
      '<div class="card"><div class="mh"><span>States</span><span class="muted">Select a state to zoom counties</span></div>' + statesSvg + legendHtml(M) + "</div>" +
      '<div class="card"><div class="mh"><span>' + (state.focus ? "Counties in " + esc(stateName(state.focus)) : "Counties") + '</span><span class="muted">' + (state.focus ? '<button type="button" class="ghost" id="aall">Whole country</button>' : "Select a county to list its plans") + "</span></div>" + countySvg + legendHtml(M) + "</div></div>" +
      (state.county ? countyDrill(state.county, M, AC) : "") +
      '<div class="mh" style="margin-top:22px"><h2 style="margin:0">Measure spotlight' + (state.focus ? ": " + esc(stateName(state.focus)) : "") + '</h2><div class="toggle noprint"><button type="button" data-lens="clin" class="' + (state.lens === "clin" ? "on" : "") + '">Clinical quality</button><button type="button" data-lens="exp" class="' + (state.lens === "exp" ? "on" : "") + '">Member experience</button></div></div>' +
      '<p class="lede">' + (state.lens === "clin" ? "HEDIS, HOS, and pharmacy measures, plus flu vaccine and SNP care management." : "CAHPS survey measures, complaints, and members choosing to leave.") + " Member-weighted. Opportunity adds how far the member-weighted median sits below 5 stars to how wide the middle 80% of members is, both measured on that measure’s own cut points.</p>" +
      '<div class="grid-3"><div class="card"><h3>Widest variation</h3><p class="muted">Largest standard deviation of measure stars</p>' + vari.map(x => spotRow(x, "<b>" + x.sd.toFixed(2) + "★</b> SD")).join("") + "</div>" +
      '<div class="card"><h3>Largest opportunity</h3><p class="muted">Median well short of 5 stars, a wide range, or both</p>' + opp.map(oppRow).join("") + "</div>" +
      '<div class="card"><h3>Smallest opportunity</h3><p class="muted">Median already near 5 stars and plans clustered together</p>' + lowo.map(oppRow).join("") + "</div></div>" +
      '<div class="grid-2" style="margin-top:14px"><div class="card"><div class="mh"><h3 style="margin:0">States ranked</h3>' + csvBtn(downloadName("state-ranks"), [["Rank", "State", "Value"]].concat(rk.map((r, i) => [i + 1, r.name, r.v]))) + '</div><p class="muted">States with at least 3 rated contracts</p>' + stRank.html + "</div>" +
      '<div class="card"><div class="mh"><h3 style="margin:0">Counties ranked</h3>' + csvBtn(downloadName("county-ranks"), [["Rank", "County", "Value"]].concat(ck.map((r, i) => [i + 1, r.name, r.v]))) + '</div><p class="muted">' + ck.length.toLocaleString() + " counties with at least " + minN + ' rated contracts</p><input id="cq" type="search" placeholder="Find a county" aria-label="Find a county" style="margin-bottom:8px;width:100%;border:1px solid var(--line);border-radius:8px;padding:6px 8px">' + coRank.html + "</div></div>";

    const am = document.getElementById("am");
    am.value = state.measure;
    am.addEventListener("change", () => { state.measure = am.value; render(false); });
    const af = document.getElementById("af");
    af.value = state.focus;
    af.addEventListener("change", () => { state.focus = af.value; state.county = ""; render(false); });
    main.querySelectorAll("[data-w]").forEach(b => b.addEventListener("click", () => { state.weight = b.dataset.w; render(false); }));
    main.querySelectorAll("[data-scope]").forEach(b => b.addEventListener("click", () => { state.scope = b.dataset.scope; state.county = ""; render(false); }));
    main.querySelectorAll("[data-lens]").forEach(b => b.addEventListener("click", () => { state.lens = b.dataset.lens; render(false); }));
    main.querySelectorAll("[data-k]").forEach(b => b.addEventListener("click", () => { state.measure = b.dataset.k; render(false); window.scrollTo(0, 0); }));
    const aall = document.getElementById("aall");
    if (aall) aall.addEventListener("click", () => { state.focus = ""; state.county = ""; render(false); });
    main.querySelectorAll("tr[data-st]").forEach(r => r.addEventListener("click", () => { state.focus = r.dataset.st; state.county = ""; render(false); }));
    main.querySelectorAll("tr[data-co]").forEach(r => r.addEventListener("click", () => { state.county = r.dataset.co; const ab = PRE[r.dataset.co.slice(0, 2)]; if (ab) state.focus = ab; render(false); }));
    const cq = document.getElementById("cq");
    if (cq) cq.addEventListener("input", () => {
      const q = cq.value.trim().toLowerCase();
      main.querySelectorAll("tr[data-co]").forEach(r => { r.hidden = !!q && r.textContent.toLowerCase().indexOf(q) < 0; });
    });
    const svgs = main.querySelectorAll("svg.map");
    bindMap(svgs[0], ab => {
      const a = AS[ab];
      return "<b>" + esc(stateName(ab)) + "</b><br>" + (a ? fmtM(M, a.v) + " · " + binOf(M, a.v).label + "<br><span class='muted'>" + a.n + " contracts · " + num(a.wt) + " members</span>" : "No rated contracts in this scope");
    });
    bindMap(svgs[1], f => {
      const a = AC[f];
      return "<b>" + esc(countyName(f)) + "</b><br>" + (a ? fmtM(M, a.v) + " · " + binOf(M, a.v).label + "<br><span class='muted'>" + a.n + " contracts · " + num(a.wt) + " members</span>" : "No rated contracts");
    });
    svgs[0].addEventListener("click", e => {
      const p = e.target.closest("[data-a]");
      if (p && p.dataset.a && S.states[p.dataset.a]) { state.focus = p.dataset.a; state.county = ""; render(false); }
    });
    svgs[1].addEventListener("click", e => {
      const p = e.target.closest("[data-a]");
      if (!p || !p.dataset.a) return;
      state.county = p.dataset.a;
      const ab = PRE[p.dataset.a.slice(0, 2)];
      if (ab) state.focus = ab;
      render(false);
    });
    const x = document.getElementById("cdx");
    if (x) x.addEventListener("click", () => { state.county = ""; render(false); });
    bindCsv(main);
  }

  function nyLocal() {
    let ws = 0, wt = 0;
    local.forEach(c => { const n = c.st.NY || 0; if (n && c.ov27 != null) { ws += c.ov27 * n; wt += n; } });
    return { wavg: wt ? ws / wt : null, d27: S.states.NY.d27, mem: S.states.NY.mem };
  }

  function countyDrill(fips, M) {
    const rows = [];
    const allow = new Set(pool().map(c => c.id));
    const ids = new Set();
    (byFips[fips] || []).forEach(id => { if (allow.has(id)) ids.add(id); });
    pool().forEach(c => { if ((c.ec[fips] || 0) > 0) ids.add(c.id); });
    ids.forEach(id => {
      const c = byId[id];
      rows.push({ c, mem: c.ec[fips] || 0 });
    });
    const tot = rows.reduce((t, r) => t + r.mem, 0);
    const rated = rows.filter(r => r.c.ov27 != null && r.mem > 0);
    const rmem = rated.reduce((t, r) => t + r.mem, 0);
    const avg = rmem ? rated.reduce((t, r) => t + r.c.ov27 * r.mem, 0) / rmem : null;
    const m4 = rmem ? rated.filter(r => r.c.ov27 >= 4).reduce((t, r) => t + r.mem, 0) / rmem : null;
    const levels = [5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1, null];
    const groups = levels.map(l => {
      const all = rows.filter(r => l == null ? r.c.ov27 == null : r.c.ov27 === l);
      return { l, all, shown: all.filter(r => r.mem >= 500).sort((a, b) => b.mem - a.mem) };
    }).filter(g => g.shown.length);
    const hidden = rows.filter(r => r.mem < 500).length;
    const csv = [["Contract", "Name", "Parent", "Members in county", "2026 overall", "2027 overall", "Proposed 2030", "Shown in list"]];
    rows.forEach(r => csv.push([r.c.id, r.c.name, r.c.parent, r.mem, r.c.ov26, r.c.ov27, r.c.fit && r.c.fit.y30 ? r.c.fit.y30.rating : "", r.mem >= 500 ? "yes" : "no"]));
    const body = groups.map(g => {
      return "<details open class='grp'><summary><b>" + (g.l == null ? "No overall rating" : stars(g.l)) + "</b> <span class='muted'>" + g.shown.length + " contract" + (g.shown.length === 1 ? "" : "s") + (tot ? " · " + pct(g.all.reduce((t, r) => t + r.mem, 0) / tot) + " of members" : "") + "</span></summary><div class='tw'><table><thead><tr><th>Contract</th><th>Plan</th><th class='r'>Members</th><th class='r'>2026 → 2027</th><th class='r'>2030 projection</th></tr></thead><tbody>" +
        g.shown.map(r => "<tr><td><a href='#/contract/" + r.c.id + "'>" + r.c.id + "</a></td><td>" + esc(r.c.name) + "<div class='muted'>" + esc(r.c.parent) + "</div></td><td class='r'>" + num(r.mem) + "</td><td class='r'>" + stars(r.c.ov26) + " → <b>" + stars(r.c.ov27) + "</b></td><td class='r'>" + (r.c.fit && r.c.fit.y30 ? stars(r.c.fit.y30.rating) : "—") + "</td></tr>").join("") +
        "</tbody></table></div></details>";
    }).join("");
    return '<div class="card" id="cdrill" style="margin-top:14px"><div class="mh"><div><h2 style="margin:0">Plans in ' + esc(countyName(fips)) + "</h2><p class='lede' style='margin:4px 0 0'>" + rows.length + " contracts sell here or have members here · " + num(tot) + " members" + (avg != null ? " · member-weighted <b>" + avg.toFixed(2) + "★</b>" : "") + (m4 != null ? " · <b>" + pct(m4) + "</b> of members in 4-star or higher plans" : "") + "</p></div><div>" + csvBtn(downloadName("county-" + fips), csv) + ' <button type="button" class="ghost" id="cdx">Close</button></div></div>' +
      body + "<p class='muted'>The list shows contracts with 500 or more members in this county" + (hidden ? " (" + hidden + " smaller contracts are in the CSV)" : "") + ". Shares use every published member. Ratings are the contract’s overall Star Rating, not a county-specific score. The 2030 column is this tool’s projection.</p></div>";
  }

  function bindMap(svg, htmlFor) {
    let last = null;
    svg.addEventListener("mousemove", e => {
      const p = e.target.closest("[data-a]");
      if (last && last !== p) last.classList.remove("hov");
      if (!p || !p.dataset.a) { tip.hidden = true; last = null; return; }
      p.classList.add("hov");
      last = p;
      tip.innerHTML = htmlFor(p.dataset.a) || "";
      tip.hidden = !tip.innerHTML;
      tip.style.left = Math.min(e.clientX + 14, window.innerWidth - 300) + "px";
      tip.style.top = (e.clientY + 16) + "px";
    });
    svg.addEventListener("mouseleave", () => { tip.hidden = true; if (last) last.classList.remove("hov"); last = null; });
  }

  function renderDirectory() {
    const q = state.dirQ.trim().toLowerCase();
    let rows = contracts.filter(c => {
      if (state.dirScope === "local" && c.scope !== "local") return false;
      if (state.dirScope === "other" && c.scope === "local") return false;
      if (state.dirStar === "4" && !(c.ov27 >= 4)) return false;
      if (state.dirStar === "45" && !(c.ov27 >= 4.5)) return false;
      if (state.dirStar === "below4" && !(c.ov27 < 4)) return false;
      if (state.dirState && !(c.st[state.dirState] > 0)) return false;
      if (q && (c.id + " " + c.name + " " + c.parent + " " + c.legal).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    rows.sort((a, b) => (b.mem || 0) - (a.mem || 0));
    const csv = [["Contract", "Name", "Parent", "Type", "Plan type", "Scope", "2026 overall", "2027 overall", "Part C", "Part D", "2029 projection", "2030 projection", "County members Oct 2026", "Contract enrollment Oct 2026", "Contract enrollment Nov 2026", "Suppressed cells", "High or low", "Overall FAC"]];
    rows.forEach(c => csv.push([c.id, c.name, c.parent, c.orgType, c.plan, c.scope, c.ov26, c.ov27, c.partC, c.partD, c.fit && c.fit.y29 ? c.fit.y29.rating : "", c.fit && c.fit.y30 ? c.fit.y30.rating : "", c.mem, c.enr, c.enr11, c.sup, c.flag, c.fac]));
    main.innerHTML =
      "<h1>Every contract with a 2027 overall rating</h1>" +
      "<p class='lede'>" + contracts.length + " contracts. Nothing in this list is hidden by the atlas scope. Local MA is the default on the map and in the bonus totals; regional PPO, PFFS, and cost plans are included here either way.</p>" +
      '<div class="filters"><input id="dq" type="search" placeholder="Filter by ID, name, or parent" value="' + esc(state.dirQ) + '" aria-label="Filter the directory">' +
      '<select id="dscope"><option value="all">All rated contracts</option><option value="local">Local MA only</option><option value="other">Regional, PFFS, and cost</option></select>' +
      '<select id="dstar"><option value="">Any 2027 rating</option><option value="45">4.5 or 5 stars</option><option value="4">4 stars or higher</option><option value="below4">Below 4 stars</option></select>' +
      '<select id="dstate">' + stateOptions("", "Any state") + "</select>" +
      csvBtn(downloadName("contracts"), csv) + "</div>" +
      "<p class='muted'>" + rows.length + " contracts · sorted by October county-reported members</p>" +
      '<div class="card tw"><table><thead><tr><th>Contract</th><th>Plan</th><th>Scope</th><th class="r">2027</th><th class="r">2029 proj.</th><th class="r">2030 proj.</th><th class="r">County members</th><th class="r">Oct enrollment</th><th class="r">Nov enrollment</th></tr></thead><tbody>' +
      rows.map(c => "<tr><td><a href='#/contract/" + c.id + "'>" + c.id + "</a>" + (c.flag ? " <span class='pill " + (c.flag === "high" ? "ok" : "warn") + "'>" + c.flag + "</span>" : "") + "</td><td>" + esc(c.name) + "<div class='muted'>" + esc(c.parent) + "</div></td><td>" + esc(scopeLabel(c.scope)) + "</td><td class='r'><b>" + stars(c.ov27) + "</b></td><td class='r'>" + (c.fit && c.fit.y29 ? stars(c.fit.y29.rating) : "—") + "</td><td class='r'>" + (c.fit && c.fit.y30 ? stars(c.fit.y30.rating) : "—") + "</td><td class='r'>" + num(c.mem) + "</td><td class='r'>" + num(c.enr) + "</td><td class='r'>" + num(c.enr11) + "</td></tr>").join("") +
      "</tbody></table></div>";
    document.getElementById("dq").addEventListener("input", e => {
      state.dirQ = e.target.value;
      state._focus = "dq";
      render(false);
    });
    if (state._focus === "dq") {
      const el = document.getElementById("dq");
      el.focus();
      const n = el.value.length;
      el.setSelectionRange(n, n);
      state._focus = "";
    }
    document.getElementById("dscope").value = state.dirScope;
    document.getElementById("dscope").addEventListener("change", e => { state.dirScope = e.target.value; render(false); });
    document.getElementById("dstar").value = state.dirStar;
    document.getElementById("dstar").addEventListener("change", e => { state.dirStar = e.target.value; render(false); });
    document.getElementById("dstate").value = state.dirState;
    document.getElementById("dstate").addEventListener("change", e => { state.dirState = e.target.value; render(false); });
    bindCsv(main);
  }
  function scopeLabel(s) {
    return { local: "Local MA", regional: "Regional PPO", pffs: "PFFS", cost: "1876 cost", pdp: "PDP", msa: "MSA" }[s] || s;
  }

  function renderContract() {
    const c = byId[state.contract];
    if (!c) {
      main.innerHTML = "<h1>Contract profile</h1><p class='lede'>Search by contract ID, plan name, or parent organization. The box at the top of the page searches all " + contracts.length + " rated contracts, including the four local contracts that an earlier public tally left out: <a href='#/contract/H3305'>H3305</a>, <a href='#/contract/H9615'>H9615</a>, <a href='#/contract/H3362'>H3362</a>, and <a href='#/contract/H3344'>H3344</a>.</p>";
      return;
    }
    const fit = c.fit || {};
    const peers = (c.fips || []).reduce((set, f) => { (byFips[f] || []).forEach(id => { if (id !== c.id) set.add(id); }); return set; }, new Set());
    const sts = Object.entries(c.st).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const modelNote = fit.y27 && fit.y27.rating === c.ov27
      ? "<span class='pill ok'>Model matches the published 2027 rating</span>"
      : "<span class='pill warn'>Model " + (fit.y27 ? stars(fit.y27.rating) : "n/a") + " vs published " + stars(c.ov27) + "</span>";
    const flag = c.flag === "high" ? "<span class='pill ok'>CMS high-performing icon</span>" : c.flag === "low" ? "<span class='pill warn'>CMS low-performing icon</span>" : "";
    const gap = c.enr == null ? null : c.enr - (c.mem || 0);
    const supNote = c.sup
      ? " The October county file prints * for " + num(c.sup) + " plan-county cells. CMS uses that mark for 10 or fewer members, and the cell can be zero, so the cell count is not a member count. Those cells are not on the map."
        + (gap != null && gap >= 0 ? " The October contract report is " + num(gap) + " member" + (gap === 1 ? "" : "s") + " above the published county sum. That difference is the number of people in the starred cells." : "")
      : "";
    const qbpNote = c.scope === "cost"
      ? "<p class='note'>This is an 1876 cost plan. It has a Star Rating and is listed here. It is not paid the Medicare Advantage quality bonus, so this page does not turn the rating into dollars.</p>"
      : c.scope !== "local"
        ? "<p class='note'>Illustrative dollars below use the same flat $1,350 benchmark as local MA. They are not included in the state bonus totals, which stay on local MA.</p>"
        : "";

    main.innerHTML =
      "<h1>" + esc(c.name) + "</h1>" +
      "<p class='lede'>" + esc(c.id) + " · " + esc(c.parent) + " · " + esc(c.plan || c.orgType) + " · " + esc(scopeLabel(c.scope)) + (c.snp ? " · SNP" : "") + "</p>" +
      "<p>" + modelNote + " " + flag + (c.fac ? " <span class='pill'>Overall FAC category " + esc(c.fac) + "</span>" : "") + "</p>" +
      '<div class="hero"><div class="card"><div class="stats"><div><div class="muted">2027 overall, published</div><div class="big">' + stars(c.ov27) + "</div></div><div><div class='muted'>2026 overall</div><div class='big' style='font-size:28px'>" + stars(c.ov26) + "</div></div><div><div class='muted'>Part C / Part D</div><div class='big' style='font-size:28px'>" + stars(c.partC) + " / " + stars(c.partD) + "</div></div></div>" +
      "<div class='facts'><span><b>" + num(c.mem) + "</b> members in published county cells</span><span><b>" + num(c.enr) + "</b> contract enrollment, Oct 2026</span><span><b>" + num(c.enr11) + "</b> contract enrollment, Nov 2026</span><span>sold in <b>" + (c.fips || []).length + "</b> non-employer counties</span><span>members in <b>" + sts.length + "</b> " + (sts.length === 1 ? "state" : "states") + "</span><span><b>" + peers.size + "</b> other contracts share a county</span></div>" +
      "<p class='muted'>County members are the sum of published cells and match the map. Contract enrollment is CMS’s contract report, which includes suppressed cells." + supNote + (c.national ? " CMS lists an entire-country service area, so county competitors are not inferred from that note." : "") + "</p>" +
      qbpNote + contractMoney(c) + "</div><div class='card'><h3>How the rating is estimated</h3>" + modelTable(c) + "</div></div>" +
      leverCard(c) +
      "<h2>Domain profile</h2><p class='lede'>The five groups are the average of this contract’s 2027 measure stars in that group. Grey is 2026. The mark on the track is this contract; these are not the official CMS domain stars, which are in the next table.</p>" +
      '<div class="card">' + domainTracks(c) + cmsDomains(c) + "</div>" +
      "<h2>Measures and the distance to the next cut point</h2>" +
      '<div class="card controls"><div class="cl"><span>Weights</span><div class="toggle"><button type="button" data-set="27" class="' + (state.set === "27" ? "on" : "") + '">2027</button><button type="button" data-set="29" class="' + (state.set === "29" ? "on" : "") + '">2029 projection</button><button type="button" data-set="30" class="' + (state.set === "30" ? "on" : "") + '">2030 proposed</button></div></div>' +
      '<div class="cl"><span>Group</span><div class="toggle">' + Object.entries(S.domains).map(([k, name]) => '<button type="button" data-dom="' + k + '" class="' + (state.domain === k ? "on" : "") + '">' + esc(name) + "</button>").join("") + '<button type="button" data-dom="ALL" class="' + (state.domain === "ALL" ? "on" : "") + '">All</button></div></div></div>' +
      "<p class='muted'>" + setBlurb() + "</p>" +
      measureGroups(c) +
      portfolio(c) +
      competitorCard(c, peers);
    main.querySelectorAll("[data-set]").forEach(b => b.addEventListener("click", () => { state.set = b.dataset.set; render(false); }));
    main.querySelectorAll("[data-dom]").forEach(b => b.addEventListener("click", () => { state.domain = b.dataset.dom; state.openMeasure = ""; render(false); }));
    main.querySelectorAll(".mrow").forEach(row => row.addEventListener("click", () => {
      state.openMeasure = state.openMeasure === row.dataset.k ? "" : row.dataset.k;
      render(false);
    }));
    main.querySelectorAll("[data-ot]").forEach(b => b.addEventListener("click", () => { state.oppTarget = b.dataset.ot; render(false); }));
    const oa = document.getElementById("oppall");
    if (oa) oa.addEventListener("click", () => { state.oppAll = !state.oppAll; render(false); });
    const adv = document.getElementById("advst");
    if (adv) adv.addEventListener("change", () => { state.advState[c.id] = adv.value; render(false); });
    bindCsv(main);
  }

  function setBlurb() {
    if (state.set === "29") return "2029 weights follow the April 2026 final rule’s measure exits. Depression screening is assumed at 3 stars and is not listed, because it is not in the 2027 files. This is a projection.";
    if (state.set === "30") return "2030 weights follow the rule CMS proposed in November 2026. Fourteen of the fifteen measures are in the 2027 files. MTM comprehensive-medication-review completion is the one that is not, so it is omitted. No reward factor. This is a projection, not a final rule.";
    return "2027 weights are the weights CMS used for the published overall rating. The reward factor is estimated, not published contract by contract.";
  }

  function contractMoney(c) {
    if (!c.qbp) return "";
    const mem = c.mem || 0;
    const r30 = c.fit && c.fit.y30 ? c.fit.y30.rating : null;
    const rows = [
      ["2026 published", c.ov26, qPoints(c.ov26)],
      ["2027 published", c.ov27, qPoints(c.ov27)],
      ["2030 projection", r30, qPoints(r30)]
    ];
    const sts = Object.entries(c.st).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const elig = sts.filter(([ab]) => S.states[ab] && S.states[ab].eligible);
    const chosen = state.advState[c.id] && elig.some(([ab]) => ab === state.advState[c.id]) ? state.advState[c.id] : (elig[0] || [""])[0];
    const u = chosen ? unitBy[c.parent + "|" + chosen] : null;
    const su = unitSim(u);
    const head = chosen
      ? (elig.length > 1 ? '<select id="advst" aria-label="State used for the ADVaNCE illustration">' + elig.map(([ab]) => '<option value="' + ab + '"' + (ab === chosen ? " selected" : "") + ">" + esc(stateName(ab)) + "</option>").join("") + "</select>" : esc(stateName(chosen))) + " picked"
      : "No ADVaNCE-eligible state";
    const low = su && su[10] == null;
    const stMem = chosen ? (c.st[chosen] || 0) : 0;
    const advDollars = su ? stMem * BM * su[1] + Math.max(0, mem - stMem) * BM * (qPoints(r30) || 0) : null;
    const csv = [["Column", "Rating", "Bonus points", "Rebate", "Illustrative dollars at this contract's county members"]];
    let html = "<h3>Illustrative bonus for this contract</h3><div class='tw'><table><thead><tr><th></th><th class='r'>2026</th><th class='r'>2027</th><th class='r'>2030 projection</th><th class='r'>" + head + "</th></tr></thead><tbody>";
    const line = (label, vals) => "<tr><td>" + label + "</td>" + vals.map(v => "<td class='r'>" + v + "</td>").join("") + "</tr>";
    html += line("Rating", [stars(c.ov26), stars(c.ov27), stars(r30), su ? (low ? "Fixed score" : su[10].toFixed(1) + " diamonds") : "—"]);
    html += line("Bonus points", [qPoints(c.ov26) ?? "—", qPoints(c.ov27) ?? "—", qPoints(r30) ?? "—", su ? su[1].toFixed(1) + (su[2] !== su[3] ? " (" + su[2].toFixed(1) + "–" + su[3].toFixed(1) + ")" : "") : "—"]);
    html += line("Rebate share", [c.ov26 == null ? "—" : rebateOf(c.ov26) + "%", c.ov27 == null ? "—" : rebateOf(c.ov27) + "%", r30 == null ? "—" : rebateOf(r30) + "%", su ? Math.round(su[4]) + "%" : "—"]);
    html += line("Dollars / year", rows.map(r => r[2] == null ? "—" : money(dollars(mem, r[2]))).concat([advDollars == null ? "—" : money(advDollars)]));
    html += "</tbody></table></div>";
    html += "<p class='muted'>Dollars = " + num(mem) + " county-reported members × $" + BENCH.toLocaleString() + " × 12 × bonus points ÷ 100. A 10% higher benchmark would raise every dollar on this row by 10%. Star Ratings pay 5 points at 4 stars or higher and 0 below; double-bonus counties are not modeled. ADVaNCE pays the parent organization in the selected state. The range is the 5th to 95th percentile of draws in which that state is picked. The parent’s state total, which can include sister contracts, is on the <a href='#/rule?state=" + (chosen || "NY") + "'>rule page</a>.</p>";
    rows.forEach(r => csv.push([r[0], r[1], r[2], rebateOf(r[1]), r[2] == null ? "" : Math.round(dollars(mem, r[2]))]));
    if (su) csv.push(["ADVaNCE if " + (chosen || "") + " is picked", su[10], su[1], su[4], advDollars == null ? "" : Math.round(advDollars)]);
    return html + csvBtn(downloadName(c.id + "-bonus"), csv);
  }

  function modelTable(c) {
    const f = c.fit || {};
    const cols = [["2027 model", f.y27], ["2029 projection", f.y29], ["2030 projection", f.y30]];
    if (!f.y27 && !f.y29) return "<p class='muted'>Fewer than five rated measures, so the model does not produce a score.</p>";
    const cell = (fit, fn) => "<td class='r'>" + (fit ? fn(fit) : "—") + "</td>";
    let html = "<div class='tw'><table><thead><tr><th></th><th class='r'>2027 model</th><th class='r'>2029 projection</th><th class='r'>2030 projection</th></tr></thead><tbody>";
    html += "<tr><td>Weighted average of measure stars</td>" + cols.map(([, fit]) => cell(fit, x => x.mean.toFixed(2))).join("") + "</tr>";
    html += "<tr><td>Reward factor</td><td class='r'>" + (f.y27 ? "+" + f.y27.rf.toFixed(1) : "—") + "</td><td class='r'>" + (f.y29 ? "+" + f.y29.rf.toFixed(1) : "—") + "</td><td class='r'>none</td></tr>";
    html += "<tr><td>Score that counts</td>" + cols.map(([, fit]) => cell(fit, x => x.score.toFixed(2) + (x.held ? " *" : ""))).join("") + "</tr>";
    html += "<tr><td><b>Half-star rating</b></td>" + cols.map(([, fit]) => cell(fit, x => "<b>" + stars(x.rating) + "</b>")).join("") + "</tr>";
    html += "<tr><td>Cushion before it would fall a half star</td>" + cols.map(([, fit]) => cell(fit, x => "+" + (x.score - (x.rating - 0.25)).toFixed(2))).join("") + "</tr>";
    html += "<tr><td>Distance to the next half star</td>" + cols.map(([, fit]) => cell(fit, x => x.rating >= 5 ? "At the top" : (x.rating + 0.25 - x.score).toFixed(2))).join("") + "</tr>";
    html += "</tbody></table></div>";
    html += "<p class='muted'>A star means the score without the two quality-improvement measures was used, because hold-harmless kept it. Ratings round to the nearest half star, so the line sits a quarter star above or below the displayed rating. " +
      (c.fitPeer ? "Reward-factor cutoffs were fit on the " + S.meta.counts.localRated + " local MA contracts." : "This contract was scored with the local-MA cutoffs and was not part of the cutoff calculation.") +
      (f.y27 && f.y27.rating !== c.ov27 ? " The model does not reproduce the published rating. CMS’s categorical adjustment is published as an Overall FAC category (" + esc(c.fac || "not listed") + "), not as a star bump, and it is not applied here. The map and the bonus use the published rating." : " Where the model matches, the published rating is still what the map and the bonus use.") +
      "</p>";
    html += depressionNote(c);
    const csv = [["Item", "2027 model", "2029 projection", "2030 projection"]];
    ["mean", "rf", "score", "rating"].forEach(k => csv.push([k].concat(cols.map(([, fit]) => fit ? fit[k] : ""))));
    return html + csvBtn(downloadName(c.id + "-model"), csv);
  }

  function depressionNote(c) {
    const f = c.fit || {};
    if (!f.y29) return "";
    const bits = [
      ["Industry-wide 1★ assumption", f.y29industry1],
      ["Industry-wide 5★ assumption", f.y29industry5],
      ["Only this contract at 1★, cutoffs held", f.y29hold1],
      ["Only this contract at 5★, cutoffs held", f.y29hold5]
    ];
    return "<div class='note'><b>Uncertainty in the 2029 projection.</b> Depression screening is not in the 2027 files. The base projection gives every contract 3 stars on it. " +
      bits.map(([label, fit]) => fit ? label + ": " + stars(fit.rating) + " (score " + fit.score.toFixed(2) + ")" : "").filter(Boolean).join(". ") +
      ". The 2030 proposal does not include that measure, so this assumption does not move the 2030 rating.</div>";
  }

  function leverCard(c) {
    const rows = [];
    measures.forEach(m => {
      const w = weightOf(m, state.set);
      if (w == null || m.fmt === "star") return;
      const rec = c.m27[m.key];
      if (!rec || rec[0] == null || rec[1] == null || rec[1] >= 5 || !m.cuts) return;
      const next = m.cuts[String(rec[1] + 1)];
      if (next == null) return;
      const gap = m.low ? rec[0] - next : next - rec[0];
      if (!(gap > 0)) return;
      const bound = rec[1] <= 1 ? Math.abs(+m.cuts["3"] - +m.cuts["2"]) : Math.abs(+m.cuts[String(rec[1] + 1)] - +m.cuts[String(rec[1])]);
      rows.push({ m, w, gap, frac: gap / (bound || 1), star: rec[1] });
    });
    rows.sort((a, b) => a.frac - b.frac || b.w - a.w);
    const top = rows.slice(0, 6);
    if (!top.length) return "";
    const csv = [["Measure", "Code", "2027 star", "Weight in selected set", "Distance to next star", "Fraction of the current band"]];
    top.forEach(r => csv.push([r.m.name, r.m.code, r.star, r.w, r.m.fmt === "rate" ? r.gap.toFixed(2) : Math.round(r.gap), r.frac.toFixed(2)]));
    return "<h2>Closest levers</h2><p class='lede'>Measures where this contract’s 2027 rate sits nearest the next higher cut point, using the weights selected below. Distance is in the measure’s own units. A high-weight measure that is close to the line is the practical place to look; crossing it is not guaranteed to move the overall rating.</p><div class='card'><div class='mh'><h3 style='margin:0'>Nearest cut points</h3>" + csvBtn(downloadName(c.id + "-levers"), csv) + "</div><div class='tw'><table><thead><tr><th>Measure</th><th class='r'>Now</th><th class='r'>Weight</th><th class='r'>To the next star</th></tr></thead><tbody>" +
      top.map(r => "<tr class='click' data-open='" + r.m.key + "'><td>" + esc(r.m.name) + "</td><td class='r'>" + r.star + "★</td><td class='r'>×" + r.w + "</td><td class='r'>" + (r.m.fmt === "rate" ? r.gap.toFixed(2) : Math.round(r.gap)) + (r.m.fmt === "pct" ? " points" : "") + "</td></tr>").join("") +
      "</tbody></table></div></div>";
  }

  function domainTracks(c) {
    return Object.entries(S.domains).map(([k, name]) => {
      const a = domainStars(c, k, 27), b = domainStars(c, k, 26);
      const X = v => ((v - 1) / 4 * 100).toFixed(1) + "%";
      return "<div style='display:grid;grid-template-columns:110px 1fr 90px;gap:8px;align-items:center;margin:6px 0'><b>" + esc(name) + "</b><div class='track' title='2027 " + (a == null ? "—" : a.toFixed(2)) + "'><div class='fill' style='width:" + (a == null ? 0 : X(a)) + ";background:#d9e2ea'></div>" +
        (b != null ? "<span class='rm' style='left:" + X(b) + ";background:#8b939c' title='2026 " + b.toFixed(2) + "'></span>" : "") +
        (a != null ? "<span class='rm' style='left:" + X(a) + "' title='2027 " + a.toFixed(2) + "'></span>" : "") +
        "</div><span>" + (a == null ? "—" : a.toFixed(2)) + (a != null && b != null ? " <span class='" + (a - b > 0.005 ? "pos" : a - b < -0.005 ? "neg" : "muted") + "'>" + (a - b >= 0 ? "+" : "") + (a - b).toFixed(2) + "</span>" : "") + "</span></div>";
    }).join("");
  }
  function cmsDomains(c) {
    if (!c.dom || !Object.keys(c.dom).length) return "<p class='muted'>CMS did not publish domain stars for this contract.</p>";
    const csv = [["CMS domain", "Stars"]];
    const cells = S.cmsDomains.map(d => {
      const v = c.dom[d.code];
      csv.push([d.code + " " + d.name, v == null ? "" : v]);
      return "<div class='kpi'><span class='muted'>" + esc(d.code) + "</span><b>" + (v == null ? "—" : stars(v)) + "</b><span class='muted'>" + esc(d.name) + "</span></div>";
    }).join("");
    return "<h3 style='margin-top:16px'>Official CMS domain stars, 2027</h3><div class='kpis'>" + cells + "</div>" + csvBtn(downloadName(c.id + "-cms-domains"), csv);
  }

  function measureGroups(c) {
    const doms = state.domain === "ALL" ? Object.entries(S.domains) : Object.entries(S.domains).filter(([k]) => k === state.domain);
    return doms.map(([k, name]) => {
      const ms = measures.filter(m => m.domain === k && weightOf(m, state.set) != null);
      if (!ms.length) return "";
      return "<details open class='grp'><summary>" + esc(name) + " · " + ms.length + " measures in this weight set</summary>" + ms.map(m => measureRow(c, m)).join("") + "</details>";
    }).join("");
  }
  function measureRow(c, m) {
    const v = valueOf(c, m, 27), s = starOf(c, m, 27), v6 = valueOf(c, m, 26);
    const w = weightOf(m, state.set);
    const open = state.openMeasure === m.key;
    let band = "", note = "";
    if (m.fmt !== "star" && m.cuts && m.cuts["2"] != null) {
      const all = contracts.map(o => valueOf(o, m, 27)).filter(x => x != null).map(x => m.low ? -x : x).sort((a, b) => a - b);
      const cut = star => m.low ? -m.cuts[String(star)] : +m.cuts[String(star)];
      const pts = [2, 3, 4, 5].map(cut);
      let lo = all[Math.floor(all.length * 0.01)], hi = all[Math.max(0, Math.ceil(all.length * 0.99) - 1)];
      [v, v6].forEach(x => { if (x != null) { const g = m.low ? -x : x; lo = Math.min(lo, g); hi = Math.max(hi, g); } });
      lo = Math.min(lo, pts[0] - (pts[1] - pts[0]) * 0.6);
      hi = Math.max(hi, pts[3] + (pts[3] - pts[2]) * 0.6);
      const P = x => Math.max(0, Math.min(100, (x - lo) / (hi - lo) * 100));
      const edges = [lo].concat(pts, [hi]);
      band = '<div class="bands" role="img" aria-label="' + esc(m.name) + " " + (s == null ? "not rated" : s + " stars") + '">' +
        [1, 2, 3, 4, 5].map(i => '<div class="b" style="width:' + (P(edges[i]) - P(edges[i - 1])).toFixed(2) + "%;background:var(--s" + i + ')">' + i + "★</div>").join("") +
        (v6 != null ? '<div class="was" style="left:' + P(m.low ? -v6 : v6).toFixed(2) + '%"></div>' : "") +
        (v != null ? '<div class="me" style="left:' + P(m.low ? -v : v).toFixed(2) + '%"></div>' : "") + "</div>";
      if (v != null && s != null) {
        const f = x => m.fmt === "rate" ? x.toFixed(2) : Math.round(x);
        const gap = s < 5 ? (m.low ? v - m.cuts[String(s + 1)] : m.cuts[String(s + 1)] - v) : null;
        note = "<b>" + f(v) + (m.fmt === "pct" ? "%" : "") + "</b> · " + s + "★<br><span class='muted'>" + (gap != null ? f(gap) + " to " + (s + 1) + "★" : "Top band") + "</span>";
      } else note = "<span class='muted'>" + esc((c.why && c.why[m.key]) || "Not rated") + "</span>";
    } else {
      band = "<div class='muted'>Star-only measure" + (s != null ? ": <b>" + s + "★</b>" : "") + "</div>";
      note = s != null ? "<b>" + s + "★</b>" : "<span class='muted'>Not rated</span>";
    }
    return '<div class="mrow" data-k="' + m.key + '" role="button" tabindex="0"><div><b>' + esc(m.name) + "</b>" + (m.low ? " <span class='muted'>lower is better</span>" : "") + "<div class='muted'>" + m.code + (m.leave ? " · leaves in " + m.leave : "") + (m.has26 ? "" : " · new in 2027") + "</div></div><div>×" + w + "</div><div>" + band + "</div><div>" + note + "</div></div>" +
      (open ? '<div class="drawer">' + distChart(c, m) + "</div>" : "");
  }
  function distChart(c, m) {
    const v = valueOf(c, m, 27), v6 = valueOf(c, m, 26);
    const all = contracts.map(o => valueOf(o, m, 27)).filter(x => x != null);
    if (!all.length) return "<p class='muted'>No national distribution.</p>";
    if (m.fmt === "star") {
      const cnt = [1, 2, 3, 4, 5].map(s => all.filter(x => x === s).length);
      const mx = Math.max.apply(null, cnt.concat([1]));
      return "<p><b>" + esc(m.name) + "</b> · contracts by star</p><div style='display:grid;grid-template-columns:repeat(5,1fr);gap:8px;align-items:end;height:140px'>" +
        cnt.map((k, i) => "<div style='text-align:center'><div style='height:" + (100 * k / mx) + "px;background:" + (i + 1 === v ? "var(--navy)" : "var(--s" + (i + 1) + ")") + "'></div><b>" + (i + 1) + "★</b><div class='muted'>" + k + "</div></div>").join("") + "</div>";
    }
    const G = all.map(x => m.low ? -x : x).sort((a, b) => a - b);
    const q = p => { const i = (G.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return G[lo] + (G[hi] - G[lo]) * (i - lo); };
    let lo = G[Math.floor(G.length * 0.01)], hi = G[Math.max(0, Math.ceil(G.length * 0.99) - 1)];
    [v, v6].forEach(x => { if (x != null) { const g = m.low ? -x : x; lo = Math.min(lo, g); hi = Math.max(hi, g); } });
    const pad = (hi - lo) * 0.05 || 1; lo -= pad; hi += pad;
    const W = 640, H = 180, ml = 8, mt = 16, ph = 120;
    const X = x => ml + (W - 20) * (x - lo) / (hi - lo);
    const nb = 28, st = (hi - lo) / nb, bins = Array(nb).fill(0);
    G.forEach(x => { const i = Math.floor((x - lo) / st); if (i >= 0 && i < nb) bins[i]++; });
    const mx = Math.max.apply(null, bins.concat([1]));
    let svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="National distribution of ' + esc(m.name) + '">';
    if (m.cuts["2"] != null) {
      const e = [lo, 2, 3, 4, 5].map((s, i) => i === 0 ? lo : (m.low ? -m.cuts[String(s)] : +m.cuts[String(s)])).concat([hi]);
      for (let i = 1; i <= 5; i++) {
        const a = Math.max(lo, e[i - 1]), b = Math.min(hi, e[i]);
        if (b > a) svg += '<rect x="' + X(a) + '" y="' + mt + '" width="' + (X(b) - X(a)) + '" height="' + ph + '" fill="var(--s' + i + ')"/>';
      }
    }
    bins.forEach((k, i) => {
      const x0 = lo + i * st, h = ph * k / mx;
      svg += '<rect x="' + (X(x0) + 1) + '" y="' + (mt + ph - h) + '" width="' + Math.max(1, X(x0 + st) - X(x0) - 2) + '" height="' + h + '" fill="#1e3a5f" opacity="0.45"/>';
    });
    [["Median", q(0.5)], ["75th", q(0.75)], ["90th", q(0.9)]].forEach(([lab, x]) => {
      svg += '<line x1="' + X(x) + '" x2="' + X(x) + '" y1="' + mt + '" y2="' + (mt + ph) + '" stroke="#1c2430" stroke-dasharray="3 3"/>';
    });
    if (v != null) svg += '<line x1="' + X(m.low ? -v : v) + '" x2="' + X(m.low ? -v : v) + '" y1="' + mt + '" y2="' + (mt + ph + 8) + '" stroke="#1c2430" stroke-width="3"/>';
    if (v6 != null) svg += '<circle cx="' + X(m.low ? -v6 : v6) + '" cy="' + (mt + ph - 8) + '" r="6" fill="none" stroke="#1c2430" stroke-width="2"/>';
    svg += "</svg>";
    const show = x => x == null ? "—" : (m.fmt === "rate" ? x.toFixed(2) : Math.round(x) + (m.fmt === "pct" ? "%" : ""));
    return "<p><b>" + esc(m.name) + "</b> · " + esc(c.id) + " " + show(v) + " · all rated contracts. The solid line is 2027, the ring is 2026, and the dashed lines are the national median, 75th, and 90th percentiles. " + (m.low ? "The axis is flipped so better is to the right." : "Better is to the right.") + "</p>" + svg;
  }

  function portfolio(c) {
    const kids = contracts.filter(o => o.parent === c.parent && Object.values(o.m27).some(r => r && r[1] != null)).sort((a, b) => (b.mem || 0) - (a.mem || 0));
    if (kids.length < 2) return "";
    const cats = Object.keys(S.domains).filter(k => measures.some(m => m.domain === k && m.fmt !== "star" && weightOf(m, state.set) != null));
    const cell = (o, k) => {
      let sw = 0, sx = 0;
      measures.filter(m => m.domain === k && m.fmt !== "star" && weightOf(m, state.set) != null).forEach(m => {
        const s = starOf(o, m, 27);
        if (s == null) return;
        const w = weightOf(m, state.set);
        sw += w; sx += w * s;
      });
      return sw ? sx / sw : null;
    };
    const shown = state.oppAll ? kids : kids.slice(0, 8);
    const csv = [["Contract", "Members"].concat(cats)];
    kids.forEach(o => csv.push([o.id, o.mem].concat(cats.map(k => { const v = cell(o, k); return v == null ? "" : v.toFixed(2); }))));
    return "<h2>Portfolio: " + esc(c.parent) + "</h2><p class='lede'>" + kids.length + " rated contracts under this parent. Each cell is that contract’s weighted average of 2027 measure stars, using the weights selected above. The target is " + (state.oppTarget === "4" ? "4.0 stars in the category." : "the best contract in this portfolio.") + " Member counts are total enrollment, not the measure denominator. CMS does not publish denominators.</p>" +
      '<div class="toggle" style="margin-bottom:8px"><button type="button" data-ot="4" class="' + (state.oppTarget === "4" ? "on" : "") + '">Target 4.0</button><button type="button" data-ot="best" class="' + (state.oppTarget === "best" ? "on" : "") + '">Target the best contract</button></div>' +
      '<div class="card"><div class="mh"><h3 style="margin:0">Gap to the target</h3>' + csvBtn(downloadName("portfolio-" + c.id), csv) + "</div><div class='tw'><table><thead><tr><th>Contract</th>" + cats.map(k => "<th class='r'>" + esc(S.domains[k]) + "</th>").join("") + "</tr></thead><tbody>" +
      shown.map(o => {
        const best = {};
        cats.forEach(k => { best[k] = Math.max.apply(null, kids.map(x => cell(x, k)).filter(v => v != null)); });
        return "<tr" + (o.id === c.id ? " class='sel'" : "") + "><td><a href='#/contract/" + o.id + "'>" + o.id + "</a><div class='muted'>" + num(o.mem) + " members · " + stars(o.ov27) + "</div></td>" + cats.map(k => {
          const v = cell(o, k);
          const target = state.oppTarget === "4" ? 4 : best[k];
          const gap = v == null || target == null ? null : Math.max(0, target - v);
          return "<td class='r'>" + (gap == null ? "—" : "<b>" + gap.toFixed(2) + "</b><div class='muted'>" + v.toFixed(2) + "</div>") + "</td>";
        }).join("") + "</tr>";
      }).join("") + "</tbody></table></div>" +
      (kids.length > 8 ? '<button type="button" class="ghost" id="oppall">' + (state.oppAll ? "Show the 8 largest" : "Show all " + kids.length) + "</button>" : "") +
      "</div>";
  }

  function competitorCard(c, peers) {
    const list = [...peers].map(id => byId[id]).filter(Boolean).sort((a, b) => (b.mem || 0) - (a.mem || 0));
    const csv = [["Contract", "Name", "Parent", "2027 overall", "County members", "Scope"]];
    list.forEach(o => csv.push([o.id, o.name, o.parent, o.ov27, o.mem, o.scope]));
    return "<h2>Contracts sharing a service county</h2><p class='lede'>Other rated contracts whose non-employer service area overlaps this one. Employer-only counties are excluded, matching the service-area flag CMS publishes. Sharing a county does not mean the plans compete for the same member.</p><div class='card'><div class='mh'><h3 style='margin:0'>" + list.length + " contracts</h3>" + csvBtn(downloadName(c.id + "-neighbors"), csv) + "</div>" +
      (list.length ? "<div class='tw'><table><thead><tr><th>Contract</th><th>Plan</th><th class='r'>2027</th><th class='r'>Members</th></tr></thead><tbody>" + list.slice(0, 40).map(o => "<tr><td><a href='#/contract/" + o.id + "'>" + o.id + "</a></td><td>" + esc(o.name) + "<div class='muted'>" + esc(o.parent) + "</div></td><td class='r'>" + stars(o.ov27) + "</td><td class='r'>" + num(o.mem) + "</td></tr>").join("") + "</tbody></table></div>" + (list.length > 40 ? "<p class='muted'>First 40 by enrollment. The CSV has all " + list.length + ".</p>" : "") : "<p class='muted'>No overlapping county in the non-employer service area.</p>") +
      "</div>";
  }

  function renderCompare() {
    const kind = state.compareKind;
    main.innerHTML = "<h1>Compare</h1><p class='lede'>Put 2 to 5 contracts, or 2 to 5 parent organizations, side by side. Add them from the search box, or paste IDs into the link.</p>" +
      '<div class="toggle"><button type="button" data-ck="contracts" class="' + (kind === "contracts" ? "on" : "") + '">Contracts</button><button type="button" data-ck="parents" class="' + (kind === "parents" ? "on" : "") + '">Parent organizations</button></div>' +
      '<div class="filters" style="margin-top:10px"><input id="cadd" type="search" placeholder="' + (kind === "contracts" ? "Add a contract ID or name" : "Add a parent organization") + '" aria-label="Add to the comparison"><button type="button" class="btn" id="caddgo">Add</button></div>' +
      '<div class="compare-pick" id="cpicks"></div><div id="ctable"></div>';
    document.querySelectorAll("[data-ck]").forEach(b => b.addEventListener("click", () => { state.compareKind = b.dataset.ck; render(false); }));
    const go = () => addCompare(document.getElementById("cadd").value);
    document.getElementById("caddgo").addEventListener("click", go);
    document.getElementById("cadd").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); go(); } });
    paintCompare();
  }
  function addCompare(raw) {
    const q = raw.trim().toLowerCase();
    if (!q) return;
    if (state.compareKind === "contracts") {
      const hit = contracts.find(c => c.id.toLowerCase() === q) || contracts.find(c => (c.id + " " + c.name + " " + c.parent).toLowerCase().indexOf(q) >= 0);
      if (!hit) return;
      if (state.compareIds.indexOf(hit.id) < 0 && state.compareIds.length < 5) state.compareIds.push(hit.id);
    } else {
      const parents = [...new Set(contracts.map(c => c.parent))];
      const hit = parents.find(p => p.toLowerCase() === q) || parents.find(p => p.toLowerCase().indexOf(q) >= 0);
      if (!hit) return;
      if (state.compareParents.indexOf(hit) < 0 && state.compareParents.length < 5) state.compareParents.push(hit);
    }
    render(false);
  }
  function paintCompare() {
    const box = document.getElementById("cpicks");
    const table = document.getElementById("ctable");
    if (!box) return;
    if (state.compareKind === "contracts") {
      box.innerHTML = state.compareIds.map(id => '<button type="button" class="chipx" data-rm="' + id + '">' + id + " ×</button>").join("") || "<span class='muted'>No contracts selected.</span>";
      box.querySelectorAll("[data-rm]").forEach(b => b.addEventListener("click", () => { state.compareIds = state.compareIds.filter(id => id !== b.dataset.rm); render(false); }));
      const cols = state.compareIds.map(id => byId[id]).filter(Boolean);
      if (cols.length < 2) { table.innerHTML = "<p class='note'>Select at least two contracts.</p>"; return; }
      const metrics = compareContractRows(cols);
      table.innerHTML = compareTable(cols.map(c => c.id), metrics);
    } else {
      box.innerHTML = state.compareParents.map(p => '<button type="button" class="chipx" data-rmp="' + esc(p) + '">' + esc(p) + " ×</button>").join("") || "<span class='muted'>No parent organizations selected.</span>";
      box.querySelectorAll("[data-rmp]").forEach(b => b.addEventListener("click", () => { state.compareParents = state.compareParents.filter(p => p !== b.dataset.rmp); render(false); }));
      if (state.compareParents.length < 2) { table.innerHTML = "<p class='note'>Select at least two parent organizations.</p>"; return; }
      const cols = state.compareParents.map(parentRollup);
      const metrics = compareParentRows(cols);
      table.innerHTML = compareTable(cols.map(c => c.name), metrics);
    }
    bindCsv(table);
  }
  function compareTable(headers, metrics) {
    const csv = [["Measure"].concat(headers)];
    metrics.forEach(r => csv.push([r.label].concat(r.values)));
    return '<div class="card" style="margin-top:12px"><div class="mh"><h3 style="margin:0">Side by side</h3>' + csvBtn(downloadName("compare"), csv) + '</div><div class="tw"><table><thead><tr><th>Measure</th>' + headers.map(h => "<th>" + esc(h) + "</th>").join("") + "</tr></thead><tbody>" +
      metrics.map(r => "<tr><td>" + esc(r.label) + "</td>" + r.display.map(d => "<td>" + d + "</td>").join("") + "</tr>").join("") + "</tbody></table></div></div>";
  }
  function row(label, cols, fmt) {
    return { label, values: cols.map(fmt), display: cols.map(v => esc(fmt(v))) };
  }
  function compareContractRows(cols) {
    const mget = (c, key) => { const m = byKey[key]; return m ? valueOf(c, m, 27) : null; };
    const show = (m, v) => v == null ? "—" : m.fmt === "rate" ? v.toFixed(2) : Math.round(v) + (m.fmt === "pct" ? "%" : "");
    const keys = ["BCS", "COL", "GSD", "CBP", "PCR", "CTM_C", "ADH_DIAB", "ADH_STAT"];
    return [
      row("Parent", cols, c => c.parent),
      row("Scope", cols, c => scopeLabel(c.scope)),
      row("2027 overall", cols, c => stars(c.ov27)),
      row("2026 overall", cols, c => stars(c.ov26)),
      row("2029 projection", cols, c => c.fit && c.fit.y29 ? stars(c.fit.y29.rating) : "—"),
      row("2030 projection", cols, c => c.fit && c.fit.y30 ? stars(c.fit.y30.rating) : "—"),
      row("County members", cols, c => num(c.mem)),
      row("Oct enrollment", cols, c => num(c.enr)),
      row("Nov enrollment", cols, c => num(c.enr11)),
      row("Illustrative 2027 bonus", cols, c => c.qbp ? money(dollars(c.mem || 0, qPoints(c.ov27) || 0)) : "Not an MA bonus"),
      row("HEDIS domain", cols, c => { const v = domainStars(c, "HEDIS", 27); return v == null ? "—" : v.toFixed(2); }),
      row("CAHPS domain", cols, c => { const v = domainStars(c, "CAHPS", 27); return v == null ? "—" : v.toFixed(2); }),
      row("Pharmacy domain", cols, c => { const v = domainStars(c, "PHARM", 27); return v == null ? "—" : v.toFixed(2); })
    ].concat(keys.map(k => row(byKey[k].name, cols, c => show(byKey[k], mget(c, k)))));
  }
  function parentRollup(name) {
    const kids = contracts.filter(c => c.parent === name);
    const localKids = kids.filter(c => c.scope === "local");
    const mem = localKids.reduce((t, c) => t + (c.mem || 0), 0);
    const wavg = mem ? localKids.reduce((t, c) => t + (c.ov27 || 0) * (c.mem || 0), 0) / mem : null;
    const units = S.units.filter(u => u.parent === name);
    return {
      name, kids, mem, wavg,
      d27: units.reduce((t, u) => t + u.d27, 0),
      d30: units.reduce((t, u) => t + u.d30, 0),
      states: units.length
    };
  }
  function compareParentRows(cols) {
    return [
      row("Local contracts", cols, c => String(c.kids.filter(k => k.scope === "local").length)),
      row("All rated contracts", cols, c => c.kids.map(k => k.id).join(" ")),
      row("Member-weighted 2027 stars", cols, c => c.wavg == null ? "—" : c.wavg.toFixed(3) + "★"),
      row("County members", cols, c => num(c.mem)),
      row("States with members", cols, c => String(c.states)),
      row("Illustrative bonus today", cols, c => money(c.d27)),
      row("Illustrative bonus, 2030 projection", cols, c => money(c.d30)),
      row("Change", cols, c => fmtChg(chg(c.d30, c.d27)))
    ];
  }

  const RULE_METRICS = {
    p30: { label: "Bonus change if the state is not picked", get: s => chg(s.d30, s.d27) },
    adv: { label: "Bonus change if the state is picked (simulation average)", get: s => { const a = advOf(s.st); return !s.eligible || !a ? null : chg(a.mean, s.d27); } },
    prob: { label: "Chance the state is picked", get: s => s.eligible ? s.pick[0] / s.pick[1] : null },
    m4: { label: "Members in 4-star plans under the 2030 projection", get: s => s.m4b }
  };
  function ruleClass(metric, v) {
    if (v == null || !isFinite(v)) return "kn";
    if (metric === "prob") {
      const x = v * 100;
      if (x < 17.5) return "k0";
      if (x < 22) return "k1";
      if (x < 27) return "k3";
      return "k5";
    }
    if (metric === "m4") {
      const cuts = [0.1, 0.2, 0.3, 0.4, 0.5];
      let k = 0; while (k < cuts.length && v >= cuts[k]) k++; return "k" + k;
    }
    const cuts = [-0.8, -0.6, -0.4, -0.2, 0];
    let k = 0; while (k < cuts.length && v >= cuts[k]) k++; return "k" + k;
  }
  function ruleLegend(metric) {
    const items = metric === "prob"
      ? [["k0", "16.7%"], ["k1", "18.2%"], ["k3", "25%"], ["k5", "28.6%"]]
      : metric === "m4"
        ? [["k0", "Under 10%"], ["k1", "10–20%"], ["k2", "20–30%"], ["k3", "30–40%"], ["k4", "40–50%"], ["k5", "50%+"]]
        : [["k0", "−80% or more"], ["k1", "−80 to −60%"], ["k2", "−60 to −40%"], ["k3", "−40 to −20%"], ["k4", "−20 to 0%"], ["k5", "Gain"]];
    return '<div class="legend">' + items.map(([k, lab]) => '<span><i class="' + k + '" style="background:var(--' + k + ')"></i>' + lab + "</span>").join("") + '<span><i style="background:var(--hn)"></i>Not eligible</span></div>';
  }

  function renderRule() {
    const nat = natNow();
    const today = S.meta.national.today, p30 = S.meta.national.p30, mean = nat.mean;
    const M = RULE_METRICS[state.ruleMetric];
    const q = nationalQuality();
    let svg = '<svg class="map" viewBox="0 0 975 610" role="img" aria-label="' + esc(M.label) + '"><g>';
    Object.entries(GEO.states).forEach(([p, pair]) => {
      const ab = PRE[p];
      const s = ab && S.states[ab];
      svg += '<path d="' + pair[1] + '" data-a="' + (ab || "") + '" class="a ' + ruleClass(state.ruleMetric, s ? M.get(s) : null) + '"/>';
    });
    const pre = S.states[state.ruleState] && S.states[state.ruleState].pre;
    svg += "</g>" + (pre && GEO.states[pre] ? '<path class="outline" d="' + GEO.states[pre][1] + '"/>' : "") + '<path class="nation" d="' + GEO.nation + '"/></svg>';
    const width = v => Math.max(0, Math.min(100, 100 * v / today)).toFixed(1) + "%";
    const bars =
      barRow("Today, 2027 Star Ratings", today, null, "var(--navy)", "100%") +
      barRow("2030 projection, no state picked", p30, chg(p30, today), "var(--b1)", width(p30)) +
      barRow("2030 with 12 random states in ADVaNCE (" + (state.simRun ? state.simRun.N : S.meta.draws).toLocaleString() + " draws)", mean, chg(mean, today), "var(--b5)", width(mean), nat.p5, nat.p95, today);
    const groups = S.meta.groups.map(([g, sts, k]) => {
      const n = sts.filter(s => state.pick.indexOf(s) >= 0).length;
      return '<div style="margin:6px 0"><b>Group ' + g + "</b> <span class='muted'>pick " + k + (n ? " · " + n + " picked" : "") + "</span><div>" +
        sts.slice().sort().map(s => {
          const on = state.pick.indexOf(s) >= 0;
          const full = !on && n >= k;
          return '<button type="button" class="chip' + (on ? " on" : "") + '" data-p="' + s + '"' + (full ? " disabled" : "") + ">" + s + "</button>";
        }).join(" ") + "</div></div>";
    }).join("");
    const scenario = state.pick.length === 12 ? SIMULATE(S.simdata, 1, 1, null, state.pick.slice()) : null;
    const list = Object.values(S.states).map(s => {
      const a = advOf(s.st);
      const picked = scenario && state.pick.indexOf(s.st) >= 0;
      const sc = scenario ? (picked && scenario.states[s.st] ? scenario.states[s.st][1] : s.d30) : null;
      return Object.assign({}, s, { adv: a, sc, picked });
    });
    const keyFn = {
      state: r => r.name, mem: r => r.mem, d27: r => r.d27, c30: r => chg(r.d30, r.d27) == null ? 9 : chg(r.d30, r.d27),
      adv: r => r.adv ? chg(r.adv.mean, r.d27) : 9, p: r => r.eligible ? r.pick[0] / r.pick[1] : -1
    }[state.ruleSort.k] || (r => r.mem);
    list.sort((a, b) => { const x = keyFn(a), y = keyFn(b); return (x > y ? 1 : x < y ? -1 : 0) * state.ruleSort.d; });
    const th = (k, label) => '<th class="sortable" data-sk="' + k + '">' + label + (state.ruleSort.k === k ? (state.ruleSort.d > 0 ? " ↑" : " ↓") : "") + "</th>";
    const csv = [["State", "Group", "Chance picked", "Members", "Bonus today", "Bonus 2030 if not picked", "ADVaNCE average", "ADVaNCE p5", "ADVaNCE p95", "Share 4+ today", "Share 4+ in 2030"]];
    list.forEach(r => csv.push([r.name, r.eligible ? "Group " + r.group : "Not eligible", r.eligible ? (r.pick[0] / r.pick[1]) : "", r.mem, r.d27, r.d30, r.adv ? r.adv.mean : "", r.adv ? r.adv.p5 : "", r.adv ? r.adv.p95 : "", r.m4, r.m4b]));
    const hist = histogram(nat);
    main.innerHTML =
      "<h1>What the 2028 proposed rule would do to quality bonuses</h1>" +
      "<p class='lede'>These figures are <b>projections</b>, not official 2030 Star Ratings. They hold 2027 measure results constant, drop the reward factor, keep quality-improvement hold-harmless only at 4.5 stars and above, and pay a flat $" + BENCH.toLocaleString() + " per member per month. CMS proposed the rule on November 25, 2026 (CMS-4214-P2); comments were due January 19, 2027. It is not final.</p>" +
      '<div class="card">' + bars +
      '<div class="facts"><span>Members in 4-star plans <b>' + pct(q.m4) + " → " + pct(q.m4b) + "</b></span><span>Members in 4.5-star plans <b>" + pct(q.m45) + " → " + pct(q.m45b) + "</b></span><span>Local contracts at 4 stars <b>" + q.c4 + " → " + q.c4b + "</b> of " + q.n + "</span><span><b>" + (q.mem / 1e6).toFixed(2) + " million</b> county-reported members</span></div></div>" +
      "<h2>By state</h2><p class='lede'>The map and the bonus totals are local MA only: " + S.meta.counts.localRated + " contracts. Regional PPOs, PFFS, and cost plans are in the directory and on contract pages. Alaska, Puerto Rico, and the U.S. Virgin Islands are not eligible for ADVaNCE. Puerto Rico and the Virgin Islands are in the table and not on the map.</p>" +
      '<div class="controls"><label>Map shows<select id="rm">' + Object.entries(RULE_METRICS).map(([k, m]) => '<option value="' + k + '">' + esc(m.label) + "</option>").join("") + "</select></label></div>" +
      '<div class="grid-2" style="margin-top:12px"><div class="card"><div class="mh"><span>' + esc(M.label) + '</span><span class="muted">Select a state</span></div>' + svg + ruleLegend(state.ruleMetric) + "</div>" +
      '<div class="card"><h3>The national total barely depends on which 12 states are picked</h3>' + hist +
      "<p class='muted'>There are " + S.meta.combos.toLocaleString() + " ways to pick 2 states from each of groups 1–5 and 1 from each of groups 6–7. In " + (state.simRun ? state.simRun.N : S.meta.draws).toLocaleString() + " draws the national bonus ran from " + moneyFull(nat.min) + " to " + moneyFull(nat.max) + ". Ninety percent of draws fell between " + moneyFull(nat.p5) + " and " + moneyFull(nat.p95) + ".</p>" +
      '<div class="noprint"><p><b>Run the 10,000 draws again in this browser.</b> <span class="muted">About five seconds. The page will pause if the browser will not start a background worker.</span></p>' +
      '<label><input type="radio" name="simseed" value="pub" checked> Same seed (2026), same draws</label> <label><input type="radio" name="simseed" value="new"> A new random seed</label>' +
      '<div style="margin-top:8px"><button type="button" class="btn" id="simgo"' + (state.simBusy ? " disabled" : "") + '>Run 10,000 draws</button> <span class="muted" id="simstat">' + esc(state.simLabel) + '</span></div><div class="prog" id="prog"' + (state.simBusy ? "" : " hidden") + "><div></div></div></div></div></div>" +
      '<div class="card" style="margin-top:14px"><h3>Pick your own 12 states</h3><p class="muted">Choose 2 from each of groups 1–5 and 1 from each of groups 6 and 7. The scenario column then shows that one draw. Unpicked states keep the 2030 Star Rating bonus.</p>' + groups +
      '<div style="margin-top:8px"><button type="button" class="btn" id="prand">Random eligible draw</button> <button type="button" class="ghost" id="pclr">Clear</button></div>' +
      (scenario ? "<p>National bonus in this scenario: <b>" + moneyFull(scenario.nat.mean) + "</b> (" + fmtChg(chg(scenario.nat.mean, today)) + " versus today).</p>" : "<p class='muted'>" + (12 - state.pick.length) + " more state" + (12 - state.pick.length === 1 ? "" : "s") + " to pick.</p>") +
      "</div>" +
      '<div class="card" style="margin-top:14px"><div class="mh"><h3 style="margin:0">All states</h3>' + csvBtn(downloadName("rule-states"), csv) + "</div><div class='tw'><table><thead><tr>" + th("state", "State") + th("p", "Chance") + th("mem", "Members") + th("d27", "Bonus today") + th("c30", "Not picked") + th("adv", "If picked") + (scenario ? "<th>Your scenario</th>" : "") + "<th class='r'>4-star share</th></tr></thead><tbody>" +
      list.map(r => {
        const c30 = chg(r.d30, r.d27);
        const cad = r.adv ? chg(r.adv.mean, r.d27) : null;
        return "<tr class='click" + (r.st === state.ruleState ? " sel" : "") + "' data-rs='" + r.st + "'><td>" + esc(r.name) + (r.picked ? " <span class='pill'>Picked</span>" : "") + "<div class='muted'>" + (r.eligible ? "Group " + r.group : "Not eligible") + "</div></td><td>" + (r.eligible ? (100 * r.pick[0] / r.pick[1]).toFixed(1) + "%" : "—") + "</td><td class='r'>" + num(r.mem) + "</td><td class='r'>" + money(r.d27) + "</td><td class='r'>" + money(r.d30) + " <span class='" + clsChg(c30) + "'>" + fmtChg(c30) + "</span></td><td class='r'>" + (r.adv ? money(r.adv.mean) + " <span class='" + clsChg(cad) + "'>" + fmtChg(cad) + "</span><div class='muted'>" + money(r.adv.p5) + " – " + money(r.adv.p95) + "</div>" : "—") + "</td>" +
          (scenario ? "<td class='r'><b>" + money(r.sc) + "</b></td>" : "") + "<td class='r'>" + pct(r.m4) + " → " + pct(r.m4b) + "</td></tr>";
      }).join("") + "</tbody></table></div></div>" +
      parentSection(scenario) +
      '<div class="note" style="margin-top:14px"><b>What is uncertain.</b> Dollars scale in a straight line with the $' + BENCH.toLocaleString() + " benchmark: 10% higher benchmark, 10% higher dollars. County benchmarks and double-bonus counties are not modeled. The simulation’s middle 90% is the whisker on the national chart and the range in the “if picked” column. 2027 stars are held constant, so a real improvement or decline is not in these figures. MTM comprehensive-medication-review completion, the 15th proposed measure, is not in the 2027 files and is omitted. One cohort is scored per state; D-SNP and employer members are not separated. Employer members are included in the enrollment. The ADVaNCE rescaling weights C14 (blood sugar control) at 1; the proposed Star Rating weight for the same measure is 3. Both are stated in About.</div>";

    document.getElementById("rm").value = state.ruleMetric;
    document.getElementById("rm").addEventListener("change", e => { state.ruleMetric = e.target.value; render(false); });
    main.querySelectorAll("[data-sk]").forEach(t => t.addEventListener("click", () => {
      const k = t.dataset.sk;
      state.ruleSort = { k, d: state.ruleSort.k === k ? -state.ruleSort.d : (k === "state" ? 1 : -1) };
      render(false);
    }));
    main.querySelectorAll("tr[data-rs]").forEach(r => r.addEventListener("click", () => { state.ruleState = r.dataset.rs; render(false); }));
    main.querySelectorAll("[data-p]").forEach(b => b.addEventListener("click", () => {
      const s = b.dataset.p;
      const g = S.meta.groups.find(x => x[1].indexOf(s) >= 0);
      if (state.pick.indexOf(s) >= 0) state.pick = state.pick.filter(x => x !== s);
      else if (state.pick.filter(x => g[1].indexOf(x) >= 0).length < g[2]) state.pick.push(s);
      render(false);
    }));
    document.getElementById("prand").addEventListener("click", () => {
      state.pick = [];
      S.meta.groups.forEach(([, sts, k]) => {
        const a = sts.slice();
        for (let i = 0; i < k; i++) { const j = i + Math.floor(Math.random() * (a.length - i)); const t = a[i]; a[i] = a[j]; a[j] = t; state.pick.push(a[i]); }
      });
      render(false);
    });
    document.getElementById("pclr").addEventListener("click", () => { state.pick = []; render(false); });
    document.getElementById("simgo").addEventListener("click", () => runSim(main.querySelector("input[name=simseed]:checked").value === "new"));
    const map = main.querySelector("svg.map");
    bindMap(map, ab => {
      const s = S.states[ab];
      if (!s) return "";
      const a = advOf(ab);
      return "<b>" + esc(s.name) + "</b> · " + pickLabel(s) + "<br>Today " + money(s.d27) + "<br>Not picked " + money(s.d30) + " " + fmtChg(chg(s.d30, s.d27)) + (a ? "<br>If picked " + money(a.mean) + " (" + money(a.p5) + " – " + money(a.p95) + ")" : "");
    });
    map.addEventListener("click", e => { const p = e.target.closest("[data-a]"); if (p && S.states[p.dataset.a]) { state.ruleState = p.dataset.a; render(false); } });
    main.querySelectorAll("tr.prow").forEach(r => r.addEventListener("click", () => {
      const d = main.querySelector('tr[data-d="' + r.dataset.r + '"]');
      if (d) d.hidden = !d.hidden;
    }));
    bindCsv(main);
  }
  function barRow(label, value, change, color, width, p5, p95, today) {
    const whisker = p5 != null ? '<div class="whisker" style="left:' + (100 * p5 / today).toFixed(1) + "%;width:" + (100 * (p95 - p5) / today).toFixed(1) + '%"></div>' : "";
    return '<div class="sbar"><span>' + label + '</span><div class="track"><div class="fill" style="width:' + width + ";background:" + color + '"></div>' + whisker + '</div><b>' + money(value) + (change == null ? "" : " <span class='" + clsChg(change) + "'>" + fmtChg(change) + "</span>") + "</b></div>";
  }
  function histogram(nat) {
    const H = nat.hist || [];
    if (!H.length) return "";
    const hx = Math.max.apply(null, H.map(h => h[2]));
    const lo = H[0][0], hi = H[H.length - 1][1], W = 520, HH = 120;
    const X = v => 16 + (W - 32) * (v - lo) / (hi - lo);
    let svg = '<svg viewBox="0 0 ' + W + " " + (HH + 28) + '" role="img" aria-label="Distribution of the national bonus">';
    H.forEach(([a, b, n]) => {
      const h = (HH - 24) * n / hx;
      svg += '<rect x="' + (X(a) + 1) + '" y="' + (HH - h) + '" width="' + Math.max(1, X(b) - X(a) - 2) + '" height="' + h + '" fill="#3d746c"><title>' + money(a) + "–" + money(b) + ": " + n + " draws</title></rect>";
    });
    svg += '<line x1="' + X(nat.mean) + '" x2="' + X(nat.mean) + '" y1="8" y2="' + HH + '" stroke="#1c2430" stroke-width="2"/>';
    svg += '<text x="' + (X(nat.mean) + 4) + '" y="14" font-size="11">Average ' + money(nat.mean) + "</text></svg>";
    return svg;
  }
  function nationalQuality() {
    let mem = 0, m4 = 0, m45 = 0, m4b = 0, m45b = 0, c4 = 0, c4b = 0;
    local.forEach(c => {
      const w = c.mem || 0;
      mem += w;
      if (c.ov27 >= 4) { m4 += w; c4++; }
      if (c.ov27 >= 4.5) m45 += w;
      const r = c.fit && c.fit.y30 && c.fit.y30.rating;
      if (r != null && r >= 4) { m4b += w; c4b++; }
      if (r != null && r >= 4.5) m45b += w;
    });
    return { mem, m4: mem ? m4 / mem : null, m45: mem ? m45 / mem : null, m4b: mem ? m4b / mem : null, m45b: mem ? m45b / mem : null, c4, c4b, n: local.length };
  }
  function parentSection(scenario) {
    const ab = state.ruleState;
    const st = S.states[ab];
    if (!st) return "";
    const rows = S.units.filter(u => u.st === ab).slice().sort((a, b) => b.mem - a.mem);
    const here = scenario && state.pick.indexOf(ab) >= 0;
    const csv = [["Parent", "Contracts", "Members", "Stars today", "Stars 2030", "Bonus today", "Bonus 2030", "ADVaNCE average dollars", "ADVaNCE points", "Diamond", "Eligible"]];
    let t27 = 0, t30 = 0, tA = 0;
    const body = rows.map((u, ix) => {
      const base = unitSim(u);
      let s = base;
      if (here && scenario) {
        const i = S.simdata.units.findIndex(x => S.simdata.parents[x[0]] === u.parent && x[1] === ab);
        s = i >= 0 ? (scenario.units[i] || scenario.units[String(i)] || null) : null;
      }
      t27 += u.d27; t30 += u.d30;
      const adv = s ? s[5] : null;
      if (adv != null) tA += adv;
      csv.push([u.parent, u.ids.join(" "), u.mem, u.s27, u.s30, u.d27, u.d30, adv == null ? "" : Math.round(adv), s ? s[1] : "", s && s[10] != null ? s[10] : "", u.elig ? "yes" : "no"]);
      const low = !u.elig;
      return '<tr class="prow click" data-r="' + ix + '"><td><b>' + esc(u.parent) + "</b><div class='muted'>" + u.ids.map(id => "<a href='#/contract/" + id + "'>" + id + "</a>").join(", ") + "</div></td><td class='r'>" + num(u.mem) + "</td><td class='r'>" + u.s27.toFixed(2) + " → " + u.s30.toFixed(2) + "</td><td class='r'>" + (s && s[10] != null ? s[10].toFixed(2) : "—") + "</td><td class='r'>" + money(u.d27) + "</td><td class='r'>" + money(u.d30) + " <span class='" + clsChg(u.d30 - u.d27) + "'>" + fmtChg(chg(u.d30, u.d27)) + "</span></td><td class='r'>" + (adv == null ? "—" : "<b>" + money(adv) + "</b>") + "</td></tr>" +
        '<tr data-d="' + ix + '" hidden><td colspan="7"><div class="facts"><span>Points today / 2030 / ADVaNCE <b>' + u.q27.toFixed(2) + " / " + u.q30.toFixed(2) + " / " + (s ? s[1].toFixed(2) : "—") + "</b></span><span>Rebate <b>" + u.r27 + "% / " + u.r30 + "% / " + (s ? Math.round(s[4]) + "%" : "—") + "</b></span><span>Rank <b>" + (s && s[8] != null ? s[8] + "–" + s[9] : "—") + "</b></span>" + (s && s[6] != null ? "<span>ADVaNCE dollars, 5th–95th <b>" + money(s[6]) + " – " + money(s[7]) + "</b></span>" : "") + "</div>" +
        (low ? "<p class='muted'>Fixed +3.5 points and a 65% rebate. That applies when the parent has fewer than 500 members in the state, or fewer than 6 of the 12 non-improvement ADVaNCE measures.</p>" : "") + "</td></tr>";
    }).join("");
    const a = advOf(ab);
    return "<h2>Parent organizations in " + esc(st.name) + "</h2>" +
      '<div class="kpis"><div class="kpi"><span class="muted">Bonus today</span><b>' + moneyFull(st.d27) + "</b><span class='muted'>" + st.parents + " parents · " + num(st.mem) + " members</span></div>" +
      '<div class="kpi"><span class="muted">2030 projection, not picked</span><b>' + moneyFull(st.d30) + "</b><span class='" + clsChg(chg(st.d30, st.d27)) + "'>" + fmtChg(chg(st.d30, st.d27)) + "</span></div>" +
      '<div class="kpi"><span class="muted">If picked, simulation average</span><b>' + (a ? moneyFull(a.mean) : "—") + "</b><span class='muted'>" + (a ? money(a.p5) + " – " + money(a.p95) : "Not eligible") + "</span></div>" +
      '<div class="kpi"><span class="muted">Chance picked</span><b>' + (st.eligible ? (100 * st.pick[0] / st.pick[1]).toFixed(1) + "%" : "—") + "</b><span class='muted'>" + pickLabel(st) + "</span></div></div>" +
      '<div class="card" style="margin-top:12px"><div class="mh"><h3 style="margin:0">Select a row for the range</h3>' + csvBtn(downloadName("rule-" + ab), csv) + "</div><div class='tw'><table><thead><tr><th>Parent</th><th class='r'>Members</th><th class='r'>Stars today → 2030</th><th class='r'>Diamond</th><th class='r'>Bonus today</th><th class='r'>2030 Stars</th><th class='r'>" + (here ? "Your scenario" : "If picked, average") + "</th></tr></thead><tbody>" + body +
      "</tbody><tfoot><tr><td><b>All parents</b></td><td class='r'><b>" + num(st.mem) + "</b></td><td></td><td></td><td class='r'><b>" + money(t27) + "</b></td><td class='r'><b>" + money(t30) + "</b></td><td class='r'><b>" + (st.eligible ? money(tA) : "—") + "</b></td></tr></tfoot></table></div></div>";
  }

  function runSim(fresh) {
    if (state.simBusy) return;
    state.simBusy = true;
    const seed = fresh ? (1 + Math.floor(Math.random() * 2e9)) : 2026;
    const stat = document.getElementById("simstat");
    const prog = document.getElementById("prog");
    if (prog) prog.hidden = false;
    const done = res => {
      state.simRun = res;
      state.simBusy = false;
      state.simLabel = fresh ? "Your draw: 10,000 simulations, seed " + seed : "Re-run of the published seed (2026)";
      render(false);
    };
    const tick = f => {
      const bar = prog && prog.firstElementChild;
      if (bar) bar.style.width = (100 * f).toFixed(0) + "%";
      if (stat) stat.textContent = "Running… " + Math.round(100 * f) + "%";
    };
    try {
      const src = SIMULATE.toString() + ";self.onmessage=e=>{const r=SIMULATE(e.data.SD,e.data.N,e.data.seed,(d,n)=>self.postMessage({p:d/n}));self.postMessage({done:r})};";
      const worker = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
      worker.onmessage = e => { if (e.data.done) { worker.terminate(); done(e.data.done); } else tick(e.data.p); };
      worker.onerror = () => { worker.terminate(); fallback(); };
      worker.postMessage({ SD: S.simdata, N: 10000, seed });
    } catch (err) { fallback(); }
    function fallback() {
      if (stat) stat.textContent = "Running in the page. This browser blocked a background worker, so the page will pause for a few seconds.";
      setTimeout(() => done(SIMULATE(S.simdata, 10000, seed)), 60);
    }
  }

  function prettyDate(d) {
    const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return String(d).replace(/(\d{4})-(\d{2})-(\d{2})/g, (_, y, mo, da) => months[+mo - 1] + " " + (+da) + ", " + y);
  }
  function renderAbout() {
    const n = S.meta.counts;
    const excludedCsv = [["Contract", "Name", "Parent", "Type", "Scope", "Reason", "Oct enrollment", "County members"]];
    S.excluded.forEach(c => excludedCsv.push([c.id, c.name, c.parent, c.orgType, c.scope, c.reason, c.enr, c.mem]));
    const four = S.meta.previouslyUnlistedLocal.map(id => byId[id]).filter(Boolean);
    main.innerHTML =
      "<h1>About this desk</h1>" +
      "<p class='lede'>Stars Desk is a static workbook for Medicare Advantage Star Ratings. It opens in a browser with no login and no server. Every number is calculated from public CMS files or labeled as a projection. Nothing here is an official CMS rating except the 2026 and 2027 stars CMS published.</p>" +
      "<h2>What is included</h2>" +
      '<div class="card"><div class="kpis"><div class="kpi"><span class="muted">Rows in the 2027 summary</span><b>' + n.summaryRows + "</b></div><div class='kpi'><span class='muted'>With a 2027 overall rating</span><b>" + n.overallRated + "</b></div><div class='kpi'><span class='muted'>Local MA, the default</span><b>" + n.localRated + "</b></div><div class='kpi'><span class='muted'>No overall rating</span><b>" + n.excluded + "</b></div></div>" +
      "<ul><li><b>Local MA (" + n.localRated + ").</b> Local CCP contracts — HMO, HMO-POS, and local PPO — with a numeric 2027 overall rating. This is the default on the atlas and the only set in the bonus totals and the ADVaNCE simulation. An earlier public tally of the same files listed 486. The four it left out are " + four.map(c => "<a href='#/contract/" + c.id + "'>" + c.id + "</a> (" + esc(c.name) + ", " + esc(c.parent) + ", " + stars(c.ov27) + ")").join("; ") + ".</li>" +
      "<li><b>Regional PPO (" + n.regionalRated + ") and PFFS (" + n.pffsRated + ").</b> They have overall ratings and are Medicare Advantage. Search, the directory, contract pages, and the “All rated” map include them. Their illustrative dollars are not added into the state totals, so those totals stay comparable to a local-MA baseline.</li>" +
      "<li><b>1876 cost plans (" + n.costRated + ").</b> CMS rated them. They are not paid the MA quality bonus. Ratings and enrollment are shown; dollars are not.</li>" +
      "<li><b>No overall rating (" + n.excluded + ").</b> Prescription drug plans, Medicare savings accounts, the employer PDP, and MA contracts CMS marked not applicable or not enough data. Each one is listed below with the reason. None is dropped silently.</li></ul>" +
      "<p>Switching the atlas to “All rated” puts the " + (n.overallRated - n.localRated) + " non-local rated contracts on the map. The rule page does not, and it says so.</p></div>" +
      "<h2>Contracts with no 2027 overall rating</h2>" +
      '<div class="card"><div class="mh"><h3 style="margin:0">' + n.excluded + " contracts outside the rated set</h3>" + csvBtn(downloadName("excluded"), excludedCsv) + "</div><div class='tw' style='max-height:360px'><table><thead><tr><th>Contract</th><th>Organization</th><th>Type</th><th>Reason</th></tr></thead><tbody>" +
      S.excluded.map(c => "<tr><td>" + esc(c.id) + "</td><td>" + esc(c.name) + "<div class='muted'>" + esc(c.parent) + "</div></td><td>" + esc(c.orgType) + "</td><td>" + esc(c.reason) + "</td></tr>").join("") +
      "</tbody></table></div></div>" +
      "<h2>New York, before and after the four contracts</h2>" +
      "<p class='lede'>Leaving out MVP Health Plan and Independent Health changes the New York average, because both organizations have tens of thousands of members there. County enrollment is the October 2026 file. Stars are the published 2027 overall ratings. Dollars are the illustrative bonus at $" + BENCH.toLocaleString() + " per member per month.</p>" +
      nyReconcile() +
      "<h2>How a number is calculated</h2>" +
      methodology() +
      "<h2>Sources</h2><ul class='src'>" + S.meta.sources.map(s => "<li><b>" + esc(s.title) + "</b> — " + esc(prettyDate(s.date)) + ". <a href='" + esc(s.url) + "'>" + esc(s.url) + "</a><div class='muted'>" + s.files.map(esc).join("; ") + "</div></li>").join("") +
      "<li><b>Map outlines.</b> " + esc(S.meta.mapNote) + "</li></ul>" +
      "<h2>Limits</h2><ul>" +
      "<li>2029 and 2030 figures are projections. They are not Star Ratings CMS has published.</li>" +
      "<li>The reward-factor model matches the published 2027 overall for " + n.modelExact + " of " + n.modelPeers + " local contracts and is within half a star for " + n.modelWithinHalf + ". The rest differ by the categorical adjustment and other CMS adjustments. Overall FAC is the published category. It is not a star bump, and this tool does not invent one. The map and today’s bonus use the published overall, not the model.</li>" +
      "<li>Two local contracts, H3536 and H7389, have published measure stars and no county enrollment in cells larger than 10. They sit in the reward-factor peer group. An earlier extract left their measure rows blank. Including the published stars moves three modeled half-star ratings (H1609, H3443, and H8768). It does not change published overalls or the bonus dollars, which were checked parent by parent.</li>" +
      "<li>Adding the four contracts also moves the reward-factor cutoffs. Published 2027 stars do not change. A few modeled 2027 or 2029 half-stars can, because the reward factor is relative to other contracts. Modeled 2030 ratings, which have no reward factor, did not move for the contracts that were already in the tally.</li>" +
      "<li>Plan-county cells of 10 or fewer members, including zero, are published as *. This file has " + S.meta.suppressedCells.toLocaleString() + " such cells on rated contracts, mostly out-of-area residences. The map omits them. Where the October contract report publishes a total, it is at or above the published county sum, and that difference — not 10 times the cell count — is how many people the starred cells hold. H3536 and H7389 have neither a contract-report total nor a county cell above 10.</li>" +
      "<li>Service-area counties marked employer-only are not treated as places the plan is sold to individual members. Enrollment still includes employer-group members, wherever they live.</li>" +
      "<li>FIPS 12025 is read as Miami-Dade (12086) and FIPS 56081 as Teton County (56039), so a legacy code is not dropped or double-counted. Neither code appears in the October 2026 enrollment file; the alias is there for the service area and for older files.</li>" +
      "<li>The national bonus is the sum of the parent-state rows. An earlier file’s national headline was $4 (today) and $2 (2030) below the sum of its own rows. This desk uses the sum. Draw-by-draw, the simulation matches that earlier file once the $2 constant is set aside; New York matches exactly, including the 5th and 95th percentiles.</li>" +
      "<li>Bonus dollars use one benchmark everywhere. They are not the county benchmark CMS will actually pay, and they do not model double-bonus counties or the difference between the rebate and the quality bonus.</li>" +
      "</ul>";
    bindCsv(main);
  }
  function nyReconcile() {
    const before = nySlice(local.filter(c => S.meta.previouslyUnlistedLocal.indexOf(c.id) < 0));
    const after = nySlice(local);
    const row = (label, a, b) => "<tr><td>" + label + "</td><td class='r'>" + a + "</td><td class='r'>" + b + "</td></tr>";
    return '<div class="card tw"><table><thead><tr><th>New York</th><th class="r">Without the four</th><th class="r">With the four</th></tr></thead><tbody>' +
      row("Members in published county cells", num(before.mem), num(after.mem)) +
      row("Contracts with members", before.n, after.n) +
      row("Member-weighted 2027 stars", before.wavg.toFixed(3), after.wavg.toFixed(3)) +
      row("Each plan once", before.un.toFixed(3), after.un.toFixed(3)) +
      row("Share of members in 4-star plans", pct1(before.s4), pct1(after.s4)) +
      row("Share of members in 4.5-star plans", pct1(before.s45), pct1(after.s45)) +
      row("Illustrative bonus today", moneyFull(S.states.NY.d27 - bonusOf(fourIds())), moneyFull(S.states.NY.d27)) +
      "</tbody></table><p class='muted'>The “without” bonus subtracts the parent-state dollars of MVP Health Care and Independent Health in New York from the corrected total. The published before-figure is $734.6 million; the state file that summed the same rows was $1 lower, because one rounded dollar landed differently. This desk’s row sum is $734,641,980 before and $771,088,740 after.</p></div>";
  }
  function fourIds() { return S.meta.previouslyUnlistedLocal; }
  function bonusOf() {
    let d = 0;
    S.units.forEach(u => {
      if (u.st === "NY" && (u.parent.indexOf("MVP Health Care") === 0 || u.parent.indexOf("Independent Health") === 0)) d += u.d27;
    });
    return d;
  }
  function nySlice(list) {
    const rows = list.filter(c => (c.st.NY || 0) > 0 && c.ov27 != null);
    const mem = rows.reduce((t, c) => t + c.st.NY, 0);
    return {
      n: rows.length, mem,
      wavg: mem ? rows.reduce((t, c) => t + c.ov27 * c.st.NY, 0) / mem : null,
      un: rows.length ? rows.reduce((t, c) => t + c.ov27, 0) / rows.length : null,
      s4: mem ? rows.reduce((t, c) => t + (c.ov27 >= 4 ? c.st.NY : 0), 0) / mem : null,
      s45: mem ? rows.reduce((t, c) => t + (c.ov27 >= 4.5 ? c.st.NY : 0), 0) / mem : null
    };
  }
  function methodology() {
    const th = S.meta.thresholds;
    return '<div class="card">' +
      "<h3>Enrollment</h3><p>County maps and bonus dollars use the October 2026 Monthly Enrollment by Contract/Plan/State/County file. A cell printed as * means 10 or fewer members, including zero, and is not imputed. Most starred cells are out-of-area residences and are empty. The October contract report is the total that includes them; its difference from the published county sum is the member count those cells actually hold. November 2026 is shown as a second contract total and as state totals, not as a second map, because the ratings are the October vintage. Both totals are labeled.</p>" +
      "<h3>Atlas average</h3><div class='formula'>Member-weighted value = Σ (contract score × members in the state or county) / Σ members.<br>Each-plan-once = the unweighted mean of contracts that have members there and a score.</div><p>Overall and the five analyst domains use fixed star bins: 3.00 or less, then 3.01–3.50, 3.51–3.75, 3.76–4.00, 4.01–4.25, 4.26–4.50, and above 4.50. Individual measures use that measure’s 2027 cut points. A domain score is the simple average of the contract’s measure stars in the group, then averaged across contracts. Official CMS domain stars (HD1–HD5 and DD1–DD4) are shown on the contract page and are not the same grouping.</p>" +
      "<h3>Cut points</h3><p>The number stored for each star is the score at which that star begins: the lower bound when higher is better, and the upper bound when lower is better (readmissions, complaints, disenrollment, concurrent opioid-benzodiazepine use, and polypharmacy). Display cuts come from the CMS cut-point tables. A CAHPS star can sit off the numeric cut, because CMS also uses significance and reliability. The band on the contract page shows the rate; the star next to it is the star CMS published.</p>" +
      "<h3>Overall model</h3><p>For a set of measures with weights w and stars s, using only measures the contract has:</p>" +
      "<div class='formula'>mean = Σ (w × s) / Σ w<br>variance = (Σ (w × s²) / Σ w − mean²) × n / (n − 1)<br>At least five measures are required.</div>" +
      "<p>The reward factor compares that mean and variance with the other local MA contracts. On the current " + S.meta.counts.localRated + "-contract fit, the with-improvement cutoffs are: 65th percentile of means " + th.y27.w.p65 + ", 85th " + th.y27.w.p85 + ", 30th percentile of variance " + th.y27.w.p30 + ", 70th " + th.y27.w.p70 + ".</p>" +
      "<div class='formula'>+0.4 if mean ≥ 85th and variance &lt; 30th<br>+0.3 if mean ≥ 85th and variance &lt; 70th<br>+0.2 if mean ≥ 65th and variance &lt; 30th<br>+0.1 if mean ≥ 65th and variance &lt; 70th<br>otherwise 0</div>" +
      "<div class='formula'>score = mean + reward factor<br>rating = nearest half star</div>" +
      "<p>The same calculation is done without the two quality-improvement measures (C29 and D04). If that rating is at least 4.0 (4.5 under the 2030 proposal) and higher, it is the one that counts. That is hold harmless.</p>" +
      "<p><b>2029 projection.</b> Measures leaving in 2028 or 2029 are removed (statin therapy for cardiovascular disease, both call-center measures, SNP care management, several CAHPS and appeals measures, complaints, disenrollment, and price accuracy). Depression screening enters at weight 1, assumed 3 stars. The reward factor remains. Changing the assumption to 1 star or 5 stars, for the whole industry or for one contract, is on each contract page.</p>" +
      "<p><b>2030 projection.</b> Fourteen measures, weights " + Object.entries(S.meta.weights.y30).map(([k, w]) => k + "×" + w).join(", ") + ". No reward factor. Hold harmless only at 4.5 or higher. MTM CMR is the missing 15th measure.</p>" +
      "<h3>Illustrative bonus</h3><div class='formula'>For each contract, points = 5 if overall ≥ 4, else 0.<br>Parent-state points = member-weighted average of those points, rounded to two decimals (a .xx5 rounds up).<br>Dollars = members × 12 × $" + BENCH.toLocaleString() + " × points / 100, rounded to the nearest dollar. An exact half dollar rounds to the even dollar.</div>" +
      "<p>Rebate share, which is not a dollar in this tool: 70% at 4.5 or higher, 65% at 3.5 or higher, 50% below.</p>" +
      "<h3>ADVaNCE simulation</h3><p>Each draw picks 2 states from groups 1–5 and 1 from groups 6–7, using a fixed random generator so seed 2026 repeats. Inside the picked states, each of 14 measures is winsorized at a Tukey fence (3 × IQR) among eligible parent organizations, scaled from 0 to 100, flipped if lower is better, and averaged with the simulation weights. C14’s simulation weight is 1, not the Star Rating weight of 3. A Diamond score stretches the eligible overalls between the 1st and 99th percentiles onto 1.0–5.0.</p>" +
      "<p>Within a state, three or more eligible organizations are spread from 0 to 5 points and from a 50% to a 70% rebate. Two organizations split or tie depending on how close their Diamonds are. One organization gets 5 points if it is at or above the national eligible average, otherwise 0. An organization is not Diamond-scored when it has fewer than 500 members in the state or fewer than 6 of the 12 non-improvement measures; it then gets +3.5 points and a 65% rebate. The national total starts from the 2030 Star Rating bonus and replaces it, in the picked states only, with the ADVaNCE payment.</p>" +
      "<p>The generator is: start from the seed; repeatedly add a fixed constant, mix the bits, and emit a fraction between 0 and 1. Ten thousand draws with seed 2026 are what the page shows. The About text of an earlier workbook said 5,000 draws; the numbers that workbook published match 10,000 draws at seed 2026, which is what this page reproduces.</p>" +
      "<h3>Opportunity and rankings</h3><p>A measure’s opportunity is (5 − the star position of the member-weighted median) + the width, in stars, of the 10th-to-90th percentile of members. Both use that measure’s own cut points, so a rate halfway between the 3-star and 4-star cuts counts as 3.5 stars. States are ranked when at least 3 contracts are rated; counties when at least 3 are rated, or 2 if a state is selected. County plan lists show contracts with 500 or more members in the county. Smaller contracts stay in the download.</p>" +
      "</div>";
  }

  function buildHash() {
    const q = new URLSearchParams();
    if (state.view === "atlas") {
      if (state.focus) q.set("state", state.focus);
      if (state.county) q.set("county", state.county);
      if (state.measure !== "OV") q.set("measure", state.measure);
      if (state.weight !== "members") q.set("weight", state.weight);
      if (state.scope !== "local") q.set("scope", state.scope);
      if (state.lens !== "clin") q.set("lens", state.lens);
      return "#/atlas" + (q.toString() ? "?" + q.toString() : "");
    }
    if (state.view === "contract") {
      if (state.contract) {
        if (state.openMeasure) q.set("measure", state.openMeasure);
        if (state.set !== "27") q.set("set", state.set);
      }
      return "#/contract" + (state.contract ? "/" + state.contract : "") + (q.toString() ? "?" + q.toString() : "");
    }
    if (state.view === "compare") {
      if (state.compareKind === "parents" && state.compareParents.length) q.set("parents", state.compareParents.join("|"));
      else if (state.compareIds.length) q.set("ids", state.compareIds.join(","));
      return "#/compare" + (q.toString() ? "?" + q.toString() : "");
    }
    if (state.view === "rule") {
      if (state.ruleState) q.set("state", state.ruleState);
      if (state.ruleMetric !== "p30") q.set("metric", state.ruleMetric);
      return "#/rule" + (q.toString() ? "?" + q.toString() : "");
    }
    if (state.view === "directory") {
      if (state.dirQ) q.set("q", state.dirQ);
      if (state.dirScope !== "all") q.set("scope", state.dirScope);
      if (state.dirState) q.set("state", state.dirState);
      return "#/directory" + (q.toString() ? "?" + q.toString() : "");
    }
    return "#/about";
  }
  function readHash() {
    const raw = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
    const bits = raw.split("?");
    const path = bits[0].split("/").filter(Boolean);
    const q = new URLSearchParams(bits[1] || "");
    const view = path[0] || "atlas";
    state.view = ["atlas", "directory", "contract", "compare", "rule", "about"].indexOf(view) >= 0 ? view : "atlas";
    if (state.view === "atlas") {
      state.focus = q.get("state") || "";
      state.county = q.get("county") || "";
      state.measure = q.get("measure") || "OV";
      state.weight = q.get("weight") === "equal" ? "equal" : "members";
      state.scope = q.get("scope") === "all" ? "all" : "local";
      state.lens = q.get("lens") === "exp" ? "exp" : "clin";
    } else if (state.view === "contract") {
      state.contract = path[1] && byId[path[1]] ? path[1] : "";
      if (q.get("measure")) state.openMeasure = q.get("measure");
      if (q.get("set")) state.set = q.get("set");
    } else if (state.view === "compare") {
      if (q.get("parents")) {
        state.compareKind = "parents";
        state.compareParents = q.get("parents").split("|").filter(Boolean).slice(0, 5);
      }
      if (q.get("ids")) {
        state.compareKind = "contracts";
        state.compareIds = q.get("ids").split(",").map(s => s.trim()).filter(id => byId[id]).slice(0, 5);
      }
    } else if (state.view === "rule") {
      const st = (q.get("state") || path[1] || "").toUpperCase();
      if (S.states[st]) state.ruleState = st;
      if (RULE_METRICS[q.get("metric")]) state.ruleMetric = q.get("metric");
    } else if (state.view === "directory") {
      state.dirQ = q.get("q") || "";
      state.dirScope = q.get("scope") || "all";
      state.dirState = q.get("state") || "";
    }
  }
  let lastPlace = "";
  function render(push) {
    csvN = 0;
    tip.hidden = true;
    document.querySelectorAll(".tabs a").forEach(a => a.classList.toggle("on", a.dataset.view === state.view));
    const titles = { atlas: "Atlas", directory: "Directory", contract: state.contract || "Contract", compare: "Compare", rule: "2030 rule", about: "About" };
    document.title = titles[state.view] + " — Stars Desk";
    if (state.view === "atlas") renderAtlas();
    else if (state.view === "directory") renderDirectory();
    else if (state.view === "contract") renderContract();
    else if (state.view === "compare") renderCompare();
    else if (state.view === "rule") renderRule();
    else renderAbout();
    const url = buildHash();
    if (location.hash !== url) {
      if (push) history.pushState(null, "", url);
      else history.replaceState(null, "", url);
    }
    main.querySelectorAll("[data-open]").forEach(row => row.addEventListener("click", () => {
      state.openMeasure = row.dataset.open;
      state.view = "contract";
      render(true);
    }));
    const place = state.view + "|" + state.contract + "|" + state.focus + "|" + state.county + "|" + state.ruleState;
    if (place !== lastPlace) {
      const drill = state.view === "atlas" && state.county ? document.getElementById("cdrill") : null;
      if (drill) drill.scrollIntoView({ block: "start" });
      else window.scrollTo(0, 0);
      lastPlace = place;
    }
  }

  const qInput = document.getElementById("q");
  const qList = document.getElementById("qlist");
  let qActive = 0;
  function searchHits(q) {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return contracts.filter(c => (c.id + " " + c.name + " " + c.parent + " " + c.legal).toLowerCase().indexOf(s) >= 0).slice(0, 20);
  }
  function showSearch() {
    const hits = searchHits(qInput.value);
    qActive = 0;
    qList.innerHTML = hits.map((c, i) => '<li role="option" data-id="' + c.id + '" class="' + (i ? "" : "act") + '"><b>' + c.id + "</b><span>" + esc(c.name) + "<br><small>" + esc(c.parent) + "</small></span><small>" + stars(c.ov27) + "</small></li>").join("") || (qInput.value.trim() ? '<li class="muted">No matching contract</li>' : "");
    qList.hidden = !qInput.value.trim();
    qInput.setAttribute("aria-expanded", qList.hidden ? "false" : "true");
  }
  qInput.addEventListener("input", showSearch);
  qInput.addEventListener("focus", showSearch);
  qInput.addEventListener("blur", () => setTimeout(() => { qList.hidden = true; }, 150));
  qInput.addEventListener("keydown", e => {
    const items = [...qList.querySelectorAll("[data-id]")];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      qActive = Math.max(0, Math.min(items.length - 1, qActive + (e.key === "ArrowDown" ? 1 : -1)));
      items.forEach((el, i) => el.classList.toggle("act", i === qActive));
    } else if (e.key === "Enter" && items[qActive]) {
      e.preventDefault();
      openContract(items[qActive].dataset.id);
    } else if (e.key === "Escape") qList.hidden = true;
  });
  qList.addEventListener("mousedown", e => {
    const li = e.target.closest("[data-id]");
    if (li) { e.preventDefault(); openContract(li.dataset.id); }
  });
  function openContract(id) {
    qList.hidden = true;
    qInput.value = "";
    state.contract = id;
    state.openMeasure = "";
    state.view = "contract";
    render(true);
    window.scrollTo(0, 0);
  }
  document.addEventListener("keydown", e => {
    if (e.key === "/" && document.activeElement && document.activeElement.tagName !== "INPUT" && document.activeElement.tagName !== "TEXTAREA") {
      e.preventDefault();
      qInput.focus();
    }
  });
  document.getElementById("copylink").addEventListener("click", async () => {
    const url = location.href;
    try { await navigator.clipboard.writeText(url); document.getElementById("copylink").textContent = "Copied"; }
    catch (err) { document.getElementById("copylink").textContent = "Copy the address bar"; }
    setTimeout(() => { document.getElementById("copylink").textContent = "Copy link"; }, 1600);
  });
  window.addEventListener("hashchange", () => { readHash(); render(false); });
  document.querySelectorAll(".tabs a").forEach(a => a.addEventListener("click", e => {
    e.preventDefault();
    state.view = a.dataset.view;
    render(true);
  }));

  readHash();
  if (!location.hash) history.replaceState(null, "", "#/atlas");
  render(false);
})();

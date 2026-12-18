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
  const local = contracts.filter(c => c.scope === "local" || c.scope === "pffs");
  const PRE = {};
  Object.values(S.states).forEach(s => { PRE[s.pre] = s.st; });
  const byFips = {};
  contracts.forEach(c => (c.fips || []).forEach(f => { (byFips[f] = byFips[f] || []).push(c.id); }));
  const unitBy = {};
  S.units.forEach(u => { unitBy[u.parent.trim() + "|" + u.st] = u; });
  const CAI_MAPD = (S.meta && S.meta.caiTable12) || { "1": -0.069659, "2": -0.036054, "3": -0.010250, "4": 0.008676, "5": 0.042618, "6": 0.075637, "7": 0.108248 };
  const BENCH = (window.RATES && window.RATES.meta && window.RATES.meta.natB0) ? Math.round(window.RATES.meta.natB0) : S.meta.benchmark;
  const BM = BENCH * 12 / 100;

  // ---- ADVaNCE MA Diamond data (data/diamond.js) ----
  const DM = window.DIAMOND || null;
  const DU = DM ? DM.units : [];
  const DSD = DM ? DM.simdata : S.simdata;
  const DREST = DM ? DM.rest : {};
  const DCON = DM ? DM.contracts : {};
  const COH = { G: "General Enrollment", D: "D-SNP" };
  const dByPS = {};
  DU.forEach(u => { const k = u.parent.trim() + "|" + u.st; (dByPS[k] = dByPS[k] || []).push(u); });
  const DPI = {};
  DSD.parents.forEach((p, i) => { DPI[p.trim()] = i; });
  const ELIG_STATES = Object.values(S.states).filter(s => s.eligible).map(s => s.st).sort();

  // ---- Rebate estimate (data/rates.js: CMS CY2027 MA Rate Book county benchmarks) ----
  const RT = window.RATES || null;
  const RTC = RT ? RT.c : {};
  const BID_DEF = RT ? RT.meta.bidDefault : 77;
  const BID_MIN = 70, BID_MAX = 110;
  const localByParent = {};
  local.forEach(c => { const p = c.parent.trim(); (localByParent[p] = localByParent[p] || []).push(c); });
  function rtOf(id, ab) { const x = RTC[id]; return x && x[ab] ? x[ab] : null; }
  function halfStar(x) { return Math.min(5, Math.max(1, Math.floor(x * 2 + 0.5) / 2)); }
  function y30FitFor(c, mtmMode) {
    const base = c && c.fit && c.fit.y30;
    if (!base) return null;
    if (!mtmMode || mtmMode === "omit") return base;
    const mtmStar = Number(mtmMode);
    let numA = 0, denA = 0, nA = 0, numN = 0, denN = 0;
    measures.forEach(m => {
      if (!m.w30) return;
      const v = c.m27 && c.m27[m.key];
      if (!v || v[1] == null) return;
      numA += v[1] * m.w30; denA += m.w30; nA++;
      if (m.code !== "C29" && m.code !== "D04") { numN += v[1] * m.w30; denN += m.w30; }
    });
    numA += mtmStar; denA += 1; nA++;
    numN += mtmStar; denN += 1;
    const cai = base.cai != null ? base.cai : (CAI_MAPD[String(c.fac || "")] || 0);
    const meanA = numA / denA;
    const meanN = denN ? numN / denN : meanA;
    const sA = meanA + cai, sN = meanN + cai;
    const held = halfStar(sN) >= 4.5 && sN > sA;
    const sF = held ? sN : sA;
    return { rating: halfStar(sF), score: +sF.toFixed(4), mean: +meanA.toFixed(4), rf: 0, cai, n: nA, held };
  }
  function r30Of(c) { const f = y30FitFor(c, state.mtm); return f ? f.rating : null; }
  // r = [members, b0, b35, b5, curve[11]] from CMS CY2027 Risk2027.csv (county-capped before enrollment weighting)
  function bStars(r, s) { return s == null ? r[2] : s >= 4 ? r[3] : r[1]; }
  function bAdv(r, p) {
    const curve = r[4];
    if (!Array.isArray(curve) || !curve.length) return r[1];
    const clamped = Math.max(0, Math.min(5, p));
    const pos = clamped * 2;
    const lo = Math.floor(pos), hi = Math.min(curve.length - 1, lo + 1);
    return lo === hi ? curve[lo] : curve[lo] + (curve[hi] - curve[lo]) * (pos - lo);
  }
  function bonusPM(c, ab, s) {
    const r = rtOf(c.id, ab);
    if (!r) return s == null ? 0 : s >= 4 ? BENCH * 0.05 : 0;
    return Math.max(0, bStars(r, s) - r[1]);
  }
  function bonusAdvPM(c, ab, pairs) {
    const r = rtOf(c.id, ab);
    if (!r) return 0;
    let t = 0, n = 0;
    pairs.forEach(([p, , k]) => { t += k * Math.max(0, bAdv(r, p) - r[1]); n += k; });
    return n ? t / n : 0;
  }
  function cBonus(c, yr) {
    const s = yr === 30 ? r30Of(c) : yr === 26 ? c.ov26 : c.ov27;
    let t = 0;
    Object.entries(c.st || {}).forEach(([ab, n]) => { if (n > 0) t += n * 12 * bonusPM(c, ab, s); });
    return t;
  }
  function rbStars(s) { return s == null ? 65 : rebateOf(s); }
  function bidPM(c, r) { return state.bidRatio / 100 * bStars(r, c.ov27); }
  function rebPM(c, ab, yr) {
    const r = rtOf(c.id, ab);
    if (!r) return 0;
    const s = yr === 30 ? r30Of(c) : yr === 26 ? c.ov26 : c.ov27;
    return rbStars(s) / 100 * Math.max(0, bStars(r, s) - bidPM(c, r));
  }
  function rebAdvPM(c, ab, pairs) {
    const r = rtOf(c.id, ab);
    if (!r) return 0;
    const bid = bidPM(c, r);
    let t = 0, n = 0;
    pairs.forEach(([p, rb, k]) => { t += k * rb / 100 * Math.max(0, bAdv(r, p) - bid); n += k; });
    return n ? t / n : 0;
  }
  function cReb(c, yr) { let t = 0; Object.entries(c.st || {}).forEach(([ab, n]) => { if (n > 0) t += n * 12 * rebPM(c, ab, yr); }); return t; }
  function unitPieces(u) {
    return u.ids.map(([id, n, , unr]) => [byId[id] || { id, ov27: null, ov26: null, fit: null, unrated: !!unr }, n]);
  }
  function unitReb(u, yr) { let t = 0; unitPieces(u).forEach(([c, n]) => { t += n * 12 * rebPM(c, u.st, yr); }); return t; }
  function unitRebAdv(u, s, out) {
    if (out || !s || !s[11]) return unitReb(u, 30);
    let t = 0;
    unitPieces(u).forEach(([c, n]) => { t += n * 12 * rebAdvPM(c, u.st, s[11]); });
    return t;
  }
  function scenU(scen, u) { return scen ? (scen.units[u.i] || scen.units[String(u.i)] || null) : unitSim(u); }
  function psReb(parent, ab, yr) {
    let t = 0;
    (localByParent[parent.trim()] || []).forEach(c => { const n = (c.st || {})[ab] || 0; if (n > 0) t += n * 12 * rebPM(c, ab, yr); });
    return t;
  }
  function psRebAdv(parent, ab, scen) {
    const opt = state.optOut.indexOf(ab) >= 0;
    let t = psReb(parent, ab, 30);
    (dByPS[parent.trim() + "|" + ab] || []).forEach(u => { t += unitRebAdv(u, scenU(scen, u), u.cohort === "D" && opt) - unitReb(u, 30); });
    return t;
  }
  function stReb(ab, yr) {
    let t = 0;
    local.forEach(c => { const n = (c.st || {})[ab] || 0; if (n > 0) t += n * 12 * rebPM(c, ab, yr); });
    return t;
  }
  function stRebAdv(ab, scen) {
    const opt = state.optOut.indexOf(ab) >= 0;
    let t = stReb(ab, 30);
    DU.forEach(u => { if (u.st === ab) t += unitRebAdv(u, scenU(scen, u), u.cohort === "D" && opt) - unitReb(u, 30); });
    return t;
  }
  function pickP(ab) { const r = curSim(), a = advOf(ab); return r && a ? a.n / r.N : 0; }
  function natReb() {
    const t27 = local.reduce((t, c) => t + cReb(c, 27), 0), t30 = local.reduce((t, c) => t + cReb(c, 30), 0);
    let adv = t30;
    ELIG_STATES.forEach(ab => { const p = pickP(ab); if (p > 0) adv += p * (stRebAdv(ab, null) - stReb(ab, 30)); });
    return { t27, t30, adv };
  }
  function parentRebExp(parent) {
    const sts = new Set();
    (localByParent[parent.trim()] || []).forEach(c => Object.keys(c.st || {}).forEach(ab => sts.add(ab)));
    let t27 = 0, t30 = 0, adv = 0;
    sts.forEach(ab => {
      const a = psReb(parent, ab, 27), b = psReb(parent, ab, 30), p = pickP(ab);
      t27 += a; t30 += b;
      adv += p > 0 ? p * psRebAdv(parent, ab, null) + (1 - p) * b : b;
    });
    return { t27, t30, adv };
  }
  function dv(bonus, reb) { if (bonus == null) return null; return state.dollarView === "rebate" ? reb : bonus; }
  const DV_LABEL = { bonus: "Benchmark bonus adjustment", rebate: "Estimated beneficiary rebate" };
  function dvShort() { return state.dollarView === "rebate" ? "Est. rebate" : "Benchmark bonus"; }
  function fmtBid(x) { return (x % 1 ? x.toFixed(1) : String(x)) + "%"; }
  function dvCaption() {
    return "<span class='dvcap'>Dollars: <b>" + DV_LABEL[state.dollarView] + "</b>" + fn(state.dollarView === "rebate" ? "rebate" : "illus") + (state.dollarView === "bonus" ? "" : " at a " + fmtBid(state.bidRatio) + " fixed bid ratio" + fn("bidratio")) + " · <a href='#rebcard' data-jump='rebcard'>change</a></span>";
  }
  function rebateCard(where) {
    if (!RT) return "";
    const n = natReb();
    const m = RT.meta;
    const isD = where === "diamond";
    const seg = ["bonus", "rebate"].map(k => '<button type="button" data-dv="' + k + '" class="' + (state.dollarView === k ? "on" : "") + '" aria-pressed="' + (state.dollarView === k) + '">' + DV_LABEL[k] + "</button>").join("");
    return '<div class="card mt rebcard" id="rebcard"><div class="kicker">Rebate estimate · fixed-bid scenario (shown separately from benchmark bonus)</div>' +
      "<h3>At fixed bids of " + fmtBid(state.bidRatio) + " of 2027 benchmarks" + fn("bidratio") + ", estimated rebates" + fn("rebate") + " are " + money(n.t27) + "/yr today and " + money(n.t30) + "/yr under proposed 2030 Star Ratings" + (isD ? ", and " + money(n.adv) + "/yr expected in the illustrative CY2032 ADVaNCE scenario" : "") + "</h3>" +
      '<div class="rebctl"><div class="bidbox"><label for="bidr">Bid ratio <span class="muted">(bid as % of 2027 benchmark)</span></label><div class="bidrow"><span class="muted small">70%</span><input type="range" id="bidr" min="' + BID_MIN + '" max="' + BID_MAX + '" step="0.5" value="' + state.bidRatio + '" aria-describedby="bidnote"><span class="muted small">110%</span>' +
      '<span class="bidnum"><input type="number" id="bidn" min="' + BID_MIN + '" max="' + BID_MAX + '" step="0.5" value="' + state.bidRatio + '" aria-label="Bid ratio, percent of benchmark"> %</span>' +
      (state.bidRatio !== BID_DEF ? '<button type="button" class="ghost" id="bidreset">Reset to ' + BID_DEF + "%</button>" : "") + "</div></div>" +
      '<div class="cl"><span>Dollar columns below show</span><div class="toggle" role="group" aria-label="Dollar columns">' + seg + "</div></div></div>" +
      '<p class="small muted" id="bidnote">Benchmark bonus adjustments and estimated beneficiary rebates are shown separately (never summed) because rebates already capture 50%–70% of benchmark increases when bids are below benchmarks. Default ' + BID_DEF + "%: MedPAC estimates 2026 MA bids averaged 77% of benchmarks (<a href='" + m.bidUrl + "'>July 2026 Data Book, Chart 9-7</a>). Rebates are a fixed-bid scenario estimate" + fn("rebmethod") + " averaging $" + Math.round(n.t27 / (m.members * 12)) + " PMPM today; actual plan bids vary and are not public.</p>" +
      '<div class="kpis">' + kpi("Est. rebate today", moneyFull(n.t27), "2027 Star Ratings rebate shares" + fn("rebshare")) +
      kpi("Est. rebate, 2030 Star Ratings", moneyFull(n.t30), "<span class='" + clsChg(chg(n.t30, n.t27)) + "'>" + fmtChg(chg(n.t30, n.t27)) + "</span> vs today") +
      (isD ? kpi("Est. rebate, CY2032 ADVaNCE scenario", moneyFull(n.adv), "Expected across simulated draws" + fn("ifpicked") + " · <span class='" + clsChg(chg(n.adv, n.t30)) + "'>" + fmtChg(chg(n.adv, n.t30)) + "</span> vs 2030 Stars") : "") + "</div>" +
      srcLine("<a href='" + m.ratebookUrl + "'>CMS CY2027 MA Rate Book &amp; Calculation Data (Risk2027.csv)</a> county FFS rates, Pre-ACA statutory caps, and double-bonus flags; CMS county enrollment; <a href='" + m.bidUrl + "'>MedPAC July 2026 Data Book</a>; 42 CFR 422.258 and 422.266" + (isD ? "; proposed § 516.230(b)-(c) and § 516.600(j)(2)" : "") + ".") + "</div>";
  }
  function bindRebate() {
    const r = document.getElementById("bidr"), n = document.getElementById("bidn");
    main.querySelectorAll("[data-dv]").forEach(x => x.addEventListener("click", () => { state.dollarView = x.dataset.dv; render(false); }));
    main.querySelectorAll("[data-jump]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); const el = document.getElementById(a.dataset.jump); if (el) el.scrollIntoView({ block: "start" }); }));
    if (!r) return;
    const set = (v, focusId) => {
      v = Math.max(BID_MIN, Math.min(BID_MAX, Math.round(v * 2) / 2));
      if (!isFinite(v)) { n.value = state.bidRatio; return; }
      if (v === state.bidRatio) { n.value = v; r.value = v; return; }
      state.bidRatio = v;
      render(false);
      const el = document.getElementById(focusId);
      if (el) el.focus({ preventScroll: true });
    };
    r.addEventListener("input", () => { n.value = r.value; });
    r.addEventListener("change", () => set(+r.value, "bidr"));
    n.addEventListener("change", () => set(+n.value, "bidn"));
    const b = document.getElementById("bidreset");
    if (b) b.addEventListener("click", () => set(BID_DEF, "bidr"));
  }


  // Diamond tab: dollar controls attached to the state-comparison header (same ids as the Stars rebate card; only one tab renders at a time)
  function diamondDollarBar() {
    if (!RT) return "";
    const m = RT.meta;
    const seg = ["bonus", "rebate"].map(k => '<button type="button" data-dv="' + k + '" class="' + (state.dollarView === k ? "on" : "") + '" aria-pressed="' + (state.dollarView === k) + '">' + DV_LABEL[k] + "</button>").join("");
    return '<div class="dctl" id="rebcard" role="group" aria-label="Dollar controls for the state rankings"><div class="dctl-row">' +
      '<div class="cl dctl-view"><span>Dollar columns in the tables below</span><div class="toggle" role="group" aria-label="Dollar columns">' + seg + "</div></div>" +
      '<div class="bidbox dctl-bid"><label for="bidr">Bid ratio <span class="muted">(bid as % of 2027 benchmark)</span></label><div class="bidrow"><span class="muted small">70%</span><input type="range" id="bidr" min="' + BID_MIN + '" max="' + BID_MAX + '" step="0.5" value="' + state.bidRatio + '" aria-describedby="bidnote"><span class="muted small">110%</span>' +
      '<span class="bidnum"><input type="number" id="bidn" min="' + BID_MIN + '" max="' + BID_MAX + '" step="0.5" value="' + state.bidRatio + '" aria-label="Bid ratio, percent of benchmark"> %</span>' +
      (state.bidRatio !== BID_DEF ? '<button type="button" class="ghost" id="bidreset">Reset to ' + BID_DEF + "%</button>" : "") + "</div></div></div>" +
      '<p class="dctl-note" id="bidnote">Showing <b>' + DV_LABEL[state.dollarView] + "</b>" + (state.dollarView === "bonus" ? "" : " at a " + fmtBid(state.bidRatio) + " fixed bid ratio") + ". Benchmark bonus adjustments and estimated beneficiary rebates are shown separately (never summed): rebates already capture 50%–70% of benchmark increases when bids are below benchmarks." + fn("rebmethod") + " Default " + BID_DEF + "%: MedPAC estimates 2026 MA bids averaged 77% of benchmarks (<a href='" + m.bidUrl + "'>July 2026 Data Book, Chart 9-7</a>)." + (state.dollarView === "rebate" ? " Actual plan bids vary and are not public." : "") + "</p>" +
      '<p class="dctl-note-m">' + DV_LABEL[state.dollarView] + (state.dollarView === "bonus" ? "" : " at " + fmtBid(state.bidRatio) + " bid ratio") + " · shown separately, never summed" + fn("rebmethod") + "</p></div>";
  }
  // Diamond tab: national rebate KPIs, moved to the national section; the controls live in the state-comparison header above
  function nationalRebateCard() {
    if (!RT) return "";
    const n = natReb();
    const m = RT.meta;
    return '<div class="card mt rebcard" id="rebnational"><div class="kicker">National rebate estimate · fixed-bid scenario (shown separately from benchmark bonus)</div>' +
      "<h3>At fixed bids of " + fmtBid(state.bidRatio) + " of 2027 benchmarks" + fn("bidratio") + ", estimated rebates" + fn("rebate") + " are " + money(n.t27) + "/yr today and " + money(n.t30) + "/yr under proposed 2030 Star Ratings, and " + money(n.adv) + "/yr expected in the illustrative CY2032 ADVaNCE scenario</h3>" +
      '<p class="small muted">Benchmark bonus adjustments and estimated beneficiary rebates are shown separately (never summed). Default ' + BID_DEF + "%: MedPAC estimates 2026 MA bids averaged 77% of benchmarks (<a href='" + m.bidUrl + "'>July 2026 Data Book, Chart 9-7</a>). Rebates are a fixed-bid scenario estimate" + fn("rebmethod") + " averaging $" + Math.round(n.t27 / (m.members * 12)) + " PMPM today; actual plan bids vary and are not public. To change the bid ratio or the dollar view, use the <a href='#rebcard' data-jump='rebcard'>dollar controls above the state rankings</a>.</p>" +
      '<div class="kpis">' + kpi("Est. rebate today", moneyFull(n.t27), "2027 Star Ratings rebate shares" + fn("rebshare")) +
      kpi("Est. rebate, 2030 Star Ratings", moneyFull(n.t30), "<span class='" + clsChg(chg(n.t30, n.t27)) + "'>" + fmtChg(chg(n.t30, n.t27)) + "</span> vs today") +
      kpi("Est. rebate, CY2032 ADVaNCE scenario", moneyFull(n.adv), "Expected across simulated draws" + fn("ifpicked") + " · <span class='" + clsChg(chg(n.adv, n.t30)) + "'>" + fmtChg(chg(n.adv, n.t30)) + "</span> vs 2030 Stars") + "</div>" +
      srcLine("<a href='" + m.ratebookUrl + "'>CMS CY2027 MA Rate Book &amp; Calculation Data (Risk2027.csv)</a> county FFS rates, Pre-ACA statutory caps, and double-bonus flags; CMS county enrollment; <a href='" + m.bidUrl + "'>MedPAC July 2026 Data Book</a>; 42 CFR 422.258 and 422.266; proposed § 516.230(b)-(c) and § 516.600(j)(2).") + "</div>";
  }
  function dsnpOptOutPanel(opt) {
    const optChips = ELIG_STATES.map(s => { const on = opt.indexOf(s) >= 0; return '<button type="button" class="chip' + (on ? " on warnchip" : "") + '" data-oo="' + s + '" aria-pressed="' + on + '" title="' + esc(stateName(s)) + '">' + s + "</button>"; }).join("");
    return '<div class="card mt oopanel" id="dsnpopt"><div class="oopanel-h"><div><div class="kicker">D-SNP cohort setting · State Medicaid D-SNP opt-outs</div><h3>Toggle states whose Medicaid agency opts all D-SNPs out</h3></div>' +
      "<span class='muted small oostat'>" + (opt.length ? opt.length + " state" + (opt.length === 1 ? "" : "s") + " opted out: " + opt.join(", ") : "None opted out (default)") + "</span></div>" +
      "<p class='small muted'>These toggles change the D-SNP rankings directly below. Under proposed § 516.100(c)" + fn("optout") + ", a State Medicaid Director can opt every D-SNP in a selected state out of the model; those D-SNPs stay on Star Ratings. CMS would announce opt-outs in October 2027. Changing a toggle re-runs the 10,000 draws in this browser.</p>" +
      '<div class="chips">' + optChips + '</div><div class="mt-s"><button type="button" class="ghost" id="ooclr"' + (opt.length ? "" : " disabled") + ">Clear opt-outs</button></div></div>";
  }

  // ---- Footnotes and definitions ----
  const GLOSS = {
    ma: ["MA", "Medicare Advantage: private plans that cover Medicare Part A and Part B benefits in place of original Medicare."],
    local: ["Local MA", "HMO, HMO-POS, and local PPO contracts (CMS’s “local coordinated care plans”). This is the default set for maps, dollar totals, and the ADVaNCE MA simulation. Regional PPOs, PFFS, and Section 1876 cost plans are listed but left out of dollar totals."],
    contract: ["Contract", "The unit CMS rates: an H-number agreement between CMS and an MA organization. One contract can hold many plans (PBPs) in many states."],
    pbp: ["PBP", "Plan benefit package: one plan within a contract (for example H1234-001). Each PBP files its own bid, but CMS publishes quality scores only for the whole contract."],
    parent: ["Parent organization", "The company CMS lists as owning a contract. ADVaNCE MA scores and ranks parent organizations, not contracts, within each state and cohort."],
    egwp: ["EGWP", "Employer group waiver plan: an MA plan offered only through an employer or union to its retirees (plan IDs 800 and up). Ineligible for ADVaNCE MA (proposed § 516.100(b)(2)(iv)); EGWP members stay in Star Ratings."],
    snp: ["SNP, D-SNP, C-SNP, I-SNP", "Special needs plans limit enrollment to one group. D-SNP: people with both Medicare and Medicaid (dual eligibles). C-SNP: people with certain chronic conditions. I-SNP: people who need an institutional level of care. I-SNPs are ineligible for ADVaNCE MA; D-SNPs form their own cohort."],
    types: ["HMO, PPO, RPPO, PFFS, MSA", "Plan types. HMO: health maintenance organization. PPO: preferred provider organization, local or regional (RPPO). PFFS: private fee-for-service. MSA: Medicare medical savings account. RPPOs and MSAs are ineligible for ADVaNCE MA (proposed § 516.100(b)(2))."],
    members: ["County members", "Members in CMS’s October 2026 county enrollment file (CPSC: contract, plan, state, county). CMS prints cells of 10 or fewer as *, so county sums run slightly below contract enrollment."],
    mw: ["Member-weighted", "Each contract counts in proportion to its members in the area, so a 500,000-member contract weighs 100 times a 5,000-member one. “Equal weight” counts every contract the same, whatever its size."],
    domgroups: ["Measure groups", "Stars Desk’s own grouping of measures (HEDIS, CAHPS, HOS, pharmacy, member experience) for quick reading. CMS’s official nine domains are shown on contract pages."],
    hos: ["HOS", "Health Outcomes Survey: CMS’s survey of members’ physical and mental health, repeated after two years."],
    opp: ["Room to improve", "How far the member-weighted median falls short of 5 stars, added to the spread of the middle 80% of members, with both measured in stars on that measure’s cut points."],
    proj: ["2029 and 2030 projections", "Stars Desk recalculates each contract’s overall rating with the measures and weights CMS has finalized for 2029 or proposed for 2030, holding 2027 results and cut points constant. Not CMS ratings."],
    qbp: ["QBP", "Quality bonus payment: a 5-percentage-point increase in the county benchmark for contracts rated 4 stars or higher, doubled to 10 points in qualifying “double-bonus” counties (42 CFR 422.258(d)(7))."],
    points: ["Bonus points", "Percentage points added to the county benchmark (before Pre-ACA statutory caps). Star Ratings: 5 points at 4+ stars (doubled to 10 in qualifying counties), 3.5 for new/unrated plans, 0 below 4 stars. ADVaNCE MA: 0 to 5 points by relative Diamond score distance from the state-cohort min/max (3+ orgs), 2-org close-score rules (within 0.2 Diamonds), or fixed 3.5 for low enrollment/unrated/insufficient data (proposed § 516.230(b); double-bonus eliminated under § 516.600(j)(2)). Note: proposed § 516.230(c)(2)(iii) awards a 60% rebate to 2-org pairs within 0.2 Diamonds at/above or straddling cohort average versus 65% below average — implemented verbatim here as a likely CMS drafting anomaly."],
    illus: ["Benchmark bonus adjustment", "County-weighted CMS CY2027 MA Rate Book benchmark dollars above the 0% base rate (Risk2027.csv, risk score 1.0, Pre-ACA caps applied at the county level before enrollment weighting). Star Ratings include current-law double-bonus counties; ADVaNCE MA eliminates double-bonus under proposed § 516.600(j)(2). Shown separately from estimated rebates."],
    pmpm: ["PMPM", "Per member per month."],
    rebshare: ["Rebate share", "The percentage of the gap between benchmark and bid that Medicare pays the plan as a rebate: 70% at 4.5 stars or higher, 65% at 3.5 to 4 stars, 50% below 3.5 (42 CFR 422.266). Under ADVaNCE MA it runs from 50% to 70% by in-state rank (proposed § 516.230(c))."],
    rebate: ["Estimated rebate", "Rebate share × (benchmark − bid) × members × 12, when the bid is below the benchmark. A bid at or above the benchmark gets no rebate. Plans must spend rebates on extra benefits or lower premiums. CMS does not publish rebates by contract, so this is an estimate driven by the bid-ratio slider."],
    benchmark: ["Benchmark", "The most Medicare pays per member per month for Part A and B benefits in a county, for a member of average risk. Benchmarks are set by county; a plan covering several counties is compared with the average of its county benchmarks weighted by projected enrollment (42 CFR 422.258). Stars Desk uses CMS’s CY2027 county rates weighted by each contract’s October 2026 county members."],
    bid: ["Bid", "The plan’s own estimate of what it needs per member per month to provide Part A and B benefits, including administration and margin (42 CFR 422.254). Each PBP files one bid; bids are not public."],
    bidratio: ["Bid ratio", "Bid as a percentage of the benchmark. Stars Desk applies one ratio to every contract against its benchmark today (2027 Star Ratings) and holds that bid fixed under the 2030 and ADVaNCE MA scenarios, so only the benchmark and rebate share move. Default 77%: MedPAC’s 2026 enrollment-weighted average (July 2026 Data Book, Chart 9-7)."],
    rebmethod: ["How the rebate estimate is built", "Benchmarks: CMS CY2027 Rate Book county rates at a risk score of 1.0, weighted by each contract’s October 2026 county members in the state. Star Ratings: the 0% bonus rate below 4 stars and the 5% bonus rate at 4 stars or higher; the 5% column already includes double-bonus counties and the statutory benchmark cap. Contracts without a rating use the new-plan rule (3.5% bonus, 65% rebate). ADVaNCE MA: the 0% rate plus the simulated points, each point worth 1% of the applicable percentage without doubling (proposed § 516.230(b) replaces 42 CFR 422.258(d)(7)), capped at the 5% rate; the rebate share comes from the same draw (§ 516.230(c)), averaged over the draws that pick the state. Not modeled: actual risk scores and coding adjustment, Part D, plan-specific bids, and 2029 or later rate changes. Employer-plan members use the same ratio, since CMS sets employer-plan rates from individual-market bid ratios."],
    advance: ["ADVaNCE MA", "Aligning Data and Value to Nurture Competition and Efficiency in Medicare Advantage: a mandatory CMS Innovation Center model in proposed rule CMS-4214-P2 (42 CFR part 516). In 12 randomly selected states it would replace Star Ratings–based payment with Diamond Ratings."],
    ovscore: ["Overall score (/100)", "The ADVaNCE MA Overall Score under proposed § 516.215(d)(2)(iii): the weighted average of an organization\u2019s rescaled 0\u2013100 measure scores, computed within the cohort across the 12 picked states, before conversion to the 1.0\u20135.0 Diamond scale (proposed § 516.220). The column shows the average across the draws in which the state is picked, or the score from your own 12-state scenario. Unscored units (low enrollment, too few measures, opted-out D-SNPs) show \u2014."],
    diamond: ["Diamond score", "The ADVaNCE MA Overall Diamond Rating: 1 to 5 Diamonds in tenths, for each parent organization by cohort and state. Stars Desk rescales 2027 measure results within each cohort across the picked states and maps them to 1–5 (proposed §§ 516.200–516.220)."],
    cohort: ["Cohort", "General Enrollment (HMO, local PPO, PFFS, C-SNP) or D-SNP. Organizations are scored and ranked only against others in the same cohort and state (proposed § 516.5)."],
    picked: ["Picked (Mandatory State)", "One of the 12 states CMS would draw at random for ADVaNCE MA: 2 from each of groups 1–5 and 1 from each of groups 6–7 (proposed § 516.100(e)). A state that is not picked stays on Star Ratings."],
    groups: ["Groups 1–7", "CMS clusters eligible states into seven groups of similar states using principal components of state characteristics (preamble section VIII.D.3). A state’s chance of being picked depends on its group’s size."],
    chance: ["Chance picked", "The probability a state is among the 12: the number of states drawn from its group divided by the number of states in the group."],
    ifpicked: ["If picked versus expected", "“If picked” averages only the simulated draws in which that state is picked. “Expected with ADVaNCE MA” averages every draw, picked or not, so it blends the picked result with the 2030 Star Ratings result by the chance of being picked."],
    rankrange: ["Rank range across draws", "The best and worst in-state rank the organization reached across draws. Scores are rescaled against whichever 12 states are picked, so ranks can move."],
    lowenr: ["Low enrollment", "Fewer than 500 members for a parent organization in a cohort and state (proposed § 516.5). Not ranked; it gets a fixed 3.5-point benchmark increase and a 65% rebate share."],
    optout: ["Medicaid D-SNP opt-out", "A state Medicaid agency may opt every D-SNP in a picked state out of ADVaNCE MA; those D-SNPs stay on Star Ratings (proposed § 516.100(c))."],
    split: ["Split", "The D-SNP piece of a mixed contract, which the rule would move to a new D-SNP-only contract (proposed § 516.150(b)(2)). Stars Desk assumes it scores like the original contract."],
    outside: ["Outside the model", "Members in ineligible plans (EGWP, I-SNP, MSA, regional PPO) or in opted-out D-SNPs. They stay on Star Ratings."],
    mtm: ["MTM", "Medication therapy management. The proposed 2030 measure is the MTM program completion rate for comprehensive medication review (CMR), which is not in the public 2027 files."],
    rf: ["Reward factor", "An addition of 0.1 to 0.4 stars for contracts whose measure results are both high and consistent. The 2030 proposal removes it."],
    hh: ["Hold-harmless", "If the rating calculated without the two quality-improvement measures is higher and at least 4 stars (4.5 under the 2030 proposal), that rating counts."],
    fac: ["FAC category", "CMS’s categorical adjustment index (CAI) group for the contract, based on its share of members who are dual-eligible, low-income, or disabled."],
    cutpoint: ["Cut point", "The measure score at which a star level begins."],
    pdom: ["Part C and Part D", "Part C covers medical benefits in MA; Part D covers prescription drugs. CMS rates each part, then combines them into the overall rating."]
  };
  let FN = { list: [], idx: {} };
  function fn(key) {
    const g = GLOSS[key];
    if (!g) return "";
    if (!FN.idx[key]) { FN.list.push(key); FN.idx[key] = FN.list.length; }
    const n = FN.idx[key];
    return "<sup class='fn'><a href='#notes' data-fn='" + key + "' title='" + esc(g[0] + ": " + g[1].replace(/<[^>]+>/g, "")) + "' aria-label='Note " + n + ": " + esc(g[0]) + "'>" + n + "</a></sup>";
  }
  function notesBlock() {
    if (!FN.list.length) return "";
    return '<section class="card mt notes" id="notes" aria-label="Notes and definitions"><div class="kicker">Notes and definitions</div><ol>' +
      FN.list.map(k => '<li id="fn-' + k + '" tabindex="-1"><b>' + esc(GLOSS[k][0]) + ".</b> " + GLOSS[k][1] + "</li>").join("") + "</ol></section>";
  }
  function glossaryAll() {
    return '<div class="card notes"><dl class="gloss">' + Object.values(GLOSS).slice().sort((a, b) => a[0].localeCompare(b[0])).map(([t, d]) => "<dt>" + esc(t) + "</dt><dd>" + d + "</dd>").join("") + "</dl></div>";
  }
  const BUCKET = { G: "HMO / local PPO / PFFS", C: "C-SNP", D: "D-SNP", E: "Employer (EGWP)", I: "I-SNP", M: "MSA", R: "Regional PPO", O: "Other" };
  const RULE_CITE = "CMS-4214-P2, FR Doc. 2026-23960";
  const RULE_URL = "https://www.federalregister.gov/d/2026-23960";
  const AFFIL_URL = "https://www.mvphealthcare.com/news-center/mvp-health-care-completes-affiliation-with-independent-health";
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
    starsMetric: "p30",
    diaMetric: "adv",
    bidRatio: BID_DEF,
    dollarView: "bonus",
    mtm: "omit",
    ruleState: "",
    ruleSort: { k: "mem", d: -1 },
    simRun: null,
    simSeed: DM ? DM.meta.seed : 2026,
    simLabel: "Published draw: 10,000 simulations, seed 2026, no D-SNP opt-outs",
    simBusy: false,
    optOut: [],
    pick: [],
    diaParent: "",
    compareKind: "contracts",
    dirSel: [],
    dirCompare: false,
    dirQ: "",
    dirScope: "all",
    dirStar: "",
    dirState: "",
    dirClass: "",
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
    if (Math.abs(p) >= 1000) return p > 0 ? ">+999%" : "<−999%";
    return (p > 0 ? "+" : p < 0 ? "−" : "") + Math.abs(p) + "%";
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
  function curSim() { return state.simRun || (DM ? DM.sim : null); }
  function unitSim(u) {
    const r = curSim();
    if (!u || !r) return null;
    return r.units[u.i] || r.units[String(u.i)] || null;
  }
  function advOf(ab) {
    const r = curSim();
    const s = r && r.states[ab];
    return s ? { n: s[0], mean: s[1], p5: s[2], p95: s[3] } : null;
  }
  function natNow() {
    const r = curSim();
    return r ? r.nat : S.meta.national;
  }
  function dClass(id) {
    const d = DCON[id];
    if (!d) return { key: "na", label: "Not a local MA contract", treat: "Outside the Diamond simulation", out: true };
    const mix = d.mix || {};
    const has = b => (mix[b] || 0) > 0;
    const parts = [];
    if (has("G") || has("C")) parts.push("General");
    if (has("D")) parts.push("D-SNP");
    if (has("E")) parts.push("EGWP");
    if (has("I")) parts.push("I-SNP");
    if (has("M")) parts.push("MSA");
    if (has("R")) parts.push("Regional PPO");
    if (d.egwp27) return { key: "egwp27", label: "Employer-only from 2027", treat: "Out of Diamond. No individual plans in the CY2027 landscape, and employer plans remain, so treated as an EGWP contract (§ 516.100(b)(2)(iv)).", out: true };
    if (d.cls === "egwp") return { key: "egwp", label: "Employer-only (EGWP)", treat: "Out of Diamond. EGWPs are ineligible (§ 516.100(b)(2)(iv)), so the whole contract drops out.", out: true };
    if (d.cls === "dsnp") return { key: "dsnp", label: "D-SNP only", treat: "D-SNP cohort.", out: false };
    if (d.cls === "general") return { key: "general", label: "General Enrollment only", treat: "General Enrollment cohort.", out: false };
    if (d.cls === "ineligible") return { key: "inel", label: "Ineligible plan types only", treat: "Out of Diamond. " + parts.join(" + ") + " plans are ineligible (§ 516.100(b)(2)).", out: true };
    if (d.cls === "unknown") return { key: "unknown", label: "No published plan cells", treat: "Treated as General Enrollment. No plan-level cell above 10 members to classify.", out: false };
    const gen = has("G") || has("C"), ds = has("D");
    return {
      key: "mixed", label: "Mixed: " + parts.join(" + "),
      treat: gen && ds ? "Split into a General Enrollment piece and a D-SNP piece with a new contract number (§ 516.150(b)(2)). Both pieces are assumed to score like the parent contract. Ineligible plans come out of the weights."
        : gen ? "General Enrollment cohort. Ineligible plans (" + parts.filter(p => p !== "General").join(", ") + ") come out of the weights."
          : ds ? "D-SNP cohort. Ineligible plans come out of the weights." : "Out of Diamond.",
      out: !gen && !ds
    };
  }
  function mixText(id) {
    const d = DCON[id];
    if (!d || !d.mix || !Object.keys(d.mix).length) return "—";
    return Object.entries(d.mix).sort((a, b) => b[1] - a[1]).map(([b, n]) => BUCKET[b] + " " + num(n)).join(" · ");
  }
  function classPill(id) {
    const k = dClass(id);
    const cls = k.out ? "warn" : k.key === "mixed" ? "" : "ok";
    return "<span class='pill " + cls + "' title='" + esc(k.treat) + "'>" + esc(k.label) + "</span>";
  }
  function psAdvance(parent, ab, scen) {
    const key = parent.trim() + "|" + ab;
    const us = dByPS[key] || [];
    const opt = state.optOut.indexOf(ab) >= 0;
    let tot = 0;
    us.forEach(u => {
      if (u.cohort === "D" && opt) { tot += u.d30; return; }
      const s = scen ? (scen.units[u.i] || scen.units[String(u.i)] || null) : unitSim(u);
      tot += s ? s[5] : u.d30;
    });
    const r = DREST[key];
    if (r) tot += r.d30;
    return tot;
  }
  function srcLine(text) { return "<p class='srcline'>Source: " + text + "</p>"; }
  function limitsPanel(title, items, open) {
    return '<section class="limits" aria-label="Limitations"><div class="limits-h"><span class="limits-tag">Limitations</span><h2>' + esc(title) + "</h2></div>" +
      '<ul class="limits-list">' + items.map(([h, t]) => "<li><b>" + esc(h) + ".</b> " + t.replace(/\{fn:(\w+)\}/g, (_, k) => fn(k)) + "</li>").join("") + "</ul></section>";
  }
  function kpi(label, value, sub, tone) {
    return '<div class="kpi' + (tone ? " " + tone : "") + '"><span class="kpi-l">' + label + '</span><b class="kpi-v">' + value + '</b><span class="kpi-s">' + (sub || "") + "</span></div>";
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
      return '<div class="legend">' + STAR_LABS.map((lab, i) => '<span><i style="background:var(--b' + i + ')"></i>' + lab + "</span>").join("") + '<span class="muted">Scores under 3.75, which round to 3.5 stars or lower, use warm colors. Both maps share these bins.</span></div>';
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
    let nws = 0, nwt = 0;
    local.forEach(c => { if (c.ov27 != null && c.mem) { nws += c.ov27 * c.mem; nwt += c.mem; } });
    const counts = S.meta.counts;
    const banner = state.scope === "local"
      ? "Showing <b>" + counts.localRated + " local MA contracts</b>" + fn("local") + " with a 2027 overall rating. <b>" + (counts.overallRated - counts.localRated) + "</b> other contracts also have one (regional PPO, PFFS, and cost). They are searchable and listed, and the scope switch puts them on this map."
      : "Showing <b>all " + counts.overallRated + " contracts</b> with a 2027 overall rating, including regional PPOs, PFFS, and Section 1876 cost plans. Bonus dollars on the rule page stay on local MA so they can be compared with the local baseline.";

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
      "<h1>Medicare Advantage Star Ratings by state and county</h1>" +
      '<p class="lede">Each area takes the 2027 Star Ratings of the contracts covering its residents. The color reflects those contracts’ overall results, not the quality of care delivered locally.</p>' +
      '<div class="banner"><div>' + banner + "</div>" +
      '<div>Local MA nationally: <b>' + (nws / nwt).toFixed(3) + "★</b> member-weighted" + fn("mw") + ", <b>" + moneyFull(S.meta.national.today) + "</b> illustrative bonus today" + fn("illus") + ". <a href='#/stars'>Proposed Star Ratings</a> · <a href='#/diamond'>Diamond Ratings</a></div></div>" +
      '<div class="card controls">' +
      '<label>Measure<select id="am">' + measureOptions() + "</select></label>" +
      '<div class="cl"><span>Averaging' + fn("mw") + '</span><div class="toggle"><button type="button" data-w="members" class="' + (state.weight === "members" ? "on" : "") + '">Member-weighted</button><button type="button" data-w="equal" class="' + (state.weight === "equal" ? "on" : "") + '">Equal weight</button></div></div>' +
      '<div class="cl"><span>Contracts on the map</span><div class="toggle"><button type="button" data-scope="local" class="' + (state.scope === "local" ? "on" : "") + '">Local MA</button><button type="button" data-scope="all" class="' + (state.scope === "all" ? "on" : "") + '">All rated</button></div></div>' +
      '<label>Geography<select id="af">' + stateOptions(state.focus, "All states") + "</select></label>" +
      "</div>" +
      '<div class="card" style="margin-top:14px"><div class="grid-2"><div><h3>' + esc(place) + " · " + esc(M.label) + '</h3><div class="big">' + fmtM(M, here.v) + "</div>" +
      '<div class="muted">' + (state.focus && US.v != null ? "United States " + fmtM(M, US.v) + " · " : "") + here.n + " contracts rated on this measure" + (here.m ? " · " + num(here.m) + " members in the weighted average" : "") + "</div></div>" +
      '<div><h3>' + esc(place) + ": summary</h3><div class=\"stats\"><span>" + (state.focus ? "<b>" + gc + "</b> contracts with members here" : "<b>" + gc + "</b> of " + pool().length + " rated contracts have members in a published county cell") + "</span><span><b>" + num(gm) + "</b> members in published county cells" + fn("members") + "</span>" +
      (mt ? "<span><b>" + pct(m4 / mt) + "</b> of members in 4-star or higher plans</span>" : "") + "</div>" +
      '<p class="muted" style="margin:8px 0 4px">Average stars by measure type. These five groups are an analyst grouping, not the official CMS domains' + fn("domgroups") + '. Choose a group to show it on the map.</p><div class="doms">' + domainTiles + "</div></div></div></div>" +
      '<div class="grid-2" style="margin-top:14px">' +
      '<div class="card"><div class="mh"><span>States</span><span class="muted">Click a state to see its counties</span></div>' + statesSvg + legendHtml(M) + "</div>" +
      '<div class="card"><div class="mh"><span>' + (state.focus ? "Counties in " + esc(stateName(state.focus)) : "Counties") + '</span><span class="muted">' + (state.focus ? '<button type="button" class="ghost" id="aall">All states</button>' : "Click a county to see its contracts") + "</span></div>" + countySvg + legendHtml(M) + "</div></div>" +
      (state.county ? countyDrill(state.county, M, AC) : "") +
      '<div class="mh" style="margin-top:22px"><h2 style="margin:0">Measure-level view' + (state.focus ? ": " + esc(stateName(state.focus)) : "") + '</h2><div class="toggle noprint"><button type="button" data-lens="clin" class="' + (state.lens === "clin" ? "on" : "") + '">Clinical and pharmacy</button><button type="button" data-lens="exp" class="' + (state.lens === "exp" ? "on" : "") + '">Experience and complaints</button></div></div>' +
      '<p class="lede">' + (state.lens === "clin" ? "Covers HEDIS clinical measures, HOS" + fn("hos") + " health-status measures, and Part D pharmacy measures, along with the flu vaccine and SNP" + fn("snp") + " care management measures." : "Covers the CAHPS experience surveys, complaint rates, and disenrollment.") + " Figures are member-weighted" + fn("mw") + ". Room to improve" + fn("opp") + " combines the gap between the member-weighted median and 5 stars with the spread of the middle 80% of members, measured in stars on that measure’s cut points.</p>" +
      '<div class="grid-3"><div class="card"><h3>Most uneven across members</h3><p class="muted">Largest standard deviation of measure stars</p>' + vari.map(x => spotRow(x, "<b>" + x.sd.toFixed(2) + "★</b> SD")).join("") + "</div>" +
      '<div class="card"><h3>Most room to improve</h3><p class="muted">Typical member far from 5 stars, wide spread, or both</p>' + opp.map(oppRow).join("") + "</div>" +
      '<div class="card"><h3>Least room to improve</h3><p class="muted">Typical member already close to 5 stars, results tightly grouped</p>' + lowo.map(oppRow).join("") + "</div></div>" +
      '<div class="grid-2" style="margin-top:14px"><div class="card"><div class="mh"><h3 style="margin:0">State ranking</h3>' + csvBtn(downloadName("state-ranks"), [["Rank", "State", "Value"]].concat(rk.map((r, i) => [i + 1, r.name, r.v]))) + '</div><p class="muted">States with at least 3 rated contracts</p>' + stRank.html + "</div>" +
      '<div class="card"><div class="mh"><h3 style="margin:0">County ranking</h3>' + csvBtn(downloadName("county-ranks"), [["Rank", "County", "Value"]].concat(ck.map((r, i) => [i + 1, r.name, r.v]))) + '</div><p class="muted">' + ck.length.toLocaleString() + " counties with at least " + minN + ' rated contracts</p><input id="cq" type="search" placeholder="Find a county" aria-label="Find a county" style="margin-bottom:8px;width:100%;border:1px solid var(--line);border-radius:8px;padding:6px 8px">' + coRank.html + "</div></div>";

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
    return '<div class="card" id="cdrill" style="margin-top:14px"><div class="mh"><div><h2 style="margin:0">Plans in ' + esc(countyName(fips)) + "</h2><p class='lede' style='margin:4px 0 0'>" + rows.length + " contracts serve this county or have members living here · " + num(tot) + " members" + (avg != null ? " · member-weighted <b>" + avg.toFixed(2) + "★</b>" : "") + (m4 != null ? " · <b>" + pct(m4) + "</b> of members in 4-star or higher plans" : "") + "</p></div><div>" + csvBtn(downloadName("county-" + fips), csv) + ' <button type="button" class="ghost" id="cdx">Close</button></div></div>' +
      body + "<p class='muted'>Only contracts with at least 500 members in this county are listed" + (hidden ? " (" + hidden + " smaller contracts are in the CSV)" : "") + ". Shares use every published member. Ratings are the contract’s overall Star Rating, not a county-specific score. The 2030 column is this tool’s projection.</p></div>";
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
      if (state.dirClass) {
        const k = dClass(c.id);
        if (state.dirClass === "out" ? !k.out : state.dirClass === "split" ? !(k.key === "mixed" && DCON[c.id] && DCON[c.id].mix.D && (DCON[c.id].mix.G || DCON[c.id].mix.C)) : k.key !== state.dirClass) return false;
      }
      if (q && (c.id + " " + c.name + " " + c.parent + " " + c.legal).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    rows.sort((a, b) => (b.mem || 0) - (a.mem || 0));
    const sel = state.dirSel.filter(id => byId[id]);
    const csv = [["Contract", "Name", "Parent", "Type", "Plan type", "Scope", "2026 overall", "2027 overall", "Part C", "Part D", "2029 projection", "2030 projection", "County members Oct 2026", "Contract enrollment Oct 2026", "Contract enrollment Nov 2026", "Suppressed cells", "High or low", "Overall FAC", "Diamond eligibility", "Diamond treatment", "Plan mix Dec 2026"]];
    rows.forEach(c => csv.push([c.id, c.name, c.parent, c.orgType, c.plan, c.scope, c.ov26, c.ov27, c.partC, c.partD, c.fit && c.fit.y29 ? c.fit.y29.rating : "", c.fit && c.fit.y30 ? c.fit.y30.rating : "", c.mem, c.enr, c.enr11, c.sup, c.flag, c.fac, dClass(c.id).label, dClass(c.id).treat, mixText(c.id)]));
    const shown = rows.slice(0, 600);
    main.innerHTML =
      "<div class='kicker'>Directory</div><h1>Every contract with a 2027 overall rating</h1>" +
      "<p class='lede'>" + contracts.length + " contracts. Tick up to six and select <b>Compare selected</b> to put them side by side. Local MA" + fn("local") + " is the default on the map and in the bonus totals; regional PPO, PFFS" + fn("types") + ", and cost plans are listed here either way.</p>" +
      '<div class="card toolbar"><div class="filters"><input id="dq" type="search" placeholder="Filter by ID, name, or parent" value="' + esc(state.dirQ) + '" aria-label="Filter the directory">' +
      '<select id="dscope" aria-label="Contract scope"><option value="all">All rated contracts</option><option value="local">Local MA only</option><option value="other">Regional, PFFS, and cost</option></select>' +
      '<select id="dstar" aria-label="2027 rating"><option value="">Any 2027 rating</option><option value="45">4.5 or 5 stars</option><option value="4">4 stars or higher</option><option value="below4">Below 4 stars</option></select>' +
      '<select id="dstate" aria-label="State">' + stateOptions("", "Any state") + "</select>" +
      '<select id="dclass" aria-label="Diamond eligibility"><option value="">Any Diamond eligibility</option><option value="general">General Enrollment only</option><option value="dsnp">D-SNP only</option><option value="mixed">Mixed</option><option value="split">Mixed with D-SNPs (would split)</option><option value="out">Out of Diamond</option></select>' +
      csvBtn(downloadName("contracts"), csv) + "</div>" +
      '<div class="selbar" aria-live="polite"><span><b>' + sel.length + "</b> selected" + (sel.length ? ": " + sel.map(id => '<button type="button" class="chipx" data-rm="' + id + '" aria-label="Remove ' + id + '">' + id + " ×</button>").join("") : " (up to 6)") + "</span>" +
      '<span><button type="button" class="btn" id="dcmp"' + (sel.length < 2 ? " disabled" : "") + ">Compare selected</button> " + (sel.length ? '<button type="button" class="ghost" id="dclr">Clear</button>' : "") + "</span></div></div>" +
      (state.dirCompare && sel.length >= 2 ? '<div id="cmp">' + comparePanel(sel) + "</div>" : "") +
      "<p class='muted small'>" + rows.length + " contracts · sorted by October county-reported members" + (rows.length > shown.length ? " · first " + shown.length + " shown; filter to narrow, or download the CSV" : "") + "</p>" +
      '<div class="card tw flush"><table class="dt"><thead><tr><th class="ck"><span class="sr">Select</span></th><th>Contract</th><th>Plan</th><th>Scope</th><th>Diamond eligibility' + fn("advance") + '</th><th class="r">2027</th><th class="r">2029 proj.' + fn("proj") + '</th><th class="r">2030 proj.</th><th class="r">County members' + fn("members") + '</th><th class="r">Nov enrollment</th></tr></thead><tbody>' +
      shown.map(c => {
        const on = sel.indexOf(c.id) >= 0;
        return "<tr" + (on ? " class='sel'" : "") + "><td class='ck'><input type='checkbox' data-pick='" + c.id + "'" + (on ? " checked" : "") + (!on && sel.length >= 6 ? " disabled" : "") + " aria-label='Select " + c.id + " to compare'></td><td><a href='#/contract/" + c.id + "'>" + c.id + "</a>" + (c.flag ? " <span class='pill " + (c.flag === "high" ? "ok" : "warn") + "'>" + c.flag + "</span>" : "") + "</td><td>" + esc(c.name) + "<div class='muted'>" + esc(c.parent) + "</div></td><td>" + esc(scopeLabel(c.scope)) + "</td><td>" + (c.scope === "local" ? classPill(c.id) : "<span class='muted'>" + (c.scope === "regional" ? "Ineligible (regional PPO)" : c.scope === "pffs" ? "Eligible type; not modeled" : "Not MA") + "</span>") + "</td><td class='r'><b>" + stars(c.ov27) + "</b></td><td class='r'>" + (c.fit && c.fit.y29 ? stars(c.fit.y29.rating) : "—") + "</td><td class='r'>" + (c.fit && c.fit.y30 ? stars(c.fit.y30.rating) : "—") + "</td><td class='r'>" + num(c.mem) + "</td><td class='r'>" + num(c.enr11) + "</td></tr>";
      }).join("") +
      "</tbody></table></div>" + srcLine("CMS 2027 Star Ratings data tables (Oct 8, 2026); CMS monthly enrollment by contract, plan, state and county (Oct and Dec 2026); CMS SNP Comprehensive Report (Dec 2026); CMS CY2027 Landscape. Eligibility per proposed 42 CFR § 516.100(b), <a href='" + RULE_URL + "'>" + RULE_CITE + "</a>.");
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
    [["dscope", "dirScope"], ["dstar", "dirStar"], ["dstate", "dirState"], ["dclass", "dirClass"]].forEach(([id, k]) => {
      const el = document.getElementById(id);
      el.value = state[k];
      el.addEventListener("change", e => { state[k] = e.target.value; render(false); });
    });
    main.querySelectorAll("[data-pick]").forEach(b => b.addEventListener("change", () => {
      const id = b.dataset.pick;
      if (b.checked) { if (state.dirSel.indexOf(id) < 0 && state.dirSel.length < 6) state.dirSel.push(id); }
      else state.dirSel = state.dirSel.filter(x => x !== id);
      if (state.dirSel.length < 2) state.dirCompare = false;
      render(false);
    }));
    main.querySelectorAll("[data-rm]").forEach(b => b.addEventListener("click", () => {
      state.dirSel = state.dirSel.filter(x => x !== b.dataset.rm);
      if (state.dirSel.length < 2) state.dirCompare = false;
      render(false);
    }));
    const cmp = document.getElementById("dcmp");
    if (cmp) cmp.addEventListener("click", () => {
      state.dirCompare = true;
      render(false);
      const box = document.getElementById("cmp");
      if (box) box.scrollIntoView({ block: "start" });
    });
    const clr = document.getElementById("dclr");
    if (clr) clr.addEventListener("click", () => { state.dirSel = []; state.dirCompare = false; render(false); });
    main.querySelectorAll("[data-ck]").forEach(b => b.addEventListener("click", () => { state.compareKind = b.dataset.ck; render(false); }));
    const cx = document.getElementById("cmpx");
    if (cx) cx.addEventListener("click", () => { state.dirCompare = false; render(false); });
    bindCsv(main);
  }
  function scopeLabel(s) {
    return { local: "Local MA", regional: "Regional PPO", pffs: "PFFS", cost: "1876 cost", pdp: "PDP", msa: "MSA" }[s] || s;
  }

  function renderContract() {
    const c = byId[state.contract];
    if (!c) {
      main.innerHTML = "<h1>Contract profile</h1><p class='lede'>Search by contract ID, plan name, or parent organization. The box at the top of the page searches all " + contracts.length + " rated contracts. Select <a href='#/directory'>Directory</a> to browse them all.</p>";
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
      ? "<p class='note'>This is an Section 1876 cost plan. It has a Star Rating and is listed here. It is not paid the Medicare Advantage quality bonus, so this page does not turn the rating into dollars.</p>"
      : c.scope !== "local"
        ? "<p class='note'>Benchmark bonus figures below use CMS CY2027 county benchmarks where available (fallback: national weighted base benchmark). They are not included in the state local/PFFS bonus totals.</p>"
        : "";

    main.innerHTML =
      "<h1>" + esc(c.name) + "</h1>" +
      "<p class='lede'>" + esc(c.id) + " · " + esc(c.parent) + " · " + esc(c.plan || c.orgType) + " · " + esc(scopeLabel(c.scope)) + (c.snp ? " · SNP" + fn("snp") : "") + "</p>" +
      "<p>" + modelNote + " " + flag + (c.fac ? " <span class='pill'>Overall FAC category " + esc(c.fac) + "</span>" + fn("fac") : "") + "</p>" +
      '<div class="hero"><div class="card"><div class="stats"><div><div class="muted">2027 overall, published</div><div class="big">' + stars(c.ov27) + "</div></div><div><div class='muted'>2026 overall</div><div class='big' style='font-size:28px'>" + stars(c.ov26) + "</div></div><div><div class='muted'>Part C / Part D" + fn("pdom") + "</div><div class='big' style='font-size:28px'>" + stars(c.partC) + " / " + stars(c.partD) + "</div></div></div>" +
      "<div class='facts'><span><b>" + num(c.mem) + "</b> members in published county cells" + fn("members") + "</span><span><b>" + num(c.enr) + "</b> contract enrollment, Oct 2026</span><span><b>" + num(c.enr11) + "</b> contract enrollment, Nov 2026</span><span>sold in <b>" + (c.fips || []).length + "</b> non-employer counties</span><span>members in <b>" + sts.length + "</b> " + (sts.length === 1 ? "state" : "states") + "</span><span><b>" + peers.size + "</b> other contracts share a county</span></div>" +
      "<p class='muted'>County members are the sum of published cells and match the map. Contract enrollment is CMS’s contract report, which includes suppressed cells." + supNote + (c.national ? " CMS lists an entire-country service area, so county competitors are not inferred from that note." : "") + "</p>" +
      qbpNote + diamondNote(c) + contractMoney(c) + "</div><div class='card'><h3>How the rating is estimated</h3>" + modelTable(c) + "</div></div>" +
      leverCard(c) +
      "<h2>Averages by measure group</h2><p class='lede'>The five groups are the average of this contract’s 2027 measure stars in that group. Grey is 2026. The mark on the track is this contract; these are not the official CMS domain stars, which are in the next table.</p>" +
      '<div class="card">' + domainTracks(c) + cmsDomains(c) + "</div>" +
      "<h2>Measures and the distance to the next cut point" + fn("cutpoint") + "</h2>" +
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

  function diamondNote(c) {
    if (c.scope !== "local") return "";
    const k = dClass(c.id);
    return "<div class='note dnote'><b>Diamond Ratings (proposed ADVaNCE MA" + fn("advance") + "):</b> " + classPill(c.id) + " " + esc(k.treat) + "<div class='muted small'>Plan mix, December 2026 published cells: " + esc(mixText(c.id)) + ". <a href='#/diamond'>How eligibility works</a></div></div>";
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
    const pieces = chosen ? (dByPS[c.parent.trim() + "|" + chosen] || []).map(u => ({ u, n: (u.ids.find(x => x[0] === c.id) || [0, 0])[1] })).filter(p => p.n > 0) : [];
    const optd = chosen && state.optOut.indexOf(chosen) >= 0;
    const main1 = pieces.slice().sort((a, b) => b.n - a.n)[0];
    const su = main1 && !(optd && main1.u.cohort === "D") ? unitSim(main1.u) : null;
    const out = dClass(c.id).out;
    const head = chosen
      ? (elig.length > 1 ? '<select id="advst" aria-label="State used for the ADVaNCE illustration">' + elig.map(([ab]) => '<option value="' + ab + '"' + (ab === chosen ? " selected" : "") + ">" + esc(stateName(ab)) + "</option>").join("") + "</select>" : esc(stateName(chosen))) + " picked"
      : "No ADVaNCE-eligible state";
    const low = su && su[10] == null;
    let inModel = 0, advDollars = null;
    const bonusYrs = [cBonus(c, 26), cBonus(c, 27), cBonus(c, 30)];
    if (chosen) {
      advDollars = bonusYrs[2];
      pieces.forEach(p => {
        inModel += p.n;
        const s = optd && p.u.cohort === "D" ? null : unitSim(p.u);
        const advPm = s && s[11] ? bonusAdvPM(c, chosen, s[11]) : bonusPM(c, chosen, r30);
        advDollars += p.n * 12 * (advPm - bonusPM(c, chosen, r30));
      });
    }
    const csv = [["Column", "Rating", "Bonus points", "Rebate %", "Benchmark bonus adjustment / yr (CY2027 county rates)"]];
    let html = "<h3>Benchmark bonus adjustment and estimated rebate for this contract" + fn("illus") + "</h3><div class='tw'><table><thead><tr><th></th><th class='r'>2026</th><th class='r'>2027</th><th class='r'>2030 projection</th><th class='r'>CY2032 ADVaNCE (" + head + ")</th></tr></thead><tbody>";
    const line = (label, vals) => "<tr><td>" + label + "</td>" + vals.map(v => "<td class='r'>" + v + "</td>").join("") + "</tr>";
    const lastRating = !chosen ? "—" : out ? "Out of Diamond" : pieces.length > 1 ? "Mixed (" + pieces.length + " cohorts — see below)" : su ? (low ? "Fixed +3.5 pts" : su[10].toFixed(1) + " diamonds") : optd ? "D-SNPs opted out" : "—";
    html += line("Rating", [stars(c.ov26), stars(c.ov27), stars(r30), lastRating]);
    html += line("Bonus points" + fn("points"), [qPoints(c.ov26) ?? "—", qPoints(c.ov27) ?? "—", qPoints(r30) ?? "—", pieces.length > 1 ? "By cohort (below)" : su ? su[1].toFixed(1) + (su[2] !== su[3] ? " (" + su[2].toFixed(1) + "–" + su[3].toFixed(1) + ")" : "") : chosen ? (qPoints(r30) ?? "—") + " (Star Ratings)" : "—"]);
    html += line("Rebate share" + fn("rebshare"), [c.ov26 == null ? "—" : rebateOf(c.ov26) + "%", c.ov27 == null ? "—" : rebateOf(c.ov27) + "%", r30 == null ? "—" : rebateOf(r30) + "%", pieces.length > 1 ? "By cohort (below)" : su ? Math.round(su[4]) + "%" : "—"]);
    html += line("Benchmark bonus adj. / yr", rows.map((r, i) => r[2] == null ? "—" : money(bonusYrs[i])).concat([advDollars == null ? "—" : money(advDollars)]));
    const showReb = RT && (c.scope === "local" || c.scope === "pffs");
    if (showReb) {
      let advReb = null;
      if (chosen) {
        advReb = cReb(c, 30);
        pieces.forEach(p => {
          const s = optd && p.u.cohort === "D" ? null : unitSim(p.u);
          advReb += p.n * 12 * ((s && s[11] ? rebAdvPM(c, chosen, s[11]) : rebPM(c, chosen, 30)) - rebPM(c, chosen, 30));
        });
      }
      const rb = [cReb(c, 26), cReb(c, 27), cReb(c, 30)];
      html += line("Est. beneficiary rebate / yr" + fn("rebate"), rb.map(money).concat([advReb == null ? "—" : money(advReb)]));
    }
    html += "</tbody></table></div>";
    if (chosen && (pieces.length > 1 || (pieces.length > 0 && inModel < mem))) {
      let bk = "<div class='tw mt-s'><table><thead><tr><th>Cohort / piece in " + esc(stateName(chosen)) + "</th><th class='r'>Members</th><th class='r'>Modeled rating</th><th class='r'>Bonus pts</th><th class='r'>Rebate %</th><th class='r'>Benchmark bonus / yr</th></tr></thead><tbody>";
      let totB = 0;
      pieces.forEach(p => {
        const isOpt = optd && p.u.cohort === "D";
        const s = isOpt ? null : unitSim(p.u);
        const pm = s && s[11] ? bonusAdvPM(c, chosen, s[11]) : bonusPM(c, chosen, r30);
        const usd = p.n * 12 * pm; totB += usd;
        bk += "<tr><td>" + COH[p.u.cohort] + (isOpt ? " (opted out)" : "") + "</td><td class='r'>" + num(p.n) + "</td><td class='r'>" + (isOpt ? stars(r30) + " (Stars)" : s ? (s[10] != null ? s[10].toFixed(1) + " dia" : "Fixed +3.5") : "—") + "</td><td class='r'>" + (s ? s[1].toFixed(1) : (qPoints(r30) ?? "—")) + "</td><td class='r'>" + (s ? Math.round(s[4]) + "%" : (r30 == null ? "—" : rebateOf(r30) + "%")) + "</td><td class='r'>" + money(usd) + "</td></tr>";
      });
      const outMem = Math.max(0, mem - inModel);
      if (outMem > 0) {
        const outUsd = Math.max(0, advDollars - totB);
        bk += "<tr class='muted'><td>Outside model (other states / ineligible plans)</td><td class='r'>" + num(outMem) + "</td><td class='r'>" + stars(r30) + " (2030 Stars)</td><td class='r'>" + (qPoints(r30) ?? "—") + "</td><td class='r'>" + (r30 == null ? "—" : rebateOf(r30) + "%") + "</td><td class='r'>" + money(outUsd) + "</td></tr>";
      }
      bk += "<tr><td><b>Reconciled contract total</b></td><td class='r'><b>" + num(mem) + "</b></td><td></td><td></td><td></td><td class='r'><b>" + money(advDollars) + "</b></td></tr></tbody></table></div>";
      html += bk;
    }
    if (showReb) html += "<p class='muted small'>Benchmark bonus adjustments and estimated rebates are shown separately (rebates already capture 50%–70% of benchmark increases). Both use CMS CY2027 county rates (Risk2027.csv, capped at each county’s Pre-ACA cap, risk score 1.0), with double-bonus included in Star Ratings and eliminated in ADVaNCE MA (§ 516.600(j)(2)). Rebate rows hold bids fixed at " + fmtBid(state.bidRatio) + " of the 2027 benchmark" + fn("bidratio") + ". <a href='#/diamond'>Adjust bid ratio on the Diamond Ratings tab</a>.</p>";
    html += "<p class='muted small'>Under proposed § 516.200(b)–(c), ADVaNCE MA uses transitional QBP payments in CY 2029–2031; first Diamond-based payments begin in CY 2032. This contract’s eligible members in " + esc(stateName(chosen) || "the selected state") + " (" + num(inModel) + ") receive the parent-cohort’s simulated CY 2032 ADVaNCE terms; all other members remain on 2030 Star Ratings. The parent’s state totals are on the <a href='#/diamond" + (chosen ? "?state=" + chosen : "") + "'>Diamond Ratings</a> tab.</p>";
    rows.forEach((r, i) => csv.push([r[0], r[1], r[2], rebateOf(r[1]), r[2] == null ? "" : Math.round(bonusYrs[i])]));
    if (chosen) csv.push(["CY2032 ADVaNCE if " + chosen + " is picked", su ? su[10] : "", su ? su[1] : "", su ? su[4] : "", advDollars == null ? "" : Math.round(advDollars)]);
    return html + csvBtn(downloadName(c.id + "-bonus"), csv);
  }

  function modelTable(c) {
    const f = c.fit || {};
    const cols = [["2027 model", f.y27], ["2029 projection", f.y29], ["2030 projection", f.y30]];
    if (!f.y27 && !f.y29) return "<p class='muted'>Fewer than five rated measures, so the model does not produce a score.</p>";
    const cell = (fit, fn) => "<td class='r'>" + (fit ? fn(fit) : "—") + "</td>";
    let html = "<div class='tw'><table><thead><tr><th></th><th class='r'>2027 model</th><th class='r'>2029 projection" + fn("proj") + "</th><th class='r'>2030 projection</th></tr></thead><tbody>";
    html += "<tr><td>Weighted average of measure stars</td>" + cols.map(([, fit]) => cell(fit, x => x.mean.toFixed(2))).join("") + "</tr>";
    html += "<tr><td>Reward factor" + fn("rf") + "</td><td class='r'>" + (f.y27 ? "+" + f.y27.rf.toFixed(1) : "—") + "</td><td class='r'>" + (f.y29 ? "+" + f.y29.rf.toFixed(1) : "—") + "</td><td class='r'>none</td></tr>";
    html += "<tr><td>CAI (2027 Table 12, FAC " + esc(c.fac || "—") + ")</td>" + cols.map(([, fit]) => cell(fit, x => x.cai != null ? (x.cai >= 0 ? "+" : "") + x.cai.toFixed(3) : "—")).join("") + "</tr>";
    html += "<tr><td>Score that counts</td>" + cols.map(([, fit]) => cell(fit, x => x.score.toFixed(2) + (x.held ? " *" : ""))).join("") + "</tr>";
    html += "<tr><td><b>Half-star rating</b></td>" + cols.map(([, fit]) => cell(fit, x => "<b>" + stars(x.rating) + "</b>")).join("") + "</tr>";
    html += "<tr><td>Cushion before it would fall a half star</td>" + cols.map(([, fit]) => cell(fit, x => "+" + (x.score - (x.rating - 0.25)).toFixed(2))).join("") + "</tr>";
    html += "<tr><td>Distance to the next half star</td>" + cols.map(([, fit]) => cell(fit, x => x.rating >= 5 ? "At the top" : (x.rating + 0.25 - x.score).toFixed(2))).join("") + "</tr>";
    html += "</tbody></table></div>";
    html += "<p class='muted'>A star means the score without the two quality-improvement measures was used, because hold-harmless" + fn("hh") + " kept it. Ratings round to the nearest half star, so the line sits a quarter star above or below the displayed rating. " +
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
    return "<h2>Parent organization: " + esc(c.parent) + "</h2><p class='lede'>" + kids.length + " rated contracts under this parent. Each cell averages that contract’s 2027 measure stars, weighted as chosen above. The target is " + (state.oppTarget === "4" ? "4.0 stars in the category." : "the highest-scoring contract under this parent.") + " Members shown are each contract’s total enrollment rather than the number eligible for a measure, since CMS does not publish measure denominators.</p>" +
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

  function comparePanel(ids) {
    const kind = state.compareKind;
    const cols = ids.map(id => byId[id]).filter(Boolean);
    const parents = [...new Set(cols.map(c => c.parent))];
    let body;
    if (kind === "parents") {
      if (parents.length < 2) body = "<p class='note'>The selected contracts belong to one parent organization. Select contracts from at least two parents to compare parents.</p>";
      else {
        const pc = parents.map(parentRollup);
        body = compareTable(pc.map(c => c.name), compareParentRows(pc));
      }
    } else body = compareTable(cols.map(c => c.id), compareContractRows(cols));
    return '<div class="card cmp"><div class="mh"><div><div class="kicker">Side by side</div><h2 class="h2tight">Comparing ' + (kind === "parents" ? parents.length + " parent organizations" : cols.length + " contracts") + "</h2></div>" +
      '<div class="toggle"><button type="button" data-ck="contracts" class="' + (kind !== "parents" ? "on" : "") + '">Contracts</button><button type="button" data-ck="parents" class="' + (kind === "parents" ? "on" : "") + '">Their parent organizations</button></div></div>' +
      body + '<div class="cmp-foot"><button type="button" class="ghost" id="cmpx">Close comparison</button></div></div>';
  }
  function compareTable(headers, metrics) {
    const csv = [["Measure"].concat(headers)];
    metrics.forEach(r => csv.push([r.label].concat(r.values)));
    return '<div class="mh" style="margin-top:6px"><span class="muted small">Values are 2027 published results unless labeled as a projection' + fn("proj") + '. Bonus dollars are illustrative' + fn("illus") + '; rebates are estimates' + fn("rebate") + ' at the bid ratio set on the Diamond Ratings tab' + fn("bidratio") + '.</span>' + csvBtn(downloadName("compare"), csv) + '</div><div class="tw"><table class="cmpt"><thead><tr><th>Measure</th>' + headers.map(h => "<th>" + esc(h) + "</th>").join("") + "</tr></thead><tbody>" +
      metrics.map(r => "<tr" + (r.section ? " class='sec'" : "") + "><td>" + esc(r.label) + "</td>" + r.display.map(d => "<td>" + d + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>";
  }
  function row(label, cols, fmt) {
    return { label, values: cols.map(fmt), display: cols.map(v => esc(fmt(v))) };
  }
  function compareContractRows(cols) {
    const mget = (c, key) => { const m = byKey[key]; return m ? valueOf(c, m, 27) : null; };
    const show = (m, v) => v == null ? "—" : m.fmt === "rate" ? v.toFixed(2) : Math.round(v) + (m.fmt === "pct" ? "%" : "");
    const keys = ["BCS", "COL", "GSD", "CBP", "PCR", "CTM_C", "ADH_DIAB", "ADH_STAT"];
    return [
      row("Name", cols, c => c.name),
      row("Parent", cols, c => c.parent),
      row("Scope", cols, c => scopeLabel(c.scope)),
      row("2027 overall", cols, c => stars(c.ov27)),
      row("2026 overall", cols, c => stars(c.ov26)),
      row("2029 projection", cols, c => c.fit && c.fit.y29 ? stars(c.fit.y29.rating) : "—"),
      row("2030 projection (proposed rule)", cols, c => c.fit && c.fit.y30 ? stars(c.fit.y30.rating) : "—"),
      row("Diamond eligibility", cols, c => c.scope === "local" ? dClass(c.id).label : "Not modeled"),
      row("Plan mix, Dec 2026", cols, c => mixText(c.id)),
      row("County members", cols, c => num(c.mem)),
      row("Oct enrollment", cols, c => num(c.enr)),
      row("Nov enrollment", cols, c => num(c.enr11)),
      row("2027 benchmark bonus adj.", cols, c => c.qbp ? money(cBonus(c, 27)) : "Not an MA bonus"),
      row("2030 benchmark bonus adj. (proj.)", cols, c => c.qbp && c.fit && c.fit.y30 ? money(cBonus(c, 30)) : "—"),
      row("Est. rebate today (bid " + fmtBid(state.bidRatio) + ")", cols, c => (c.scope === "local" || c.scope === "pffs") && RT ? money(cReb(c, 27)) : "—"),
      row("Est. rebate 2030 (projection)", cols, c => c.scope === "local" && RT ? money(cReb(c, 30)) : "—"),
      row("HEDIS group", cols, c => { const v = domainStars(c, "HEDIS", 27); return v == null ? "—" : v.toFixed(2); }),
      row("CAHPS group", cols, c => { const v = domainStars(c, "CAHPS", 27); return v == null ? "—" : v.toFixed(2); }),
      row("Pharmacy group", cols, c => { const v = domainStars(c, "PHARM", 27); return v == null ? "—" : v.toFixed(2); })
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
      row("Est. rebate today (bid " + fmtBid(state.bidRatio) + ")", cols, c => RT ? money(c.kids.filter(k => k.scope === "local").reduce((t, k) => t + cReb(k, 27), 0)) : "—"),
      row("Est. rebate 2030 (projection)", cols, c => RT ? money(c.kids.filter(k => k.scope === "local").reduce((t, k) => t + cReb(k, 30), 0)) : "—"),
      row("Change", cols, c => fmtChg(chg(c.d30, c.d27)))
    ];
  }

  const STARS_METRICS = {
    p30: { label: "Bonus change under the proposed 2030 Star Ratings", get: s => chg(s.d30, s.d27) },
    m4b: { label: "Members in 4-star plans, 2030 projection", get: s => s.m4b },
    m4: { label: "Members in 4-star plans, 2027 published", get: s => s.m4 }
  };
  const DIA_METRICS = {
    adv: { label: "Change in bonus when the state is drawn (simulation average)", get: s => { const a = advOf(s.st); return !s.eligible || !a ? null : chg(a.mean, s.d27); } },
    p30: { label: "Change in bonus when the state is not drawn (2030 Star Ratings)", get: s => chg(s.d30, s.d27) },
    prob: { label: "Probability the state is drawn", get: s => s.eligible ? s.pick[0] / s.pick[1] : null },
    dsh: { label: "Share of members in the D-SNP cohort", get: s => stateCohort(s.st).dShare }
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
    if (metric === "m4" || metric === "m4b" || metric === "dsh") {
      const cuts = [0.1, 0.2, 0.3, 0.4, 0.5];
      let k = 0; while (k < cuts.length && v >= cuts[k]) k++; return "s" + k;
    }
    const cuts = [-0.8, -0.6, -0.4, -0.2, 0];
    let k = 0; while (k < cuts.length && v >= cuts[k]) k++; return "k" + k;
  }
  function ruleLegend(metric) {
    const items = metric === "prob"
      ? [["k0", "16.7%"], ["k1", "18.2%"], ["k3", "25%"], ["k5", "28.6%"]]
      : metric === "m4" || metric === "m4b" || metric === "dsh"
        ? [["s0", "Under 10%"], ["s1", "10–20%"], ["s2", "20–30%"], ["s3", "30–40%"], ["s4", "40–50%"], ["s5", "50%+"]]
        : [["k0", "−80% or more"], ["k1", "−80 to −60%"], ["k2", "−60 to −40%"], ["k3", "−40 to −20%"], ["k4", "−20 to 0%"], ["k5", "Gain"]];
    return '<div class="legend">' + items.map(([k, lab]) => '<span><i style="background:var(--' + k + ')"></i>' + lab + "</span>").join("") + '<span><i style="background:var(--hn)"></i>' + (metric === "p30" || metric === "m4" || metric === "m4b" ? "No data" : "Not eligible") + "</span></div>";
  }
  function stateMap(metricKey, M, label) {
    let svg = '<svg class="map" viewBox="0 0 975 610" role="img" aria-label="' + esc(label) + '"><g>';
    Object.entries(GEO.states).forEach(([p, pair]) => {
      const ab = PRE[p];
      const s = ab && S.states[ab];
      svg += '<path d="' + pair[1] + '" data-a="' + (ab || "") + '" class="a ' + ruleClass(metricKey, s ? M.get(s) : null) + '"/>';
    });
    const pre = S.states[state.ruleState] && S.states[state.ruleState].pre;
    return svg + "</g>" + (pre && GEO.states[pre] ? '<path class="outline" d="' + GEO.states[pre][1] + '"/>' : "") + '<path class="nation" d="' + GEO.nation + '"/></svg>';
  }
  const cohortCache = {};
  function stateCohort(ab) {
    if (cohortCache[ab]) return cohortCache[ab];
    let g = 0, d = 0, x = 0;
    DU.forEach(u => { if (u.st === ab) { if (u.cohort === "D") d += u.mem; else g += u.mem; } });
    Object.entries(DREST).forEach(([k, r]) => { if (k.slice(k.lastIndexOf("|") + 1) === ab) x += Math.max(0, r.mem); });
    const t = g + d + x;
    return (cohortCache[ab] = { g, d, x, dShare: t ? d / t : null });
  }
  function bindStateMap(map, tipFn) {
    bindMap(map, tipFn);
    map.addEventListener("click", e => { const p = e.target.closest("[data-a]"); if (p && S.states[p.dataset.a]) { state.ruleState = p.dataset.a; render(false); } });
  }
  function sortHead(k, label, r) {
    return '<th class="sortable' + (r ? " r" : "") + '" data-sk="' + k + '" tabindex="0" aria-sort="' + (state.ruleSort.k === k ? (state.ruleSort.d > 0 ? "ascending" : "descending") : "none") + '">' + label + (state.ruleSort.k === k ? (state.ruleSort.d > 0 ? " ↑" : " ↓") : "") + "</th>";
  }
  function bindSort() {
    main.querySelectorAll("[data-sk]").forEach(t => {
      const go = () => {
        const k = t.dataset.sk;
        state.ruleSort = { k, d: state.ruleSort.k === k ? -state.ruleSort.d : (k === "state" ? 1 : -1) };
        render(false);
      };
      t.addEventListener("click", go);
      t.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    });
  }

  const LIMITS_STARS = [
    ["Exploratory scenario, not an actuarial forecast", "This is an exploratory policy scenario using frozen 2027 CMS measure scores and cut points; real performance, bids, and cut points will change before 2030."],
    ["Contract level only", "CMS publishes measure scores and stars for whole contracts, never by plan (PBP){fn:pbp}, product, or state. Every projection here is a contract-level number."],
    ["14 of 15 measures (MTM sensitivity included)", "MTM{fn:mtm} comprehensive medication review completion (weight 1), the 15th proposed measure, is not in the public 2027 Star Ratings files. Default omits MTM; use the sensitivity toggle below to test MTM = 1★, 3★, or 5★."],
    ["CAI carried forward", "The 2030 projection drops the reward factor{fn:rf}, applies published CMS 2027 Table 12 Overall CAI by FAC prior to the 4.5-star hold-harmless{fn:hh} check (§ 422.166(f)(2), (g)(1)(ii)), and does not re-estimate CAI on the 15-measure set."],
    ["County-capped CY2027 benchmarks", "Benchmark bonus adjustments use CMS CY2027 county rates (Risk2027.csv, risk score 1.0) including current-law double-bonus counties and Pre-ACA statutory caps. Estimated rebates are shown separately under a fixed-bid scenario{fn:rebmethod}."],
    ["Proposed, not final", "<a href='" + RULE_URL + "'>" + RULE_CITE + "</a> is a proposed rule published November 25, 2026. Employer (EGWP) and D-SNP contracts stay in this view: they are still rated and still earn the quality bonus."]
  ];
  const LIMITS_DIAMOND = [
    ["Implementation timeline (CY 2029–2032)", "Under proposed § 516.200(b)–(c) and § 516.600(j)(2), model participation and double-bonus elimination start in CY 2029, transitional QBP payments continue in CY 2029–2031, first Diamond Ratings display in CY 2031 (MY 2029), and first Diamond-based payments begin in CY 2032. Dollar comparisons here show an illustrative CY 2032 Diamond scenario against proposed 2030 Star Ratings on frozen 2027 performance."],
    ["Simulated 12 states (not yet selected)", "CMS has not announced the 12 mandatory states; they will be drawn from the 7 PCA strata (§ 516.100(e)(1)). The 5th–95th band reflects state-selection variability only across 10,000 simulated draws, not performance or bid uncertainty."],
    ["QI measures (C29/D04) discrete-Star fallback", "CMS public measure files omit raw numeric scores for Health Plan QI (C29) and Drug Plan QI (D04). Together they carry 10 of 37 points (27.0% of 14-measure Diamond weight) and are mapped from 5 discrete star integers (0, 25, 50, 75, 100), creating coarser clustering than CMS’s continuous rescaling."],
    ["Missing 15th measure & C14 weighting", "MTM{fn:mtm} CMR completion (weight 1) is omitted from public 2027 files, so 14 of 15 measures are scored (two units sit at the borderline of 6 non-improvement measures vs. 7 required with MTM under § 516.215(d)(1)). Controlling High Blood Pressure (C14, updated to BPC-E) is weighted at 1 for its first year in CY 2031 Diamond Ratings (reverting to 3 in CY 2032+), versus 3 in proposed 2030 Star Ratings."],
    ["County-capped CY2027 benchmarks & fixed bids", "Benchmark bonus adjustments use CMS CY2027 county rates (Risk2027.csv, risk score 1.0), capped at each county’s Pre-ACA cap before enrollment weighting, with double-bonus in Star Ratings and eliminated in ADVaNCE MA (§ 516.600(j)(2)). Estimated rebates are shown separately under a fixed-bid scenario{fn:rebmethod}."],
    ["2-org close-score drafting anomaly", "Proposed § 516.230(c)(2)(iii) awards a 60% rebate to two-organization state-cohorts within 0.2 Diamonds when at/above or straddling cohort average, versus 65% when both are below average. Stars Desk implements the proposed regulatory text verbatim."],
    ["Contract-level scores, mixed D-SNP splits & unrated contracts", "CMS publishes scores only at the contract level, applied across states and split D-SNP pieces (§ 516.150(b)(2)). Eligible unrated Local CCP/PFFS contracts are pooled with their parent’s state-cohort or entered as standalone +3.5 pts / 65% participants (§ 516.230(b)(4)/(c)(4))."],
    ["Medicaid opt-outs & suppressed cells", "State Medicaid agencies may opt all D-SNPs out (§ 516.100(c)) or request delayed participation (§ 516.100(c)(7)); use the toggles below to test opt-outs. CMS enrollment files suppress cells of 10 or fewer members for privacy."],
    ["Enrollment timing", "Cohort shares come from December 2026 plan-level enrollment, applied to October 2026 county members. 2029 plan offerings are unknown. A contract with employer plans but no individual plans in the CY2027 landscape is treated as employer-only."],
    ["Local MA only", "Regional PPOs are ineligible by rule. The four rated PFFS contracts and Section 1876 cost plans stay out of the dollar totals, as elsewhere on this site."],
    ["Proposed, not final", "<a href='" + RULE_URL + "'>" + RULE_CITE + "</a> is a proposed rule published November 25, 2026. Eligibility, cohorts, scoring, and payment can all change in the final rule."],
    ["Parent organizations", "CMS’s 2026 files list Independent Health separately. Stars Desk groups its contracts under MVP Health Care, following their completed December 8, 2026 affiliation (<a href='" + AFFIL_URL + "'>MVP announcement</a>). Later CMS files may list them differently."]
  ];

  function measureSetTable() {
    const keep = measures.filter(m => m.w30 != null).sort((a, b) => b.w30 - a.w30 || a.code.localeCompare(b.code));
    const leaving = measures.filter(m => m.w30 == null);
    const csv = [["Code", "Measure", "Group", "2027 weight", "2030 proposed weight"]];
    keep.forEach(m => csv.push([m.code, m.name, S.domains[m.domain], m.w27, m.w30]));
    csv.push(["—", "MTM Program Completion Rate for CMR", "Pharmacy", "", "Not in public 2027 files"]);
    const totW = keep.reduce((t, m) => t + m.w30, 0);
    return '<div class="mh"><div><div class="kicker">Proposed measures</div><h3>15 measures remain; ' + leaving.length + " of today’s " + measures.length + " leave</h3></div>" + csvBtn(downloadName("2030-measures"), csv) + "</div>" +
      "<div class='tw'><table><thead><tr><th>Measure</th><th>Group</th><th class='r'>2027 weight</th><th class='r'>2030 weight</th><th>Share of 2030 weight</th></tr></thead><tbody>" +
      keep.map(m => "<tr><td><span class='muted'>" + m.code + "</span> " + esc(m.name) + "</td><td>" + esc(S.domains[m.domain]) + "</td><td class='r'>" + m.w27 + "</td><td class='r'><b>" + m.w30 + "</b></td><td><span class='hbar'><i style='width:" + (100 * m.w30 / 5).toFixed(0) + "%'></i></span> " + pct(m.w30 / totW) + "</td></tr>").join("") +
      "<tr class='muted'><td>MTM" + fn("mtm") + " Program Completion Rate for CMR</td><td>Pharmacy</td><td class='r'>—</td><td class='r'>—</td><td>Not in the public 2027 files; omitted</td></tr>" +
      "</tbody></table></div>";
  }

  function renderStars() {
    const today = S.meta.national.today;
    const p30 = state.mtm === "omit" ? S.meta.national.p30 : (S.meta.national.p30 + local.reduce((t, c) => {
      if (!c.fit || !c.fit.y30) return t;
      const bCur = cBonus(c, 30);
      const sv = state.mtm; state.mtm = "omit";
      const bDef = cBonus(c, 30);
      state.mtm = sv;
      return t + (bCur - bDef);
    }, 0));
    const q = nationalQuality();
    const M = STARS_METRICS[state.starsMetric] || STARS_METRICS.p30;
    const list = Object.values(S.states).slice();
    const keyFn = { state: r => r.name, mem: r => r.mem, d27: r => r.d27, c30: r => chg(r.d30, r.d27) == null ? 9 : chg(r.d30, r.d27), m4: r => r.m4b }[state.ruleSort.k] || (r => r.mem);
    list.sort((a, b) => { const x = keyFn(a), y = keyFn(b); return (x > y ? 1 : x < y ? -1 : 0) * state.ruleSort.d; });
    const csv = [["State", "Members", "Benchmark bonus today", "Benchmark bonus 2030 proj.", "Change", "Share 4+ today", "Share 4+ in 2030"]];
    list.forEach(r => csv.push([r.name, r.mem, r.d27, r.d30, chg(r.d30, r.d27), r.m4, r.m4b]));
    const losers = local.filter(c => { const r = r30Of(c); return c.ov27 >= 4 && r != null && r < 4; }).sort((a, b) => (b.mem || 0) - (a.mem || 0));
    const gainers = local.filter(c => { const r = r30Of(c); return c.ov27 < 4 && r != null && r >= 4; });
    const lcsv = [["Contract", "Name", "Parent", "County members", "2027", "2030 projection", "Benchmark bonus today", "Benchmark bonus 2030", "Diamond eligibility"]];
    losers.forEach(c => lcsv.push([c.id, c.name, c.parent, c.mem, c.ov27, r30Of(c), Math.round(cBonus(c, 27)), 0, dClass(c.id).label]));
    const drop = chg(p30, today);
    const ria = S.meta && S.meta.riaCheck;
    const mtmOpts = [["omit", "Omit MTM (14 measures, default)"], ["1", "Assume MTM = 1★"], ["3", "Assume MTM = 3★"], ["5", "Assume MTM = 5★"]];
    const mtmBar = '<div class="card mt"><div class="cl"><span><b>15th measure (MTM CMR, weight 1) sensitivity</b></span><div class="toggle" role="group" aria-label="MTM CMR sensitivity">' +
      mtmOpts.map(([k, lbl]) => '<button type="button" data-mtm="' + k + '" class="' + (state.mtm === k ? "on" : "") + '" aria-pressed="' + (state.mtm === k) + '">' + lbl + "</button>").join("") +
      "</div></div>" + (ria ? "<p class='muted small mt-s'>CMS RIA sanity check (all " + ria.ratedContracts + " rated contracts, default 14 measures with 2027 Table 12 CAI): <b>" + ria.dropPct + "%</b> drop a half-star or more (CMS RIA ~58%) and <b>" + ria.loseQbpPctOfAll + "%</b> lose QBP (CMS RIA ~20%).</p>" : "") + "</div>";
    main.innerHTML =
      "<div class='kicker'>Proposed Star Ratings · CY2028 proposed rule (exploratory scenario)</div>" +
      "<h1>Under frozen 2027 performance, proposed 2030 Star Ratings reduce benchmark bonus adjustments by about " + Math.abs(Math.round(drop * 100)) + "%</h1>" +
      "<p class='lede'>An exploratory scenario of the Star Rating changes in <a href='" + RULE_URL + "'>" + RULE_CITE + "</a>: 15 measures with new weights, no reward factor" + fn("rf") + ", published 2027 Table 12 CAI carried forward, and hold-harmless" + fn("hh") + " only at 4.5 stars and above. 2027 measure results are held constant and every contract stays in, including employer-group (EGWP)" + fn("egwp") + " and D-SNP" + fn("snp") + " contracts. The separate ADVaNCE MA" + fn("advance") + " Diamond model (first Diamond payments in CY 2032) is on the <a href='#/diamond'>Diamond Ratings</a> tab.</p>" +
      limitsPanel("What this scenario can’t see", LIMITS_STARS) +
      mtmBar +
      '<div class="kpis">' +
      kpi("Quality bonus today" + fn("qbp"), moneyFull(today), "2027 Star Ratings · local MA · illustrative" + fn("illus")) +
      kpi("Proposed 2030 Star Ratings", moneyFull(p30), "<span class='neg'>" + fmtChg(drop) + "</span> vs today") +
      kpi("Members in 4-star plans", pct(q.m4) + " → " + pct(q.m4b), "of " + (q.mem / 1e6).toFixed(1) + "M county-reported members") +
      kpi("Contracts at 4 stars or higher", q.c4 + " → " + q.c4b, "of " + q.n + " local contracts · " + gainers.length + " gain, " + losers.length + " lose") +
      "</div>" +
      '<div class="grid-2 mt"><div class="card"><div class="kicker">National quality bonus</div><h3>Bonus dollars fall from ' + money(today) + " to " + money(p30) + "</h3>" +
      barRow("Today, 2027 Star Ratings", today, null, "var(--navy)", "100%") +
      barRow("2030 projection, proposed Star Ratings", p30, drop, "var(--accent)", Math.max(0, Math.min(100, 100 * p30 / today)).toFixed(1) + "%") +
      '<div class="facts"><span>Members in 4.5-star plans <b>' + pct(q.m45) + " → " + pct(q.m45b) + "</b></span><span><b>" + (q.mem / 1e6).toFixed(2) + " million</b> county-reported members</span></div>" +
      srcLine("Official CMS 2027 Star Ratings &amp; Table 12 CAI; CMS CY2027 county benchmarks (Risk2027.csv, risk score 1.0); modeled 2030 scenario.") + "</div>" +
      '<div class="card">' + measureSetTable() + srcLine("Proposed weights from " + RULE_CITE + "; 2027 weights from the CMS 2027 Star Ratings technical notes.") + "</div></div>" +
      '<div class="sect"><div class="kicker">By state</div><h2>Where the proposed Star Ratings bite hardest</h2></div>' +
      '<div class="grid-2"><div class="card"><div class="mh"><label class="inline">Map shows <select id="sm">' + Object.entries(STARS_METRICS).map(([k, m]) => '<option value="' + k + '">' + esc(m.label) + "</option>").join("") + '</select></label><span class="muted small">Select a state</span></div>' + stateMap(state.starsMetric, M, M.label) + ruleLegend(state.starsMetric) + srcLine("Local MA only; regional PPO, PFFS and cost plans are excluded from dollar totals.") + "</div>" +
      '<div class="card"><div class="mh"><h3>All states</h3>' + csvBtn(downloadName("stars-states"), csv) + "</div><div class='tw' style='max-height:520px'><table><thead><tr>" + sortHead("state", "State") + sortHead("mem", "Members", 1) + sortHead("d27", "Bonus today", 1) + sortHead("c30", "2030 projection", 1) + sortHead("m4", "4-star share", 1) + "</tr></thead><tbody>" +
      list.map(r => {
        const c30 = chg(r.d30, r.d27);
        return "<tr class='click" + (r.st === state.ruleState ? " sel" : "") + "' data-rs='" + r.st + "' tabindex='0'><td>" + esc(r.name) + "</td><td class='r'>" + num(r.mem) + "</td><td class='r'>" + money(r.d27) + "</td><td class='r'>" + money(r.d30) + " <span class='" + clsChg(c30) + "'>" + fmtChg(c30) + "</span></td><td class='r'>" + pct(r.m4) + " → " + pct(r.m4b) + "</td></tr>";
      }).join("") + "</tbody></table></div></div></div>" +
      rebateCard("stars") +
      starsParentSection() +
      '<div class="card mt"><div class="mh"><div><div class="kicker">Contracts</div><h3>' + losers.length + " local contracts at 4 stars or higher today would fall below 4 in the 2030 projection</h3></div>" + csvBtn(downloadName("stars-losing-4"), lcsv) + "</div>" +
      "<div class='tw' style='max-height:460px'><table><thead><tr><th>Contract</th><th>Plan</th><th class='r'>Members</th><th class='r'>2027 → 2030</th><th class='r'>Bonus today</th><th>Diamond eligibility</th></tr></thead><tbody>" +
      losers.slice(0, 40).map(c => "<tr><td><a href='#/contract/" + c.id + "'>" + c.id + "</a></td><td>" + esc(c.name) + "<div class='muted'>" + esc(c.parent) + "</div></td><td class='r'>" + num(c.mem) + "</td><td class='r'>" + stars(c.ov27) + " → <b>" + stars(r30Of(c)) + "</b></td><td class='r'>" + money(cBonus(c, 27)) + "</td><td>" + classPill(c.id) + "</td></tr>").join("") +
      "</tbody></table></div>" + (losers.length > 40 ? "<p class='muted small'>Largest 40 by members. The CSV has all " + losers.length + ".</p>" : "") + srcLine("CMS 2027 Star Ratings data tables; Stars Desk 2030 projection. Diamond eligibility from CMS December 2026 plan-level enrollment and the CY2027 landscape.") + "</div>";

    const sm = document.getElementById("sm");
    bindStateSelect("sstate", "spar");
    bindRebate();
    sm.value = state.starsMetric;
    sm.addEventListener("change", e => { state.starsMetric = e.target.value; render(false); });
    bindSort();
    main.querySelectorAll("tr[data-rs]").forEach(r => {
      const go = () => { state.ruleState = r.dataset.rs; render(false); const el = document.getElementById("spar"); if (el) el.scrollIntoView({ block: "start" }); };
      r.addEventListener("click", go);
      r.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
    });
    bindStateMap(main.querySelector("svg.map"), ab => {
      const s = S.states[ab];
      if (!s) return "";
      return "<b>" + esc(s.name) + "</b><br>Today " + money(s.d27) + "<br>2030 projection " + money(s.d30) + " " + fmtChg(chg(s.d30, s.d27)) + "<br><span class='muted'>4-star share " + pct(s.m4) + " → " + pct(s.m4b) + "</span>";
    });
    main.querySelectorAll("[data-mtm]").forEach(b => b.addEventListener("click", () => { state.mtm = b.dataset.mtm; render(true); }));
    bindCsv(main);
  }
  function starsParentSection() {
    const ab = state.ruleState;
    const st = S.states[ab];
    if (!st) return '<div class="card mt pickstate-card" id="spar"><div class="kicker">Parent organizations by state</div><h2 class="pickstate-h">Choose a state to compare its parent organizations under the proposed Star Ratings</h2><p>Pick a state below, or click one on the map or in the table above, to see each parent organization’s rating and bonus today and under the proposed Star Ratings.</p><label class="pickstate-label">State ' + stateSelectHtml("sstate", "") + "</label></div>";
    const rows = S.units.filter(u => u.st === ab).slice().sort((a, b) => b.mem - a.mem);
    const csv = [["Parent", "Contracts", "Members", "Stars today", "Stars 2030", "Bonus today", "Bonus 2030", "Est. rebate today", "Est. rebate 2030", "Bid ratio %"]];
    rows.forEach(u => csv.push([u.parent, u.ids.join(" "), u.mem, u.s27, u.s30, u.d27, u.d30, Math.round(psReb(u.parent, ab, 27)), Math.round(psReb(u.parent, ab, 30)), state.bidRatio]));
    return '<div class="card mt" id="spar"><div class="mh"><div><div class="kicker">Parent organizations · ' + esc(st.name) + '</div><h3>' + rows.length + " parent organizations: quality bonus " + money(st.d27) + " today → " + money(st.d30) + " under the proposed Star Ratings</h3>" + dvCaption() + "</div>" + csvBtn(downloadName("stars-" + ab), csv) + "</div>" +
      "<div class='tw' style='max-height:480px'><table><thead><tr><th>Parent organization</th><th class='r'>Members</th><th class='r'>Stars today → 2030" + fn("mw") + "</th><th class='r'>Today</th><th class='r'>2030 projection" + fn("proj") + "</th></tr></thead><tbody>" +
      rows.map(u => { const a = psReb(u.parent, ab, 27), b = psReb(u.parent, ab, 30), X27 = dv(u.d27, a), X30 = dv(u.d30, b); return "<tr><td><b>" + esc(u.parent) + "</b><div class='muted'>" + u.ids.map(id => "<a href='#/contract/" + id + "'>" + id + "</a>").join(", ") + "</div></td><td class='r'>" + num(u.mem) + "</td><td class='r'>" + (u.s27 != null ? u.s27.toFixed(2) : "—") + " → " + (u.s30 != null ? u.s30.toFixed(2) : "—") + "</td><td class='r'>" + money(X27) + "</td><td class='r'>" + money(X30) + " <span class='" + clsChg(X30 - X27) + "'>" + fmtChg(chg(X30, X27)) + "</span></td></tr>"; }).join("") +
      "</tbody></table></div><p class='muted small'>Stars are member-weighted across each parent’s local contracts in the state, including employer-group and D-SNP contracts. <a href='#/diamond?state=" + ab + "'>See " + esc(st.name) + " under the ADVaNCE Diamond model →</a></p></div>";
  }

  function barRow(label, value, change, color, width, p5, p95, today) {
    const whisker = p5 != null ? '<div class="whisker" style="left:' + (100 * p5 / today).toFixed(1) + "%;width:" + (100 * (p95 - p5) / today).toFixed(1) + '%" title="5th–95th percentile"></div>' : "";
    return '<div class="sbar"><span>' + label + '</span><div class="track"><div class="fill" style="width:' + width + ";background:" + color + '"></div>' + whisker + '</div><b>' + money(value) + (change == null ? "" : " <span class='" + clsChg(change) + "'>" + fmtChg(change) + "</span>") + "</b></div>";
  }
  function histogram(nat) {
    const H = nat.hist || [];
    if (!H.length) return "";
    const hx = Math.max.apply(null, H.map(h => h[2]));
    const lo = H[0][0], hi = H[H.length - 1][1], W = 520, HH = 120;
    const X = v => 16 + (W - 32) * (v - lo) / (hi - lo);
    let svg = '<svg class="hist" viewBox="0 0 ' + W + " " + (HH + 30) + '" role="img" aria-label="Distribution of the national bonus across simulated draws">';
    H.forEach(([a, b, n]) => {
      const h = (HH - 24) * n / hx;
      svg += '<rect x="' + (X(a) + 1) + '" y="' + (HH - h) + '" width="' + Math.max(1, X(b) - X(a) - 2) + '" height="' + h + '" fill="var(--navy2)" opacity="0.85"><title>' + money(a) + "–" + money(b) + ": " + n + " draws</title></rect>";
    });
    svg += '<line x1="16" x2="' + (W - 16) + '" y1="' + HH + '" y2="' + HH + '" stroke="var(--line2)"/>';
    svg += '<text x="16" y="' + (HH + 16) + '" font-size="11" fill="var(--muted)">' + money(lo) + '</text><text x="' + (W - 16) + '" y="' + (HH + 16) + '" font-size="11" text-anchor="end" fill="var(--muted)">' + money(hi) + "</text>";
    svg += '<line x1="' + X(nat.mean) + '" x2="' + X(nat.mean) + '" y1="8" y2="' + HH + '" stroke="var(--accent)" stroke-width="2"/>';
    svg += '<text x="' + (X(nat.mean) + 4) + '" y="14" font-size="11" fill="var(--ink)">Average ' + money(nat.mean) + "</text></svg>";
    return svg;
  }
  function nationalQuality() {
    let mem = 0, m4 = 0, m45 = 0, m4b = 0, m45b = 0, c4 = 0, c4b = 0;
    local.forEach(c => {
      const w = c.mem || 0;
      mem += w;
      if (c.ov27 >= 4) { m4 += w; c4++; }
      if (c.ov27 >= 4.5) m45 += w;
      const r = r30Of(c);
      if (r != null && r >= 4) { m4b += w; c4b++; }
      if (r != null && r >= 4.5) m45b += w;
    });
    return { mem, m4: mem ? m4 / mem : null, m45: mem ? m45 / mem : null, m4b: mem ? m4b / mem : null, m45b: mem ? m45b / mem : null, c4, c4b, n: local.length };
  }

  function renderDiamond() {
    if (!DM) { main.innerHTML = "<p>The Diamond data file (data/diamond.js) did not load.</p>"; return; }
    const nat = natNow();
    const today = S.meta.national.today, p30 = S.meta.national.p30, mean = nat.mean;
    const M = DIA_METRICS[state.diaMetric] || DIA_METRICS.adv;
    const sm = DM.summary.members;
    const totMem = (sm.G || 0) + (sm.D || 0) + (sm.X || 0);
    const draws = (state.simRun ? state.simRun.N : DM.meta.draws).toLocaleString();
    const opt = state.optOut;
    const stale = opt.length && (!state.simRun || JSON.stringify(state.simRun.optOut || []) !== JSON.stringify(opt.slice().sort()));
    const scenario = state.pick.length === 12 ? SIMULATE(DSD, { N: 1, seed: state.simSeed || 1, fixedStates: state.pick.slice(), optOut: opt }) : null;
    const expIn12 = DU.reduce((t, u) => {
      if (u.cohort === "D" && opt.indexOf(u.st) >= 0) return t;
      const stInfo = S.states[u.st];
      const p = scenario ? (state.pick.indexOf(u.st) >= 0 ? 1 : 0) : (stInfo && stInfo.eligible ? stInfo.pick[0] / stInfo.pick[1] : 0);
      return t + u.mem * p;
    }, 0);
    const bars =
      barRow("Today, 2027 Star Ratings (baseline)", today, null, "var(--navy)", "100%") +
      barRow("Proposed 2030 Star Ratings counterfactual (no ADVaNCE)", p30, chg(p30, today), "var(--slate)", (100 * p30 / today).toFixed(1) + "%") +
      barRow("Illustrative CY2032 ADVaNCE scenario (12 simulated states)", mean, chg(mean, today), "var(--accent)", Math.max(0, Math.min(100, 100 * mean / today)).toFixed(1) + "%", nat.p5, nat.p95, today);
    const groups = S.meta.groups.map(([g, sts, k]) => {
      const n = sts.filter(s => state.pick.indexOf(s) >= 0).length;
      return '<div class="pickgrp"><span class="pg-h"><b>Group ' + g + "</b> <span class='muted'>pick " + k + (n ? " · " + n + " picked" : "") + "</span></span><span>" +
        sts.slice().sort().map(s => {
          const on = state.pick.indexOf(s) >= 0;
          const full = !on && n >= k;
          return '<button type="button" class="chip' + (on ? " on" : "") + '" data-p="' + s + '"' + (full ? " disabled" : "") + ' aria-pressed="' + on + '">' + s + "</button>";
        }).join("") + "</span></div>";
    }).join("");
    const list = Object.values(S.states).map(s => {
      const a = advOf(s.st);
      const picked = scenario && state.pick.indexOf(s.st) >= 0;
      const sc = scenario ? (picked && scenario.states[s.st] ? scenario.states[s.st][1] : s.d30) : null;
      return Object.assign({}, s, { adv: a, sc, picked, coh: stateCohort(s.st) });
    });
    const keyFn = {
      state: r => r.name, mem: r => r.mem, d27: r => r.d27, c30: r => chg(r.d30, r.d27) == null ? 9 : chg(r.d30, r.d27),
      adv: r => r.adv ? chg(r.adv.mean, r.d27) : 9, p: r => r.eligible ? r.pick[0] / r.pick[1] : -1, dsh: r => r.coh.dShare == null ? -1 : r.coh.dShare
    }[state.ruleSort.k] || (r => r.mem);
    list.sort((a, b) => { const x = keyFn(a), y = keyFn(b); return (x > y ? 1 : x < y ? -1 : 0) * state.ruleSort.d; });
    const csv = [["State", "Group", "Chance picked", "Members", "General Enrollment members", "D-SNP members", "Outside the model", "D-SNP opt-out (scenario)", "Bonus today", "Bonus 2030 if not picked", "ADVaNCE average", "ADVaNCE p5", "ADVaNCE p95"]];
    list.forEach(r => csv.push([r.name, r.eligible ? "Group " + r.group : "Not eligible", r.eligible ? (r.pick[0] / r.pick[1]) : "", r.mem, r.coh.g, r.coh.d, r.coh.x, opt.indexOf(r.st) >= 0 ? "yes" : "", r.d27, r.d30, r.adv ? r.adv.mean : "", r.adv ? r.adv.p5 : "", r.adv ? r.adv.p95 : ""]));
    const cls = DM.summary.classes;
    const clsRows = [
      ["General Enrollment only", (cls.general || 0), "General Enrollment cohort"],
      ["D-SNP only", (cls.dsnp || 0), "D-SNP cohort"],
      ["Mixed plan types", (cls.mixed || 0), "Ineligible plans come out of the weights; D-SNPs split to their own cohort"],
      ["Employer-only (EGWP)", (cls.egwp || 0), "Out of Diamond (§ 516.100(b)(2)(iv))"],
      ["Employer-only from 2027", (cls.egwp27 || 0), "Out of Diamond: employer plans, no individual plans in the CY2027 landscape"],
      ["Ineligible plan types only (I-SNP, MSA)", (cls.ineligible || 0), "Out of Diamond (§ 516.100(b)(2))"],
      ["No published plan cells", (cls.unknown || 0), "Treated as General Enrollment"]
    ];
    const ccsv = [["Contract", "Name", "Parent", "2027 overall", "Diamond eligibility", "Treatment", "Plan mix Dec 2026 (published cells)", "In CY2027 landscape"]];
    local.forEach(c => ccsv.push([c.id, c.name, c.parent, c.ov27, dClass(c.id).label, dClass(c.id).treat, mixText(c.id), DCON[c.id] && DCON[c.id].in27 ? "yes" : "no"]));
    const splitN = local.filter(c => { const d = DCON[c.id]; return d && d.mix && d.mix.D && (d.mix.G || d.mix.C) && !d.egwp27; }).length;
    const hist = histogram(nat);

    main.innerHTML =
      "<div class='kicker'>Diamond Ratings · Illustrative CY2032 ADVaNCE MA scenario (12 simulated states)</div>" +
      "<h1>Illustrative CY2032 Diamond scenario shifts benchmark bonus adjustments by about " + (mean >= p30 ? "+" : "−") + money(Math.abs(mean - p30)) + "/yr vs. proposed 2030 Star Ratings</h1>" +
      "<p class='lede'>Under <a href='" + RULE_URL + "'>" + RULE_CITE + "</a> (proposed 42 CFR part 516), ADVaNCE MA" + fn("advance") + " participation and double-bonus elimination begin in <b>CY 2029</b>, transitional QBP payments continue in <b>CY 2029–2031</b>, first Diamond Ratings display in <b>CY 2031</b> (MY 2029), and first Diamond-based payments begin in <b>CY 2032</b> (§ 516.200(b)–(c)). In 12 simulated states" + fn("picked") + " (CMS has not announced the states), each parent organization is scored within its state and cohort" + fn("cohort") + " (General Enrollment or D-SNP" + fn("snp") + ") and paid on relative Diamond score distance from the state-cohort min/max (3+ orgs). EGWP" + fn("egwp") + ", I-SNP, MSA, and regional PPO" + fn("types") + " plans remain on Star Ratings (§ 516.100(b)(2)).</p>" +
      '<div class="card mt pickcard"><div class="kicker">Scenario · Build a 12-state set</div><h3>' + (scenario ? "Your 12 states: national bonus " + money(scenario.nat.mean) + " (" + fmtChg(chg(scenario.nat.mean, today)) + " vs today)" : "Choose 2 from each of groups 1–5 and 1 from each of groups 6–7") + "</h3>" + groups +
      '<div class="mt-s"><button type="button" class="ghost" id="prand">Random eligible draw</button> <button type="button" class="ghost" id="pclr">Clear</button> <span class="muted small">' + (scenario ? "The scenario column and parent table show this one draw." : (12 - state.pick.length) + " more to pick") + "</span></div></div>" +
      '<div class="sect"><div class="kicker">By state</div><h2>Picked versus not picked, state by state</h2></div>' +
      '<div class="grid-2"><div class="card"><div class="mh"><label class="inline">Map shows <select id="dm">' + Object.entries(DIA_METRICS).map(([k, m]) => '<option value="' + k + '">' + esc(m.label) + "</option>").join("") + '</select></label><span class="muted small">Select a state</span></div>' + stateMap(state.diaMetric, M, M.label) + ruleLegend(state.diaMetric) + srcLine("Alaska (fewer than 1,000 eligible enrollees) and the territories are not eligible (§ 516.100(e)).") + "</div>" +
      '<div class="card"><div class="mh"><h3>All states</h3>' + csvBtn(downloadName("diamond-states"), csv) + "</div><div class='tw' style='max-height:560px'><table><thead><tr>" + sortHead("state", "State") + sortHead("p", "Chance" + fn("chance"), 1) + sortHead("d27", "Today", 1) + sortHead("c30", "Not picked", 1) + sortHead("adv", "If picked" + fn("ifpicked"), 1) + (scenario ? "<th class='r'>Your Diamond scenario</th>" : "") + sortHead("dsh", "D-SNP share", 1) + "</tr></thead><tbody>" +
      list.map(r => {
        const c30 = chg(r.d30, r.d27);
        const cad = r.adv ? chg(r.adv.mean, r.d27) : null;
        return "<tr class='click" + (r.st === state.ruleState ? " sel" : "") + "' data-rs='" + r.st + "' tabindex='0'><td>" + esc(r.name) + (r.picked ? " <span class='pill'>Picked</span>" : "") + (opt.indexOf(r.st) >= 0 ? " <span class='pill warn'>D-SNP opt-out</span>" : "") + "<div class='muted'>" + (r.eligible ? "Group " + r.group : "Not eligible") + "</div></td><td class='r'>" + (r.eligible ? (100 * r.pick[0] / r.pick[1]).toFixed(1) + "%" : "—") + "</td><td class='r'>" + money(r.d27) + "</td><td class='r'>" + money(r.d30) + " <span class='" + clsChg(c30) + "'>" + fmtChg(c30) + "</span></td><td class='r'>" + (r.adv ? money(r.adv.mean) + " <span class='" + clsChg(cad) + "'>" + fmtChg(cad) + "</span><div class='muted'>" + money(r.adv.p5) + " – " + money(r.adv.p95) + "</div>" : "—") + "</td>" +
          (scenario ? "<td class='r'><b>" + money(r.sc) + "</b></td>" : "") + "<td class='r'>" + pct(r.coh.dShare) + "</td></tr>";
      }).join("") + "</tbody></table></div></div></div>" +
      diaParentSection(scenario) +
      '<div class="sect" id="dnational"><div class="kicker">National impacts</div><h2>National Diamond Ratings picture, eligibility, and rebate estimate</h2></div>' +
      limitsPanel("Methodology limits &amp; disclosures", LIMITS_DIAMOND) +
      '<div class="kpis">' +
      kpi("Benchmark bonus today" + fn("qbp"), moneyFull(today), "2027 Star Ratings · CY2027 county rates" + fn("illus")) +
      kpi("Proposed 2030 Star Ratings counterfactual", moneyFull(p30), "<span class='neg'>" + fmtChg(chg(p30, today)) + "</span> vs today · no ADVaNCE") +
      kpi("Illustrative CY2032 ADVaNCE (12 states)" + fn("picked"), moneyFull(mean), "State-selection variability only: 5th–95th " + money(nat.p5) + "–" + money(nat.p95)) +
      kpi("Potentially eligible nationally", pct((sm.G + sm.D) / totMem), (sm.G / 1e6).toFixed(1) + "M General · " + (sm.D / 1e6).toFixed(1) + "M D-SNP · " + (sm.X / 1e6).toFixed(1) + "M outside") +
      kpi(scenario ? "In your 12 selected states" : "Expected in 12 selected states", pct(expIn12 / totMem), (expIn12 / 1e6).toFixed(2) + "M members" + (opt.length ? " · " + opt.length + " D-SNP opt-out" + (opt.length === 1 ? "" : "s") : " · no D-SNP opt-outs")) +
      "</div>" +
      '<div class="grid-2 mt"><div class="card"><div class="kicker">National quality bonus</div><h3>Which states are drawn has little effect on the national total</h3>' + bars + hist +
      "<p class='muted small'>There are " + S.meta.combos.toLocaleString() + " ways to pick 2 states from each of groups 1–5 and 1 from each of groups 6–7" + fn("groups") + " (§ 516.100(e)(1)). In " + draws + " draws the national bonus ran from " + money(nat.min) + " to " + money(nat.max) + "; 90% fell between " + money(nat.p5) + " and " + money(nat.p95) + ".</p>" +
      '<div class="noprint runbox"><label><input type="radio" name="simseed" value="pub" checked> Same seed (2026)</label> <label><input type="radio" name="simseed" value="new"> New random seed</label> ' +
      '<button type="button" class="ghost" id="simgo"' + (state.simBusy ? " disabled" : "") + '>Run 10,000 draws</button> <span class="muted small" id="simstat">' + esc(state.simLabel) + "</span></div>" +
      srcLine("Stars Desk simulation of proposed §§ 516.200–516.230 on 2027 measure results; CMS county and plan enrollment.") + "</div>" +
      '<div class="card"><div class="kicker">Eligibility and cohorts</div><h3>' + pct(sm.X / totMem) + " of local MA members sit in plans the model excludes" + fn("outside") + "</h3>" +
      "<p class='small'>Every local rated contract is classified from CMS’s December 2026 plan-level enrollment (employer plans have 800-series plan IDs) and SNP Comprehensive Report, then checked against the CY2027 landscape. " + splitN + " contracts mix D-SNPs with other plans and would be split" + fn("split") + "; the D-SNP piece gets a new contract number (§ 516.150(b)(2)) and is assumed to score like its parent.</p>" +
      "<div class='tw'><table><thead><tr><th>Contract type (local, rated)</th><th class='r'>Contracts</th><th>Treatment</th></tr></thead><tbody>" +
      clsRows.filter(r => r[1]).map(r => "<tr><td>" + r[0] + "</td><td class='r'>" + r[1] + "</td><td class='small'>" + r[2] + "</td></tr>").join("") + "</tbody></table></div>" +
      "<div class='cohortbar' aria-label='Members by cohort'><i style='width:" + (100 * sm.G / totMem).toFixed(1) + "%;background:var(--navy)' title='General Enrollment'></i><i style='width:" + (100 * sm.D / totMem).toFixed(1) + "%;background:var(--accent)' title='D-SNP'></i><i style='width:" + (100 * sm.X / totMem).toFixed(1) + "%;background:var(--hn)' title='Outside the model'></i></div>" +
      "<div class='legend'><span><i style='background:var(--navy)'></i>General Enrollment " + num(sm.G) + "</span><span><i style='background:var(--accent)'></i>D-SNP " + num(sm.D) + "</span><span><i style='background:var(--hn)'></i>Outside the model " + num(sm.X) + "</span></div>" +
      '<div class="mh mt-s"><span class="muted small">Look up any contract in the Directory or on its contract page.</span>' + csvBtn(downloadName("diamond-eligibility"), ccsv) + "</div>" +
      srcLine("CMS CPSC enrollment Dec 2026; CMS SNP Comprehensive Report Dec 2026; CMS CY2027 Landscape (Dec 14, 2026 refresh); proposed § 516.100(b), § 516.5, § 516.150(b)(2).") + "</div></div>" +
      nationalRebateCard() +
      parentDrill(scenario);
    const dm = document.getElementById("dm");
    dm.value = state.diaMetric;
    dm.addEventListener("change", e => { state.diaMetric = e.target.value; render(false); });
    bindSort();
    main.querySelectorAll("tr[data-rs]").forEach(r => {
      const go = () => { state.ruleState = r.dataset.rs; render(false); const el = document.getElementById("dpar"); if (el) el.scrollIntoView({ block: "start" }); };
      r.addEventListener("click", go);
      r.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
    });
    main.querySelectorAll("[data-p]").forEach(b => b.addEventListener("click", () => {
      const s = b.dataset.p;
      const g = S.meta.groups.find(x => x[1].indexOf(s) >= 0);
      if (state.pick.indexOf(s) >= 0) state.pick = state.pick.filter(x => x !== s);
      else if (state.pick.filter(x => g[1].indexOf(x) >= 0).length < g[2]) state.pick.push(s);
      render(true);
    }));
    main.querySelectorAll("[data-oo]").forEach(b => b.addEventListener("click", () => {
      keepOptOutAnchor();
      const s = b.dataset.oo;
      state.optOut = state.optOut.indexOf(s) >= 0 ? state.optOut.filter(x => x !== s) : state.optOut.concat([s]).sort();
      onOptOutChange();
    }));
    document.getElementById("ooclr").addEventListener("click", () => { keepOptOutAnchor(); state.optOut = []; onOptOutChange(); });
    document.getElementById("prand").addEventListener("click", () => {
      state.pick = [];
      S.meta.groups.forEach(([, sts, k]) => {
        const a = sts.slice();
        for (let i = 0; i < k; i++) { const j = i + Math.floor(Math.random() * (a.length - i)); const t = a[i]; a[i] = a[j]; a[j] = t; state.pick.push(a[i]); }
      });
      render(false);
    });
    document.getElementById("pclr").addEventListener("click", () => { state.pick = []; render(true); });
    document.getElementById("simgo").addEventListener("click", () => runSim(main.querySelector("input[name=simseed]:checked").value === "new"));
    bindStateMap(main.querySelector("svg.map"), ab => {
      const s = S.states[ab];
      if (!s) return "";
      const a = advOf(ab);
      return "<b>" + esc(s.name) + "</b> · " + pickLabel(s) + "<br>Today " + money(s.d27) + "<br>Not picked " + money(s.d30) + " " + fmtChg(chg(s.d30, s.d27)) + (a ? "<br>If picked " + money(a.mean) + " (" + money(a.p5) + " – " + money(a.p95) + ")" : "") + "<br><span class='muted'>D-SNP cohort " + pct(stateCohort(ab).dShare) + " of members</span>";
    });
    main.querySelectorAll("tr.prow").forEach(r => {
      const go = () => { const d = main.querySelector('tr[data-d="' + r.dataset.r + '"]'); if (d) { d.hidden = !d.hidden; r.setAttribute("aria-expanded", String(!d.hidden)); } };
      r.addEventListener("click", e => { if (e.target.closest("a")) return; go(); });
      r.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
    });
    bindStateSelect("dstate", "dpar");
    bindRebate();
    const ps = document.getElementById("dparent");
    if (ps) ps.addEventListener("change", () => { state.diaParent = ps.value; render(false); const el = document.getElementById("pdrill"); if (el) el.scrollIntoView({ block: "start" }); });
    main.querySelectorAll("tr[data-rs2]").forEach(r => r.addEventListener("click", () => { state.ruleState = r.dataset.rs2; render(false); const el = document.getElementById("dpar"); if (el) el.scrollIntoView({ block: "start" }); }));
    main.querySelectorAll("[data-goparent]").forEach(a => a.addEventListener("click", e => { e.preventDefault(); state.diaParent = a.dataset.goparent; render(false); const el = document.getElementById("pdrill"); if (el) el.scrollIntoView({ block: "start" }); }));
    bindCsv(main);
  }
  // Keep the D-SNP opt-out panel where it was on screen when a toggle re-renders the page (and again when the re-run finishes)
  let ooAnchor = null;
  function keepOptOutAnchor() {
    const el = document.getElementById("dsnpopt");
    ooAnchor = el ? { top: el.getBoundingClientRect().top, until: Date.now() + 60000 } : null;
  }
  function restoreOptOutAnchor() {
    if (!ooAnchor) return;
    if (Date.now() > ooAnchor.until) { ooAnchor = null; return; }
    const el = document.getElementById("dsnpopt");
    if (!el) { ooAnchor = null; return; }
    const d = el.getBoundingClientRect().top - ooAnchor.top;
    if (Math.abs(d) > 1) window.scrollBy(0, d);
    if (!state.simBusy) ooAnchor = null;
  }
  function onOptOutChange() {
    state.simRun = null;
    if (!state.optOut.length) { state.simLabel = "Published draw: 10,000 simulations, seed 2026, no D-SNP opt-outs"; render(false); return; }
    runSim(false);
  }

  function cohortRows(parent, ab, scen) {
    const key = parent.trim() + "|" + ab;
    const us = (dByPS[key] || []).slice().sort((a, b) => a.cohort === b.cohort ? 0 : a.cohort === "G" ? -1 : 1);
    const opt = state.optOut.indexOf(ab) >= 0;
    let html = "<table class='sub'><thead><tr><th>Cohort</th><th>Contracts (members in cohort)</th><th class='r'>Members</th><th class='r'>Stars today → 2030</th><th class='r'>Diamond</th><th class='r'>In-state rank</th><th class='r'>Points (5th–95th)</th><th class='r'>Rebate</th><th class='r'>If picked</th></tr></thead><tbody>";
    us.forEach(u => {
      const s = scen ? (scen.units[u.i] || scen.units[String(u.i)] || null) : unitSim(u);
      const out = u.cohort === "D" && opt;
      const idl = u.ids.map(([id, n, sp]) => "<a href='#/contract/" + id + "'>" + id + "</a>" + (sp ? "<sup title='D-SNP piece split from a mixed contract; new contract number under § 516.150(b)(2); assumed to score like the parent contract'>split</sup>" + fn("split") : "") + " <span class='muted'>(" + num(n) + ")</span>").join(", ");
      html += "<tr><td><b>" + COH[u.cohort] + "</b>" + (out ? "<div class='muted'>Opted out; stays on Star Ratings</div>" : !u.elig ? "<div class='muted'>Low enrollment or too few measures: fixed +3.5 points, 65% rebate</div>" : "") + "</td><td>" + idl + "</td><td class='r'>" + num(u.mem) + "</td><td class='r'>" + (u.s27 != null ? u.s27.toFixed(2) : "—") + " → " + (u.s30 != null ? u.s30.toFixed(2) : "—") + "</td><td class='r'>" + (!out && s && s[10] != null ? s[10].toFixed(2) : "—") + "</td><td class='r'>" + (!out && s && s[8] != null ? (s[8] === s[9] ? s[8] : s[8] + "–" + s[9]) : "—") + "</td><td class='r'>" + (out ? u.q30.toFixed(1) : s ? s[1].toFixed(1) + (s[2] !== s[3] ? " <span class='muted'>(" + s[2].toFixed(1) + "–" + s[3].toFixed(1) + ")</span>" : "") : "—") + "</td><td class='r'>" + (out ? "—" : s ? Math.round(s[4]) + "%" : "—") + "</td><td class='r'><b>" + money(out ? u.d30 : s ? s[5] : null) + "</b></td></tr>";
    });
    const r = DREST[key];
    if (r && r.mem > 0) {
      const by = Object.entries(r.by || {}).sort((a, b) => b[1] - a[1]).map(([b, n]) => BUCKET[b] + " " + num(n)).join(" · ");
      html += "<tr class='muted'><td><b>Outside the model</b><div>Ineligible plans stay on Star Ratings</div></td><td>" + (by || "Employer or other ineligible plans") + "</td><td class='r'>" + num(r.mem) + "</td><td></td><td class='r'>—</td><td></td><td class='r'>—</td><td></td><td class='r'>" + money(r.d30) + "</td></tr>";
    }
    return html + "</tbody></table>";
  }
  function stateSelectHtml(id, cur) {
    const list = Object.values(S.states).filter(x => S.units.some(u => u.st === x.st)).sort((a, b) => a.name.localeCompare(b.name));
    return '<select id="' + id + '" class="statepick"><option value="">Choose a state…</option>' + list.map(x => '<option value="' + x.st + '"' + (x.st === cur ? " selected" : "") + ">" + esc(x.name) + "</option>").join("") + "</select>";
  }
  function bindStateSelect(id, target) {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("change", () => { state.ruleState = el.value; render(false); const t = document.getElementById(target); if (t) t.scrollIntoView({ block: "start" }); });
  }
  function cohortRankTable(ab, cohort, scen, here, opt) {
    const us = DU.filter(u => u.st === ab && u.cohort === cohort);
    if (!us.length) return "";
    const rows = us.map(u => {
      const out = cohort === "D" && opt;
      const s = scen ? (scen.units[u.i] || scen.units[String(u.i)] || null) : unitSim(u);
      const scored = !out && u.elig && s && s[10] != null;
      return { u, s, out, scored, dia: scored ? s[10] : null, rb27: unitReb(u, 27), rb30: unitReb(u, 30), rbA: unitRebAdv(u, s, out) };
    });
    rows.sort((a, b) => (b.scored - a.scored) || ((b.dia || 0) - (a.dia || 0)) || b.u.mem - a.u.mem);
    let lastDia = null, lastRank = 0, n = 0;
    const body = rows.map(r => {
      let rk = "—";
      if (r.scored) {
        n++;
        const rank = (lastDia != null && Math.abs(r.dia - lastDia) < 1e-9) ? lastRank : n;
        lastDia = r.dia; lastRank = rank;
        r.rank = rank;
        rk = "<b>" + rank + "</b>";
      } else {
        r.rank = null;
      }
      const u = r.u, s = r.s;
      const idl = u.ids.map(([id, m, sp, unr]) => (byId[id] ? "<a href='#/contract/" + id + "'>" + id + "</a>" : "<span>" + esc(id) + "</span>") + (sp ? "<sup title='D-SNP piece split from a mixed contract; new contract number under § 516.150(b)(2); assumed to score like the parent contract'>split</sup>" + fn("split") : "") + (unr ? "<sup title='Unrated contract in Dec 2026 CPSC'>unrated</sup>" : "") + " <span class='muted'>(" + num(m) + ")</span>").join(", ");
      const statusMsg = u.status === "unrated" ? "Unrated / new entrant (§ 516.230(b)(4)/(c)(4)): fixed +3.5 pts / 65% rebate"
        : u.status === "insufficient_measures" ? "Insufficient measures (<6 non-improvement): fixed +3.5 pts / 65% rebate"
        : "Low enrollment (<500)" + fn("lowenr") + ": not ranked; fixed +3.5 pts / 65% rebate";
      const note = r.out ? "<div class='muted'>Opted out" + fn("optout") + "; stays on Star Ratings</div>"
        : !u.elig ? "<div class='muted'>" + statusMsg + "</div>"
        : u.borderlineMtm ? "<div class='muted'>Borderline: 6 of 12 non-improvement measures (7 required with MTM under § 516.215(d)(1))</div>"
        : "";
      const range = r.scored && s[8] != null ? (s[8] === s[9] ? String(s[8]) : s[8] + "–" + s[9]) : "—";
      const adv = r.out ? u.d30 : s ? s[5] : u.d30;
      const D27 = dv(u.d27, r.rb27), D30 = dv(u.d30, r.rb30), DA = dv(adv, r.rbA);
      const rsh = state.dollarView !== "bonus" ? "<td class='r small nw'>" + Math.round(u.r27) + " → " + Math.round(u.r30) + " → " + (r.out || !s ? Math.round(u.r30) : Math.round(s[4])) + "%</td>" : "";
      return "<tr><td class='r rankcell'>" + rk + "</td><td><b>" + esc(u.parent) + "</b> " + note + "<div class='muted'>" + idl + " · <a href='#' data-goparent='" + esc(u.parent.trim()) + "'>all states</a></div></td><td class='r'>" + num(u.mem) + "</td>" +
        "<td class='r'>" + (r.scored ? "<b>" + s[10].toFixed(2) + "</b>" : "—") + "</td><td class='r'>" + (r.scored && s && s[12] != null ? s[12].toFixed(2) : "—") + "</td><td class='r'>" + (here ? range : range) + "</td>" +
        "<td class='r'>" + (r.out ? (u.q30 != null ? u.q30.toFixed(1) : "3.5") : s ? s[1].toFixed(1) + (s[2] !== s[3] ? " <span class='muted'>(" + s[2].toFixed(1) + "–" + s[3].toFixed(1) + ")</span>" : "") : "—") + "</td>" +
        "<td class='r'>" + (u.s27 != null ? (u.s27 != null ? u.s27.toFixed(2) : "—") : "—") + " → " + (u.s30 != null ? (u.s30 != null ? u.s30.toFixed(2) : "—") : "—") + "</td>" + rsh + "<td class='r'>" + money(D27) + "</td><td class='r'>" + money(D30) + " <span class='" + clsChg(D30 - D27) + "'>" + fmtChg(chg(D30, D27)) + "</span></td>" +
        "<td class='r'><b>" + money(DA) + "</b> <span class='" + clsChg(DA - D27) + "'>" + fmtChg(chg(DA, D27)) + "</span></td></tr>";
    }).join("");
    const label = cohort === "D" ? "D-SNP cohort" : "General Enrollment cohort";
    const csv = [["Rank", "Parent", "Members", "Diamond", "Overall score (/100)", "In-state rank across draws", "Points", "Stars today", "Stars 2030", "Bonus today", "Bonus 2030", "If picked", "Est. rebate today", "Est. rebate 2030", "Est. rebate if picked", "Bid ratio %"]];
    rows.forEach(r => csv.push([r.scored ? r.rank : "", r.u.parent, r.u.mem, r.dia == null ? "" : r.dia, r.scored && r.s && r.s[12] != null ? r.s[12] : "", r.s && r.s[8] != null ? r.s[8] + "-" + r.s[9] : "", r.s ? r.s[1] : "", r.u.s27, r.u.s30, r.u.d27, r.u.d30, r.s ? Math.round(r.s[5]) : "", Math.round(r.rb27), Math.round(r.rb30), Math.round(r.rbA), state.bidRatio]));
    return '<div class="card mt"><div class="mh"><div><div class="kicker">' + label + '</div><h3>' + rows.length + " parent organizations, ranked by Diamond score</h3>" + dvCaption() + "</div>" + csvBtn(downloadName("diamond-" + ab + "-" + cohort), csv) + "</div>" +
      "<div class='tw'><table><thead><tr><th class='r'>Rank</th><th>Parent organization</th><th class='r'>Members</th><th class='r'>Diamond" + fn("diamond") + "</th><th class='r'>Overall score (/100)" + fn("ovscore") + "</th><th class='r'>Rank range across draws" + fn("rankrange") + "</th><th class='r'>Points (5th–95th)" + fn("points") + "</th><th class='r'>Stars today → 2030</th>" + (state.dollarView !== "bonus" ? "<th class='r'>Rebate share" + fn("rebshare") + "<div class='thsub'>today → 2030 → if picked</div></th>" : "") + "<th class='r'>Today</th><th class='r'>2030 Star Ratings</th><th class='r'>" + (here ? "Your Diamond scenario" : "If picked, average" + fn("ifpicked")) + "</th></tr></thead><tbody>" + body + "</tbody></table></div></div>";
  }
  function diaParentSection(scenario) {
    const ab = state.ruleState;
    const st = S.states[ab];
    const optList = state.optOut;
    const stale = optList.length && (!state.simRun || JSON.stringify(state.simRun.optOut || []) !== JSON.stringify(optList.slice().sort()));
    const opt = optList;
    const statusHtml = (stale || state.simBusy ? '<div class="note status" role="status">' + (state.simBusy ? "Re-running 10,000 draws with " + opt.length + " D-SNP opt-out" + (opt.length === 1 ? "" : "s") + "… figures below update when it finishes." : "Opt-outs changed. Figures below are from the previous run.") + '<div class="prog" id="prog"><div></div></div></div>' : "");
    const head = '<div class="dcmp" id="dcmp"><div class="sect dcmp-title" id="dpar"><div class="kicker">State comparison · Parent organization rankings by state</div>' +
      (st ? "<div class='mh'><h2>" + esc(st.name) + ": " + S.units.filter(u => u.st === ab).length + " parent organizations compete in " + (stateCohort(ab).d ? "two cohorts" : "one cohort") + "</h2><label class='inline pickstate-label'>Change state " + stateSelectHtml("dstate", ab) + "</label></div>"
        : "<h2 class='pickstate-h'>Choose a state to see how its parent organizations rank under Diamond Ratings</h2><p class='muted'>Pick a state here, or click one on the map or in the All states table above. You’ll see its parent organizations ranked from highest to lowest within each cohort (General Enrollment and D-SNP), with Diamond scores, in-state rank, and dollars today, under the proposed 2030 Star Ratings, and if the state is picked for ADVaNCE MA.</p><label class='pickstate-label'>State " + stateSelectHtml("dstate", "") + "</label>") +
      "</div>" + diamondDollarBar();
    const tail = "</div>";
    if (!st) return head + statusHtml + dsnpOptOutPanel(optList) + tail;
    const here = scenario && state.pick.indexOf(ab) >= 0;
    const optedOut = state.optOut.indexOf(ab) >= 0;
    const a = advOf(ab);
    const rest = Object.entries(DREST).filter(([k, r]) => k.slice(k.lastIndexOf("|") + 1) === ab && r.mem > 0);
    const restHtml = rest.length ? "<p class='muted small mt-s'>Outside the model (ineligible plans, which stay on Star Ratings): " + rest.map(([k, r]) => esc(k.slice(0, k.lastIndexOf("|"))) + " (" + num(r.mem) + " members)").join(", ") + ".</p>" : "";
    const sR27 = stReb(ab, 27), sR30 = stReb(ab, 30), sRA = st.eligible ? stRebAdv(ab, here ? scenario : null) : null;
    const sB = here ? (scenario.states[ab] ? scenario.states[ab][1] : null) : a ? a.mean : null;
    const K27 = dv(st.d27, sR27), K30 = dv(st.d30, sR30), KA = sB == null ? null : dv(sB, sRA);
    return head +
      '<div class="kpis mt">' + kpi(dvShort() + " today", moneyFull(K27), st.parents + " parents · " + num(st.mem) + " members") +
      kpi(dvShort() + ", 2030 Star Ratings", moneyFull(K30), "<span class='" + clsChg(chg(K30, K27)) + "'>" + fmtChg(chg(K30, K27)) + "</span> vs today · not picked") +
      kpi(here ? "Your scenario (picked)" : dvShort() + ", if picked" + fn("ifpicked"), KA == null ? "—" : moneyFull(KA), here ? "One draw" : a ? (state.dollarView === "bonus" ? "90% of draws " : "Bonus part, 90% of draws ") + money(a.p5) + " – " + money(a.p95) : "Not eligible") +
      kpi("Chance picked" + fn("chance"), st.eligible ? (100 * st.pick[0] / st.pick[1]).toFixed(1) + "%" : "—", pickLabel(st) + (optedOut ? " · D-SNPs opted out" : "")) + "</div>" +
      cohortRankTable(ab, "G", here ? scenario : null, here, optedOut) +
      statusHtml +
      dsnpOptOutPanel(optList) +
      cohortRankTable(ab, "D", here ? scenario : null, here, optedOut) +
      restHtml +
      "<p class='muted small'>Rank 1 is the highest Diamond score in the cohort. Ranks use each organization’s average Diamond score " + (here ? "in your scenario" : "across the draws in which the state is picked") + "; the “Rank range across draws” column shows how far its rank moved from draw to draw, because Diamond scores are rescaled against whichever 12 states are picked. Organizations with the same Diamond score share a rank. Within a state and cohort, three or more scored organizations are spread from 0 to 5 bonus points; two organizations split or tie depending on how close their Diamonds are; a lone organization gets 5 points if it is at or above the cohort’s enrollment-weighted average across picked states (§ 516.230(b)). Fewer than 500 members in a cohort and state is low enrollment (§ 516.5): fixed +3.5 points. Ineligible plans keep the 2030 Star Ratings bonus.</p>" +
      srcLine("Stars Desk simulation; " + RULE_CITE + "; CMS 2027 Star Ratings; CMS enrollment Oct and Dec 2026.") +
      tail;
  }

  function parentDrill(scenario) {
    const opts = Object.keys(DPI).map(p => { let m = 0; S.units.forEach(u => { if (u.parent.trim() === p) m += u.mem; }); return [p, m]; }).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    const p = state.diaParent;
    let body = "";
    if (!p || DPI[p] == null) body = "<p class='muted'>Choose any parent organization to see every state it operates in: bonus today, under the proposed 2030 Star Ratings, and if each state were picked for ADVaNCE MA, by cohort.</p>";
    else {
      const rows = S.units.filter(u => u.parent.trim() === p).sort((a, b) => b.mem - a.mem);
      const pi = DPI[p];
      const r = curSim() && curSim().parents[pi];
      let t27 = 0, t30 = 0, rt27 = 0, rt30 = 0;
      const csv = [["State", "Chance picked", "Members", "General Enrollment members", "D-SNP members", "Outside the model", "Bonus today", "Bonus 2030 Star Ratings", "If picked (ADVaNCE average)", "Est. rebate today", "Est. rebate 2030", "Est. rebate if picked", "Bid ratio %"]];
      const trs = rows.map(u => {
        const s = S.states[u.st];
        t27 += u.d27; t30 += u.d30;
        const us = dByPS[p + "|" + u.st] || [];
        const g = us.filter(x => x.cohort === "G").reduce((t, x) => t + x.mem, 0), d = us.filter(x => x.cohort === "D").reduce((t, x) => t + x.mem, 0);
        const x = DREST[p + "|" + u.st] ? Math.max(0, DREST[p + "|" + u.st].mem) : 0;
        const adv = s && s.eligible ? psAdvance(p, u.st, null) : null;
        const q27 = psReb(p, u.st, 27), q30 = psReb(p, u.st, 30), qA = adv == null ? null : psRebAdv(p, u.st, null);
        rt27 += q27; rt30 += q30;
        const X27 = dv(u.d27, q27), X30 = dv(u.d30, q30), XA = adv == null ? null : dv(adv, qA);
        csv.push([s ? s.name : u.st, s && s.eligible ? s.pick[0] / s.pick[1] : "", u.mem, g, d, x, u.d27, u.d30, adv == null ? "" : Math.round(adv), Math.round(q27), Math.round(q30), qA == null ? "" : Math.round(qA), state.bidRatio]);
        return "<tr class='click' data-rs2='" + u.st + "' tabindex='0'><td>" + esc(s ? s.name : u.st) + "<div class='muted'>" + (s && s.eligible ? (100 * s.pick[0] / s.pick[1]).toFixed(1) + "% chance picked" : "Not eligible") + "</div></td><td class='r'>" + num(u.mem) + "</td><td class='r small'>" + num(g) + " / " + num(d) + " / " + num(x) + "</td><td class='r'>" + money(X27) + "</td><td class='r'>" + money(X30) + " <span class='" + clsChg(X30 - X27) + "'>" + fmtChg(chg(X30, X27)) + "</span></td><td class='r'>" + (XA == null ? "—" : "<b>" + money(XA) + "</b> <span class='" + clsChg(XA - X27) + "'>" + fmtChg(chg(XA, X27)) + "</span>") + "</td></tr>";
      }).join("");
      const pRx = parentRebExp(p);
      const T27 = dv(t27, rt27), T30 = dv(t30, rt30), TA = r ? dv(r[0], pRx.adv) : null;
      body = '<div class="kpis">' + kpi(dvShort() + " today", moneyFull(T27), rows.length + " state" + (rows.length === 1 ? "" : "s") + " · " + num(rows.reduce((t, u) => t + u.mem, 0)) + " members") +
        kpi(dvShort() + ", 2030 Star Ratings", moneyFull(T30), "<span class='" + clsChg(chg(T30, T27)) + "'>" + fmtChg(chg(T30, T27)) + "</span> vs today") +
        kpi("Expected with ADVaNCE MA" + fn("ifpicked"), TA == null ? "—" : moneyFull(TA), r && r[1] != null && state.dollarView === "bonus" ? "90% of draws " + money(r[1]) + "–" + money(r[2]) : "Average across all draws, picked or not") +
        kpi("Change, ADVaNCE vs 2030 Stars", TA == null ? "—" : fmtChg(chg(TA, T30)), "Gain or loss from in-state ranking") + "</div>" +
        '<div class="mh mt-s"><span class="muted small">' + dvCaption() + ' · Members column: General Enrollment / D-SNP / outside the model. “If picked” is the average across draws in which that state is picked.</span>' + csvBtn(downloadName("diamond-parent"), csv) + "</div>" +
        "<div class='tw'><table><thead><tr><th>State</th><th class='r'>Members</th><th class='r'>General / D-SNP / outside</th><th class='r'>Today</th><th class='r'>2030 Star Ratings</th><th class='r'>If picked" + fn("ifpicked") + "</th></tr></thead><tbody>" + trs + "</tbody></table></div>";
    }
    return '<div class="card mt" id="pdrill"><div class="kicker">Parent organization drill-down</div><h3>Today versus the proposed 2030 Star Ratings versus ADVaNCE MA, for any parent organization</h3>' +
      '<label class="inline">Parent organization <select id="dparent"><option value="">Choose a parent organization</option>' + opts.map(([n, m]) => '<option value="' + esc(n) + '"' + (n === p ? " selected" : "") + ">" + esc(n) + " (" + num(m) + ")</option>").join("") + "</select></label>" + body +
      srcLine("Stars Desk simulation; the expected value averages all " + (curSim() ? curSim().N : DM.meta.draws).toLocaleString() + " draws, including draws in which none of the parent’s states is picked.") + "</div>";
  }

  function runSim(fresh) {
    if (state.simBusy) return;
    state.simBusy = true;
    const seed = fresh ? (1 + Math.floor(Math.random() * 2e9)) : 2026;
    const optOut = state.optOut.slice();
    if (state.view === "diamond") render(false);
    const done = res => {
      state.simBusy = false;
      if (JSON.stringify(optOut) !== JSON.stringify(state.optOut)) { runSim(fresh); return; }
      state.simRun = res;
      state.simSeed = seed;
      state.simLabel = (fresh ? "Your draw: 10,000 simulations, seed " + seed : "10,000 simulations, seed " + seed) + (optOut.length ? ", D-SNP opt-outs: " + optOut.join(", ") : ", no D-SNP opt-outs");
      if (state.view === "diamond") render(true);
    };
    const tick = f => {
      const bar = document.querySelector("#prog > div");
      if (bar) bar.style.width = (100 * f).toFixed(0) + "%";
      const stat = document.getElementById("simstat");
      if (stat) stat.textContent = "Running… " + Math.round(100 * f) + "%";
    };
    try {
      const src = (SIMULATE.workerSource ? SIMULATE.workerSource() : SIMULATE.toString()) + ";self.onmessage=e=>{const r=SIMULATE(e.data.SD,{N:e.data.N,seed:e.data.seed,optOut:e.data.opts.optOut,progress:(d,n)=>self.postMessage({p:d/n})});self.postMessage({done:r})};";
      const worker = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
      worker.onmessage = e => { if (e.data.done) { worker.terminate(); done(e.data.done); } else tick(e.data.p); };
      worker.onerror = () => { worker.terminate(); fallback(); };
      worker.postMessage({ SD: DSD, N: 10000, seed, opts: { optOut } });
    } catch (err) { fallback(); }
    function fallback() {
      const stat = document.getElementById("simstat");
      if (stat) stat.textContent = "Running in the page. This browser blocked a background worker, so the page will pause for a few seconds.";
      setTimeout(() => done(SIMULATE(DSD, { N: 10000, seed, optOut })), 60);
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
    const nAdded = S.meta.previouslyUnlistedLocal.length;
    const srcs = S.meta.sources.concat(DM ? DM.meta.sources : []);
    main.innerHTML =
      "<div class='kicker'>About</div><h1>About this desk</h1>" +
      "<p class='lede'>Stars Desk is a static workbook for Medicare Advantage Star Ratings. It opens in a browser with no login and no server. Every number is calculated from public CMS files or labeled as a projection. Nothing here is an official CMS rating except the 2026 and 2027 stars CMS published. It uses no plan, employer, or member data.</p>" +
      "<h2>What is included</h2>" +
      '<div class="card"><div class="kpis">' + kpi("Rows in the 2027 summary", n.summaryRows, "") + kpi("With a 2027 overall rating", n.overallRated, "") + kpi("Local MA, the default", n.localRated, "") + kpi("No overall rating", n.excluded, "") + "</div>" +
      "<ul><li><b>Local MA (" + n.localRated + ").</b> Local CCP contracts — HMO, HMO-POS, and local PPO — with a numeric 2027 overall rating. This is the default on the atlas and the only set in the bonus totals and the ADVaNCE simulation.</li>" +
      "<li><b>Regional PPO (" + n.regionalRated + ") and PFFS (" + n.pffsRated + ").</b> They have overall ratings and are Medicare Advantage. Search, the directory, contract pages, and the “All rated” map include them. Their illustrative dollars are not added into the state totals, so those totals stay comparable to a local-MA baseline. Regional PPOs are ineligible for ADVaNCE MA; PFFS is an eligible plan type but is not modeled here.</li>" +
      "<li><b>Section 1876 cost plans (" + n.costRated + ").</b> CMS rated them. They are not paid the MA quality bonus. Ratings and enrollment are shown; dollars are not.</li>" +
      "<li><b>No overall rating (" + n.excluded + ").</b> Prescription drug plans, Medicare savings accounts, the employer PDP, and MA contracts CMS marked not applicable or not enough data. Each one is listed below with the reason. None is dropped silently.</li></ul>" +
      "<p>Switching the atlas to “All rated” puts the " + (n.overallRated - n.localRated) + " non-local rated contracts on the map. The Star Ratings and Diamond tabs do not, and they say so.</p></div>" +
      "<h2>Contract count versus an earlier public tally</h2>" +
      "<div class='card'><p>An earlier public tally of the same 2027 CMS files listed 486 local MA contracts with an overall rating. This desk counts " + n.localRated + ". The " + nAdded + " additional contracts are local contracts with a numeric 2027 overall rating that the earlier tally left out. Including them changes the member-weighted average and the bonus total in every state where they have members, and it moves the reward-factor cutoffs slightly (see Limits). Published 2027 stars do not change. Every contract is searchable and in the Directory.</p></div>" +
      "<h2>Contracts with no 2027 overall rating</h2>" +
      '<div class="card"><div class="mh"><h3 style="margin:0">' + n.excluded + " contracts outside the rated set</h3>" + csvBtn(downloadName("excluded"), excludedCsv) + "</div><div class='tw' style='max-height:360px'><table><thead><tr><th>Contract</th><th>Organization</th><th>Type</th><th>Reason</th></tr></thead><tbody>" +
      S.excluded.map(c => "<tr><td>" + esc(c.id) + "</td><td>" + esc(c.name) + "<div class='muted'>" + esc(c.parent) + "</div></td><td>" + esc(c.orgType) + "</td><td>" + esc(c.reason) + "</td></tr>").join("") +
      "</tbody></table></div></div>" +
      "<h2>Parent organizations</h2><div class='card'><p>CMS’s 2026 files list Independent Health separately, as “Independent Health Association, Inc.” Stars Desk groups its contracts under MVP Health Care (“MVP Health Care, Inc.”), following their completed December 8, 2026 affiliation (<a href='" + AFFIL_URL + "'>MVP Health Care announcement</a>). Each contract keeps its own CMS contract ID, contract name, and legal entity name, so searching “Independent Health” or its contract numbers still finds it. In Diamond Ratings, the grouped contracts pool with MVP’s contracts within each state and cohort.</p></div>" +
      "<h2>How a number is calculated</h2>" +
      methodology() +
      "<h2>Glossary</h2>" + glossaryAll() + "<h2>Sources</h2><ul class='src'>" + srcs.map(s => "<li><b>" + esc(s.title) + "</b> — " + esc(prettyDate(s.date)) + ". <a href='" + esc(s.url) + "'>" + esc(s.url) + "</a><div class='muted'>" + s.files.map(esc).join("; ") + "</div></li>").join("") +
      "<li><b>MedPAC, A Data Book: Health care spending and the Medicare program</b> — July 2026, Chart 9-7, source of the default bid ratio. <a href='https://www.medpac.gov/wp-content/uploads/2026/07/July2026_MedPAC_DataBook_SEC.pdf'>https://www.medpac.gov/wp-content/uploads/2026/07/July2026_MedPAC_DataBook_SEC.pdf</a></li>" +
      "<li><b>Proposed rule.</b> CMS-4214-P2, Federal Register Doc. 2026-23960, published November 25, 2026. <a href='" + RULE_URL + "'>" + RULE_URL + "</a>. Citations on this site are to the proposed regulation text (42 CFR part 516) and preamble sections of that document.</li>" +
      "<li><b>Map outlines.</b> " + esc(S.meta.mapNote) + "</li></ul>" +
      "<h2>Limits</h2><ul>" +
      "<li>2029 and 2030 figures and Diamond Ratings are projections. They are not ratings CMS has published, and the 2030 changes and ADVaNCE MA are in a proposed rule, not a final one.</li>" +
      "<li>CMS publishes measure scores and stars only at the contract level. Nothing here can show results by plan (PBP), product, or state; multi-state contracts carry one score into every state.</li>" +
      "<li>The reward-factor model matches the published 2027 overall for " + n.modelExact + " of " + n.modelPeers + " local contracts and is within half a star for " + n.modelWithinHalf + ". The rest differ by the categorical adjustment and other CMS adjustments. Overall FAC is the published category. It is not a star bump, and this tool does not invent one. The map and today’s bonus use the published overall, not the model.</li>" +
      "<li>Two local contracts, H3536 and H7389, have published measure stars and no county enrollment in cells larger than 10. They sit in the reward-factor peer group. An earlier extract left their measure rows blank. Including the published stars moves three modeled half-star ratings (H1609, H3443, and H8768). It does not change published overalls or the bonus dollars, which were checked parent by parent.</li>" +
      "<li>Adding the " + nAdded + " contracts also moves the reward-factor cutoffs. Published 2027 stars do not change. A few modeled 2027 or 2029 half-stars can, because the reward factor is relative to other contracts. Modeled 2030 ratings, which have no reward factor, did not move for the contracts that were already in the tally.</li>" +
      "<li>Plan-county cells of 10 or fewer members, including zero, are published as *. This file has " + S.meta.suppressedCells.toLocaleString() + " such cells on rated contracts, mostly out-of-area residences. The map omits them. Where the October contract report publishes a total, it is at or above the published county sum, and that difference — not 10 times the cell count — is how many people the starred cells hold.</li>" +
      "<li>Service-area counties marked employer-only are not treated as places the plan is sold to individual members. Star Ratings enrollment still includes employer-group members, wherever they live; the Diamond tab removes them from the model.</li>" +
      "<li>FIPS 12025 is read as Miami-Dade (12086) and FIPS 56081 as Teton County (56039), so a legacy code is not dropped or double-counted.</li>" +
      "<li>The national bonus is the sum of the parent-state rows. An earlier file’s national headline was $4 (today) and $2 (2030) below the sum of its own rows. This desk uses the sum. Before cohorts were added, the simulation reproduced that earlier file draw by draw (checked on a test state, including the 5th and 95th percentiles); the cohort split, exclusions, and opt-outs now change the results.</li>" +
      "<li>Bonus dollars use one benchmark everywhere. They are not the county benchmark CMS will actually pay, and they do not model double-bonus counties. Rebate dollars are a separate estimate from CY2027 county benchmarks and one bid ratio for every contract, because real bids are filed per plan (PBP) and are not public. Bonus + rebate overlaps, since the rebate already contains part of the bonus.</li>" +
      "</ul>";
    bindCsv(main);
  }

  function methodology() {
    const th = S.meta.thresholds;
    return '<div class="card">' +
      "<h3>Enrollment</h3><p>County maps and bonus dollars use the October 2026 Monthly Enrollment by Contract/Plan/State/County file. A cell printed as * means 10 or fewer members, including zero, and is not imputed. Most starred cells are out-of-area residences and are empty. The October contract report is the total that includes them; its difference from the published county sum is the member count those cells actually hold. November 2026 is shown as a second contract total and as state totals, not as a second map, because the ratings are the October vintage. Both totals are labeled.</p>" +
      "<h3>Atlas average</h3><div class='formula'>Member-weighted value = Σ (contract score × members in the state or county) / Σ members.<br>Equal weight = the unweighted mean of contracts that have members there and a score.</div><p>Overall and the five analyst domains use fixed star bins: 3.00 or less, then 3.01–3.50, 3.51–3.75, 3.76–4.00, 4.01–4.25, 4.26–4.50, and above 4.50. Individual measures use that measure’s 2027 cut points. A domain score is the simple average of the contract’s measure stars in the group, then averaged across contracts. Official CMS domain stars (HD1–HD5 and DD1–DD4) are shown on the contract page and are not the same grouping.</p>" +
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
      "<p>Rebate share: 70% at 4.5 or higher, 65% at 3.5 or higher, 50% below (42 CFR 422.266).</p>" +
      "<h3>Rebate estimate</h3><div class='formula'>Contract benchmark in a state = Σ (county rate × county members) / Σ county members, CY2027 rate book, risk score 1.0<br>Star Ratings benchmark = the 5% bonus rate at 4 stars or higher, otherwise the 0% bonus rate<br>ADVaNCE benchmark = 0% bonus rate + points × (1% of the applicable percentage, no doubling), capped at the 5% bonus rate<br>Bid = bid ratio × today’s benchmark, held fixed across scenarios<br>Rebate = rebate share × max(0, benchmark − bid) × members × 12</div><p>" + GLOSS.rebmethod[1] + " Default bid ratio " + BID_DEF + "%: " + esc(RT ? RT.meta.bidSource : "MedPAC") + ". " + esc(RT ? RT.meta.bidCheck : "") + ".</p>" +
      "<h3>ADVaNCE eligibility and cohorts</h3><p>Every local rated contract is classified from CMS’s December 2026 plan-level enrollment and SNP Comprehensive Report. Employer group waiver plans (EGHP flag, plan IDs 800 and up), I-SNPs, MSAs, and regional PPOs are ineligible (proposed § 516.100(b)(2)). HMO, local PPO, PFFS, and C-SNP plans form the General Enrollment cohort; D-SNPs form the D-SNP cohort (§ 516.5 “Cohort”). A contract that is employer-only drops out entirely, because participation covers the eligible plans offered under a contract (§ 516.100(a)). A contract with employer plans and no individual plans in the CY2027 landscape is treated as employer-only. In mixed contracts, each contract-state’s October county members are split by that contract-state’s December plan-level shares; ineligible members keep the 2030 Star Ratings bonus. D-SNP pieces of mixed contracts would become new D-SNP-only contracts (§ 516.150(b)(2)); both pieces carry the parent contract’s published measure scores. Measure scores are pooled per parent, cohort, and state with enrollment weights, as the preamble describes for scoring.</p>" +
      "<h3>ADVaNCE simulation</h3><p>Each draw picks 2 states from groups 1–5 and 1 from groups 6–7, using a fixed random generator so seed 2026 repeats. Inside the picked states and separately for each cohort, each of 14 measures is winsorized at a Tukey fence (3 × IQR) among scored parent organizations, scaled from 0 to 100, flipped if lower is better, and averaged with the simulation weights. C14’s simulation weight is 1, not the Star Rating weight of 3. A Diamond score stretches the cohort’s scored overalls between the 1st and 99th percentiles onto 1.0–5.0.</p>" +
      "<p>Within a state and cohort, three or more scored organizations are spread from 0 to 5 points and from a 50% to a 70% rebate. Two organizations split or tie depending on how close their Diamonds are. One organization gets 5 points if it is at or above the cohort’s enrollment-weighted average across the picked states, otherwise 0. An organization is not Diamond-scored when it has fewer than 500 members in the state and cohort (low enrollment, § 516.5) or fewer than 6 of the 12 non-improvement measures; it then gets +3.5 points and a 65% rebate. If a state’s Medicaid agency opts its D-SNPs out (§ 516.100(c)), those D-SNPs keep the 2030 Star Ratings bonus. The national total starts from the 2030 Star Rating bonus and replaces it, in the picked states only, with the ADVaNCE payment for eligible members.</p>" +
      "<p>The generator is: start from the seed; repeatedly add a fixed constant, mix the bits, and emit a fraction between 0 and 1. Ten thousand draws with seed 2026 are what the page shows by default.</p>" +
      "<h3>Room to improve and rankings</h3><p>Room to improve for a measure = (5 − star-scale position of the member-weighted median) + the distance, in stars, between the 10th and 90th percentile of members. Positions come from that measure’s cut points, so a rate midway between the 3-star and 4-star thresholds is scored 3.5. States are ranked when at least 3 contracts are rated; counties when at least 3 are rated, or 2 if a state is selected. County contract lists include only contracts with at least 500 members in that county. Smaller contracts stay in the download.</p>" +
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
    if (state.view === "stars") {
      if (state.ruleState) q.set("state", state.ruleState);
      if (state.starsMetric !== "p30") q.set("metric", state.starsMetric);
      if (state.mtm !== "omit") q.set("mtm", state.mtm);
      if (state.bidRatio !== BID_DEF) q.set("bid", state.bidRatio);
      if (state.dollarView !== "bonus") q.set("dollars", state.dollarView);
      return "#/stars" + (q.toString() ? "?" + q.toString() : "");
    }
    if (state.view === "diamond") {
      if (state.ruleState) q.set("state", state.ruleState);
      if (state.diaMetric !== "adv") q.set("metric", state.diaMetric);
      if (state.diaParent) q.set("parent", state.diaParent);
      if (state.optOut.length) q.set("optout", state.optOut.join(","));
      if (state.pick.length) q.set("pick", state.pick.join(","));
      if (DM && state.simSeed && state.simSeed !== DM.meta.seed) q.set("seed", String(state.simSeed));
      if (state.bidRatio !== BID_DEF) q.set("bid", state.bidRatio);
      if (state.dollarView !== "bonus") q.set("dollars", state.dollarView);
      return "#/diamond" + (q.toString() ? "?" + q.toString() : "");
    }
    if (state.view === "directory") {
      if (state.dirQ) q.set("q", state.dirQ);
      if (state.dirScope !== "all") q.set("scope", state.dirScope);
      if (state.dirState) q.set("state", state.dirState);
      if (state.dirClass) q.set("diamond", state.dirClass);
      if (state.dirSel.length) q.set("sel", state.dirSel.join(","));
      if (state.dirCompare && state.dirSel.length >= 2) q.set("compare", state.compareKind === "parents" ? "parents" : "contracts");
      return "#/directory" + (q.toString() ? "?" + q.toString() : "");
    }
    return "#/about";
  }
  function readHash() {
    const raw = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
    const bits = raw.split("?");
    const path = bits[0].split("/").filter(Boolean);
    const q = new URLSearchParams(bits[1] || "");
    let view = path[0] || "atlas";
    if (view === "rule") view = "diamond";
    if (view === "compare") {
      view = "directory";
      const ids = (q.get("ids") || "").split(",").map(s => s.trim()).filter(id => byId[id]);
      const pars = (q.get("parents") || "").split("|").filter(Boolean);
      pars.forEach(p => { const top = contracts.filter(c => c.parent === p).sort((a, b) => (b.mem || 0) - (a.mem || 0))[0]; if (top) ids.push(top.id); });
      state.dirSel = [...new Set(ids)].slice(0, 6);
      state.dirCompare = state.dirSel.length >= 2;
      state.compareKind = pars.length ? "parents" : "contracts";
      state.view = "directory";
      return;
    }
    state.view = ["atlas", "directory", "contract", "stars", "diamond", "about"].indexOf(view) >= 0 ? view : "atlas";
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
    } else if (state.view === "stars" || state.view === "diamond") {
      const st = (q.get("state") || path[1] || "").toUpperCase();
      state.ruleState = S.states[st] ? st : "";
      const bd = parseFloat(q.get("bid"));
      if (q.get("bid") != null && isFinite(bd)) state.bidRatio = Math.max(BID_MIN, Math.min(BID_MAX, Math.round(bd * 2) / 2));
      const dvq = q.get("dollars");
      state.dollarView = (dvq === "rebate" || dvq === "bonus") ? dvq : "bonus";
      if (state.view === "stars") {
        if (STARS_METRICS[q.get("metric")]) state.starsMetric = q.get("metric");
        const mm = q.get("mtm");
        state.mtm = ["omit", "1", "3", "5"].indexOf(mm) >= 0 ? mm : "omit";
      }
      if (state.view === "diamond") {
        if (DIA_METRICS[q.get("metric")]) state.diaMetric = q.get("metric");
        state.diaParent = q.get("parent") || "";
        const oo = (q.get("optout") || "").split(",").map(s => s.trim().toUpperCase()).filter(s => ELIG_STATES.indexOf(s) >= 0).sort();
        if (JSON.stringify(oo) !== JSON.stringify(state.optOut)) { state.optOut = oo; state.simRun = null; state._needRun = oo.length > 0; }
        const pk = (q.get("pick") || "").split(",").map(s => s.trim().toUpperCase()).filter(s => ELIG_STATES.indexOf(s) >= 0);
        state.pick = [...new Set(pk)].slice(0, 12);
        const sdNum = parseInt(q.get("seed"), 10);
        if (Number.isFinite(sdNum) && sdNum > 0) state.simSeed = sdNum;
      }
    } else if (state.view === "directory") {
      state.dirQ = q.get("q") || "";
      state.dirScope = q.get("scope") || "all";
      state.dirState = q.get("state") || "";
      state.dirClass = q.get("diamond") || "";
      state.dirSel = (q.get("sel") || "").split(",").map(s => s.trim()).filter(id => byId[id]).slice(0, 6);
      const cm = q.get("compare");
      state.dirCompare = !!cm && state.dirSel.length >= 2;
      if (cm) state.compareKind = cm === "parents" ? "parents" : "contracts";
    }
  }
  let lastPlace = "";
  function render(push) {
    csvN = 0;
    tip.hidden = true;
    document.querySelectorAll(".tabs a").forEach(a => {
      const on = a.dataset.view === state.view;
      a.classList.toggle("on", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    const titles = { atlas: "Atlas", directory: "Directory", contract: state.contract || "Contract", stars: "Proposed Star Ratings", diamond: "Diamond Ratings", about: "About" };
    document.title = titles[state.view] + " — Stars Desk";
    FN = { list: [], idx: {} };
    if (state.view === "atlas") renderAtlas();
    else if (state.view === "directory") renderDirectory();
    else if (state.view === "contract") renderContract();
    else if (state.view === "stars") renderStars();
    else if (state.view === "diamond") renderDiamond();
    else renderAbout();
    if (FN.list.length) main.insertAdjacentHTML("beforeend", notesBlock());
    main.querySelectorAll("[data-fn]").forEach(a => a.addEventListener("click", e => {
      e.preventDefault(); e.stopPropagation();
      const li = document.getElementById("fn-" + a.dataset.fn);
      if (li) { li.scrollIntoView({ block: "center" }); li.focus({ preventScroll: true }); li.classList.add("hl"); setTimeout(() => li.classList.remove("hl"), 1800); }
    }));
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
    const place = state.view + "|" + state.contract + "|" + state.focus + "|" + state.county;
    if (place !== lastPlace) {
      const drill = state.view === "atlas" && state.county ? document.getElementById("cdrill") : null;
      if (drill) drill.scrollIntoView({ block: "start" });
      else window.scrollTo(0, 0);
      lastPlace = place;
    }
    if (state._needRun && state.view === "diamond") { state._needRun = false; runSim(false); }
    if (state.view === "diamond") restoreOptOutAnchor(); else ooAnchor = null;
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

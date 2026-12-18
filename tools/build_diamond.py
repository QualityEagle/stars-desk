#!/usr/bin/env python3
"""Build data/diamond_base.json: ADVaNCE MA eligibility, cohorts, county-capped benchmark curves, and units.

Public CMS inputs (set DATA to the folder that holds them):
  CPSC_Contract_Info_2026_12.csv, CPSC_Enrollment_Info_2026_12.csv  (CMS monthly CPSC, Dec 2026)
  SNP_2026_12.xlsx                                                  (CMS SNP Comprehensive Report, Dec 2026)
  CY2027_Landscape_202612.csv                                       (CMS CY2027 Landscape, 12/14/2026 refresh)
  data/rates.js                                                     (county-capped CY2027 Ratebook curves)
  data/site.js                                                      (2027/2030 Star Ratings with Table 12 CAI)

Proposed rule references (CMS-4214-P2, FR Doc. 2026-23960):
  § 516.100(a): Mandatory participation by parent org x state x cohort (includes unrated contracts)
  § 516.100(b)(1) eligible: HMO, local PPO, C-SNP, PFFS, D-SNP (subject to (c))
  § 516.100(b)(2) ineligible: I-SNP, MSA, regional PPO, EGWP
  § 516.5 "Cohort": General Enrollment (HMO, PPO, PFFS, C-SNP) or D-SNP
  § 516.5 "Low enrollment": fewer than 500 enrollees per parent, cohort, and state
  § 516.150(b)(2): D-SNPs move to D-SNP-only contracts
  § 516.215(d)(1): Minimum 50% of non-improvement measures (6 of 12 available; 7 of 13 with MTM flagged)
  § 516.230(b)(4)/(c)(4): Low enrollment / insufficient data / unrated -> +3.5 pts / 65% rebate
  § 516.600(j)(2): Eliminates double-bonus in ADVaNCE MA while keeping county Pre-ACA caps
"""
import csv, json, collections, os, sys, openpyxl

DATA = os.environ.get('DATA', '/workspace/stars-desk-data/cms')
HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(HERE, '..', 'data', 'site.js')
RATES_JS = os.path.join(HERE, '..', 'data', 'rates.js')
OUT = os.path.join(HERE, '..', 'data', 'diamond_base.json')

# Completed affiliation overrides (dated provenance; applied to unrated contracts if any match)
AFFILIATIONS = {
    'Independent Health Association, Inc.': 'MVP Health Care, Inc.',
    'Independent Health': 'MVP Health Care, Inc.',
}

S = json.loads(open(SITE, encoding='utf-8').read().split('=', 1)[1].rstrip().rstrip(';'))
RT = json.loads(open(RATES_JS, encoding='utf-8').read().split('=', 1)[1].rstrip().rstrip(';'))
RTC = RT['c']
GRID = RT['meta']['grid']
sd = S['simdata']
ELIG_STATES = {st for st, info in S['states'].items() if info.get('eligible')}

# ---- 1. Plan classification across ALL contracts in Dec 2026 CPSC ----
cinfo = os.path.join(DATA, 'cpsc_2026_12/CPSC_Enrollment_2026_12/CPSC_Contract_Info_2026_12.csv')
cenr = os.path.join(DATA, 'cpsc_2026_12/CPSC_Enrollment_2026_12/CPSC_Enrollment_Info_2026_12.csv')
snpx = os.path.join(DATA, 'snp_2026_12/SNP_2026_12/SNP_2026_12.xlsx')
land = os.path.join(DATA, 'land2027/CY2027_Landscape_202612/CY2027_Landscape_202612.csv')

snp = {}
wb = openpyxl.load_workbook(snpx, read_only=True)
ws = wb['SNP_REPORT_PART_17']
hdr = None
for row in ws.iter_rows(values_only=True):
    if hdr is None:
        hdr = row
        continue
    d = dict(zip(hdr, row))
    t = {'Dual-Eligible': 'D', 'Chronic or Disabling Condition': 'C', 'Institutional': 'I'}.get(d['Special Needs Plan Type'])
    if t and d['Contract Number']:
        snp[(d['Contract Number'].strip(), str(d['Plan ID']).zfill(3))] = t

l27 = collections.defaultdict(set)
l27snp = {}
for r in csv.DictReader(open(land, encoding='latin-1')):
    cid = r['Contract ID'].strip()
    l27[cid].add(r['Plan Type'].strip())
    if r.get('SNP Type') in ('Dual-Eligible', 'Chronic or Disabling Condition', 'Institutional'):
        l27snp[(cid, r['Plan ID'].strip())] = {
            'Dual-Eligible': 'D', 'Chronic or Disabling Condition': 'C', 'Institutional': 'I'
        }[r['SNP Type']]

plan = {}
cpsc_meta = {}
unknown_snp_plans = []
for r in csv.DictReader(open(cinfo, encoding='latin-1')):
    cid, pid = r['Contract ID'].strip(), r['Plan ID'].strip()
    if not pid:
        continue
    pt = r['Plan Type'].strip()
    ot = r['Organization Type'].strip()
    par = r['Parent Organization'].strip()
    par = AFFILIATIONS.get(par, par)
    if cid not in cpsc_meta:
        cpsc_meta[cid] = {
            'orgType': ot, 'parent': par,
            'name': r['Organization Marketing Name'].strip(),
            'legal': r['Organization Name'].strip(),
            'scope': 'pffs' if ot == 'PFFS' else ('local' if ot == 'Local CCP' else 'other'),
        }
    egwp = r['EGHP'] == 'Yes' or (pid.isdigit() and int(pid) >= 800)
    if egwp:
        b = 'E'
    elif 'MSA' in pt:
        b = 'M'
    elif 'Regional PPO' in pt:
        b = 'R'
    elif r['SNP Plan'] == 'Yes':
        t = snp.get((cid, pid)) or l27snp.get((cid, pid))
        if t is None:
            unknown_snp_plans.append((cid, pid, ot, pt))
            t = 'C'
        b = t
    elif pt in ('HMO/HMOPOS', 'Local PPO', 'PFFS') or 'HMO' in pt or pt == 'Local PPO':
        b = 'G'
    else:
        b = 'O'
    plan[(cid, pid)] = b

# Enrollment by contract x state x bucket from Dec 2026 CPSC
stb = collections.defaultdict(lambda: collections.defaultdict(collections.Counter))
for r in csv.DictReader(open(cenr, encoding='latin-1')):
    e = r['Enrollment'].strip()
    if not e.isdigit():
        continue
    cid, pid, st = r['Contract Number'].strip(), r['Plan ID'].strip(), r['State'].strip()
    b = plan.get((cid, pid))
    if b is None:
        continue
    stb[cid][st or '?'][b] += int(e)

BUCKETS = ['G', 'C', 'D', 'E', 'I', 'M', 'R', 'O']


def shares(counter):
    t = sum(counter.values())
    return {b: counter[b] / t for b in BUCKETS if counter[b]} if t else None


def classify_contract(cid):
    nat = collections.Counter()
    for st, cnt in stb.get(cid, {}).items():
        nat.update(cnt)
    tot = sum(nat.values())
    has = {b for b in BUCKETS if nat[b] > 0}
    gen = bool(has & {'G', 'C'})
    dsnp = 'D' in has
    eg = 'E' in has
    other_inel = has & {'I', 'M', 'R'}
    in27 = cid in l27
    if not has:
        cls = 'unknown'
    elif eg and not gen and not dsnp and not other_inel:
        cls = 'egwp'
    elif dsnp and not gen and not eg and not other_inel:
        cls = 'dsnp'
    elif gen and not dsnp and not eg and not other_inel:
        cls = 'general'
    elif not gen and not dsnp:
        cls = 'ineligible'
    else:
        cls = 'mixed'
    egwp27 = (not in27) and eg and cls != 'egwp'
    return {
        'cls': cls, 'enr': tot,
        'mix': {b: nat[b] for b in BUCKETS if nat[b]},
        'in27': in27, 'egwp27': egwp27,
        'pt27': sorted(l27.get(cid, [])),
    }


# ---- 2. Build contract universe: ALL rated local+PFFS + ALL unrated Local CCP/PFFS ----
byid = {c['id']: c for c in S['contracts']}
rated_elig_contracts = [c for c in S['contracts'] if c['scope'] in ('local', 'pffs')]
rated_ids = {c['id'] for c in S['contracts']}

contracts = {}
for c in S['contracts']:
    contracts[c['id']] = classify_contract(c['id'])

# Add unrated Local CCP / PFFS contracts with published Dec 2026 enrollment
unrated_contracts = []
for cid, cm in sorted(cpsc_meta.items()):
    if cid in rated_ids:
        continue
    if cm['orgType'] not in ('Local CCP', 'PFFS'):
        continue
    st_tot = {st: sum(cnt.values()) for st, cnt in stb.get(cid, {}).items() if st != '?' and sum(cnt.values()) > 0}
    if not st_tot:
        continue
    info = classify_contract(cid)
    info['unrated'] = True
    contracts[cid] = info
    unrated_contracts.append({
        'id': cid,
        'parent': cm['parent'],
        'name': cm['name'],
        'scope': cm['scope'],
        'unrated': True,
        'ov27': None,
        'fit': None,
        'm27': {},
        'st': st_tot,
    })

all_modeled = rated_elig_contracts + unrated_contracts

# ---- 3. Exact county-benchmark bonus dollar helpers (zero flat $1,350 PMPM!) ----
def rate_of(cid, st):
    r = RTC.get(cid, {}).get(st)
    if r:
        return r  # [mem, b0, b35, b5, curve]
    # Fallback to national average only if a contract-state has no ratebook entry
    m = RT['meta']
    b0, b35, b5, adv5 = m['natB0'], m['natB35'], m['natB5'], m['natAdv5']
    curve = [round(b0 + (adv5 - b0) * (p / 5.0), 2) for p in GRID]
    return [0, b0, b35, b5, curve]


def star_bonus_pmpm(r, star):
    b0, b35, b5 = r[1], r[2], r[3]
    if star is None:
        return max(0.0, b35 - b0)   # CMS new/unrated 3.5% rate
    return max(0.0, b5 - b0) if star >= 4.0 else 0.0


def star_pts(star):
    if star is None:
        return 3.5
    return 5.0 if star >= 4.0 else 0.0


def star_reb(star):
    if star is None:
        return 65.0
    return 70.0 if star >= 4.5 else (65.0 if star >= 3.5 else 50.0)


def r2(x):
    return round(x + 1e-12, 2)


# ---- 4. Split every contract x state into eligible cohort pieces + direct excluded pieces ----
code2key = {m['code']: m['key'] for m in S['measures']}
frac = {'C04', 'C05', 'C12', 'C14', 'C17', 'C20', 'D08', 'D09', 'D10'}

pieces = collections.defaultdict(list)       # (parent, st, cohort) -> [(cid, members, split, unrated)]
excl_pieces = collections.defaultdict(list)  # (parent, st) -> [(cid, members, bucket_map)]
missing_rate_pieces = 0
classification_exceptions = []

for c in all_modeled:
    cid = c['id']
    info = contracts[cid]
    is_unr = bool(c.get('unrated'))
    par = c['parent'].strip()
    natc = collections.Counter(info['mix'])
    if info['egwp27']:
        classification_exceptions.append({'id': cid, 'reason': 'egwp27_not_in_cy2027_landscape', 'enr': info['enr']})

    for st, n in c['st'].items():
        if n <= 0:
            continue
        if cid not in RTC or st not in RTC[cid]:
            missing_rate_pieces += 1
        key = (par, st)

        # Pure EGWP, egwp27, or non-eligible state (AK/territories) -> excluded piece
        if info['cls'] == 'egwp' or info['egwp27']:
            excl_pieces[key].append((cid, n, {'E': n}, is_unr))
            continue

        sh = shares(stb.get(cid, {}).get(st, collections.Counter())) or shares(natc)
        if sh is None:
            classification_exceptions.append({'id': cid, 'st': st, 'reason': 'no_cpsc_mix_fallback_G', 'enr': n})
            sh = {'G': 1.0}

        if st not in ELIG_STATES:
            # Non-model states/territories (AK, PR, VI, etc.) stay on Star Ratings
            by_b = {b: n * v for b, v in sh.items() if v > 0}
            excl_pieces[key].append((cid, n, by_b, is_unr))
            continue

        g = round(n * (sh.get('G', 0) + sh.get('C', 0)))
        dd = round(n * sh.get('D', 0))
        if g + dd > n:
            dd = n - g
        x = n - g - dd
        if g > 0:
            pieces[key + ('G',)].append((cid, g, False, is_unr))
        if dd > 0:
            pieces[key + ('D',)].append((cid, dd, g > 0 or info['cls'] == 'mixed', is_unr))
        if x > 0:
            xs = {b: sh.get(b, 0) for b in ('E', 'I', 'M', 'R', 'O')}
            t = sum(xs.values()) or 1.0
            by_b = {b: x * v / t for b, v in xs.items() if v > 0}
            excl_pieces[key].append((cid, x, by_b, is_unr))

# ---- 5. Build parent index, units, and exact direct excluded rows ----
all_parents = sorted({k[0] for k in pieces} | {k[0] for k in excl_pieces})
# Keep existing simdata parent ordering first for stability, then append new parents
parents = [p.strip() for p in sd['parents'] if p.strip() in set(all_parents)]
seen_p = set(parents)
for p in all_parents:
    if p not in seen_p:
        parents.append(p)
        seen_p.add(p)
pidx = {p: i for i, p in enumerate(parents)}

units, umeta = [], []
unit_d27_by_ps = collections.Counter()
unit_d30_by_ps = collections.Counter()
unit_mem_by_ps = collections.Counter()
base30P_exact = [0.0] * len(parents)
base27_exact = 0.0
base30_exact = 0.0

for (par, st, coh), plist in sorted(pieces.items()):
    tot = sum(n for _, n, _, _ in plist)
    assert tot > 0
    rated_plist = [(cid, n, sp) for cid, n, sp, unr in plist if not unr]
    unrated_mem = sum(n for _, n, _, unr in plist if unr)
    has_rated = len(rated_plist) > 0

    vals = []
    for code in sd['measures']:
        k = code2key[code]
        num = den = 0.0
        for cid, n, _ in rated_plist:
            v = byid[cid]['m27'].get(k)
            if not v or v[1] is None:
                continue
            x = v[0] if v[0] is not None else (v[1] - 1) / 4 * 100
            if code in frac:
                x = x / 100.0
            num += x * n
            den += n
        vals.append(round(num / den, 5) if den > 0 else None)

    nn = sum(1 for j, v in enumerate(vals) if v is not None and sd['measures'][j] not in ('C29', 'D04'))
    if not has_rated:
        elig_status = 'unrated'
        scored = 0
    elif tot < 500:
        elig_status = 'low_enrollment'
        scored = 0
    elif nn < 6:
        elig_status = 'insufficient_measures'
        scored = 0
    else:
        elig_status = 'scored'
        scored = 1
    borderline_mtm = bool(scored == 1 and nn == 6)

    # Exact county-benchmark bonus dollars for Star Ratings (2027, 2030) and ADVaNCE MA 11-point curve
    d27_f = d30_f = 0.0
    adv_curve_f = [0.0] * len(GRID)
    q27_num = q30_num = s27_num = s30_num = r27_num = r30_num = 0.0
    rated_tot = 0

    for cid, n, _, unr in plist:
        r = rate_of(cid, st)
        b0 = r[1]
        curve = r[4]
        ov = None if unr else byid[cid]['ov27']
        r30 = None if unr else ((byid[cid].get('fit') or {}).get('y30') or {}).get('rating')

        d27_f += n * 12.0 * star_bonus_pmpm(r, ov)
        d30_f += n * 12.0 * star_bonus_pmpm(r, r30)
        for k_i in range(len(GRID)):
            adv_curve_f[k_i] += n * 12.0 * max(0.0, curve[k_i] - b0)

        q27_num += star_pts(ov) * n
        q30_num += star_pts(r30) * n
        r27_num += star_reb(ov) * n
        r30_num += star_reb(r30) * n
        if ov is not None:
            s27_num += ov * n
            rated_tot += n
        if r30 is not None:
            s30_num += r30 * n

    d27 = round(d27_f)
    d30 = round(d30_f)
    adv_curve = [round(v) for v in adv_curve_f]
    assert d27 >= 0 and d30 >= 0 and all(v >= 0 for v in adv_curve)

    Q27 = r2(q27_num / tot)
    Q30 = r2(q30_num / tot)
    i = len(units)
    # Unit tuple for sim.js:
    # [0:pidx, 1:st, 2:mem, 3:scored, 4:d27, 5:d30, 6:vals, 7:isDsnp, 8:advCurve, 9:eligStatus]
    units.append([pidx[par], st, tot, scored, d27, d30, vals, 1 if coh == 'D' else 0, adv_curve, elig_status])
    umeta.append({
        'i': i, 'parent': par, 'st': st, 'cohort': coh, 'mem': tot,
        'elig': scored, 'status': elig_status, 'nMeasures': nn,
        'borderlineMtm': borderline_mtm, 'unratedMem': unrated_mem,
        'd27': d27, 'd30': d30, 'q27': Q27, 'q30': Q30,
        's27': round(s27_num / rated_tot, 2) if rated_tot else None,
        's30': round(s30_num / rated_tot, 2) if rated_tot else None,
        'r27': round(r27_num / tot, 1),
        'r30': round(r30_num / tot, 1),
        'ids': [[cid, n, 1 if sp else 0, 1 if unr else 0] for cid, n, sp, unr in plist],
    })
    unit_d27_by_ps[(par, st)] += d27
    unit_d30_by_ps[(par, st)] += d30
    unit_mem_by_ps[(par, st)] += tot
    base30P_exact[pidx[par]] += d30
    base27_exact += d27
    base30_exact += d30

# Direct calculation of excluded/ineligible rows (NEVER subtract rounded parent - rounded cohorts!)
rest30 = collections.Counter()
restOut = {}
for (par, st), elist in sorted(excl_pieces.items()):
    mem = sum(n for _, n, _, _ in elist)
    if mem <= 0:
        continue
    d27_f = d30_f = 0.0
    by_bucket = collections.Counter()
    for cid, n, by_b, unr in elist:
        r = rate_of(cid, st)
        ov = None if unr else byid[cid]['ov27']
        r30 = None if unr else ((byid[cid].get('fit') or {}).get('y30') or {}).get('rating')
        d27_f += n * 12.0 * star_bonus_pmpm(r, ov)
        d30_f += n * 12.0 * star_bonus_pmpm(r, r30)
        for b, v in by_b.items():
            by_bucket[b] += v
    d27 = round(d27_f)
    d30 = round(d30_f)
    assert mem > 0 and d27 >= 0 and d30 >= 0, f"Negative or zero-member excluded row: {par}|{st} mem={mem} d27={d27} d30={d30}"
    rest30[st] += d30
    base30P_exact[pidx[par]] += d30
    base27_exact += d27
    base30_exact += d30
    restOut[par + '|' + st] = {
        'mem': mem, 'd27': d27, 'd30': d30,
        'by': {b: round(v) for b, v in by_bucket.items() if round(v) > 0},
    }

# ---- 6. Hard reconciliation assertions ----
for k, v in restOut.items():
    assert v['mem'] > 0, f"Zero-member rest row {k}"
    assert v['d27'] >= 0 and v['d30'] >= 0, f"Negative rest dollars {k}: {v}"

tot_elig_d30 = sum(m['d30'] for m in umeta)
tot_excl_d30 = sum(v['d30'] for v in restOut.values())
tot_parent_d30 = sum(round(x) for x in base30P_exact)
assert tot_elig_d30 + tot_excl_d30 == round(base30_exact) == tot_parent_d30, (
    f"Dollar reconciliation failed: elig={tot_elig_d30} excl={tot_excl_d30} base={base30_exact} parent={tot_parent_d30}"
)

tot_elig_mem = sum(m['mem'] for m in umeta)
tot_excl_mem = sum(v['mem'] for v in restOut.values())
tot_input_mem = sum(n for c in all_modeled for st, n in c['st'].items() if n > 0)
assert tot_elig_mem + tot_excl_mem == tot_input_mem, (
    f"Member reconciliation failed: elig={tot_elig_mem} + excl={tot_excl_mem} != input={tot_input_mem}"
)

base30P = [round(x) for x in base30P_exact]
simdata = dict(sd)
simdata['parents'] = parents
simdata['units'] = units
simdata['base30P'] = base30P
simdata['rest30'] = dict(rest30)
simdata['base27'] = round(base27_exact)
simdata['base30'] = round(base30_exact)
simdata['grid'] = GRID
simdata['benchBasis'] = 'CY2027 CMS Ratebook county-capped benchmarks (Risk2027.csv), risk score 1.0'

natsum = collections.Counter()
for m in umeta:
    natsum['G' if m['cohort'] == 'G' else 'D'] += m['mem']
for v in restOut.values():
    natsum['X'] += v['mem']

status_counts = collections.Counter(m['status'] for m in umeta)
borderline_units = [f"{m['parent']} ({m['st']} {m['cohort']})" for m in umeta if m['borderlineMtm']]
clsCount = collections.Counter(
    contracts[c['id']]['cls'] if not contracts[c['id']]['egwp27'] else 'egwp27'
    for c in rated_elig_contracts
)

out_obj = {
    'contracts': contracts,
    'simdata': simdata,
    'units': umeta,
    'rest': restOut,
    'summary': {
        'members': dict(natsum),
        'classes': dict(clsCount),
        'statusCounts': dict(status_counts),
        'borderlineMtmUnits': borderline_units,
        'pffsContractsAdded': sorted(c['id'] for c in rated_elig_contracts if c['scope'] == 'pffs'),
        'unratedContractsEvaluated': len(unrated_contracts),
        'unratedEligibleMembers': sum(m['unratedMem'] for m in umeta),
        'unknownSnpPlans': len(unknown_snp_plans),
        'missingRatePieces': missing_rate_pieces,
        'classificationExceptions': classification_exceptions,
        'notIn27': sorted(c['id'] for c in rated_elig_contracts if not contracts[c['id']]['in27']),
    },
}

json.dump(out_obj, open(OUT, 'w', encoding='utf-8'), separators=(',', ':'))
print(f"Wrote {OUT}")
print(f"  units={len(units)} (G={sum(1 for m in umeta if m['cohort']=='G')}, D={sum(1 for m in umeta if m['cohort']=='D')})")
print(f"  statusCounts={dict(status_counts)}, borderlineMtm(nn==6)={len(borderline_units)}: {borderline_units}")
print(f"  members: G={natsum['G']:,}, D={natsum['D']:,}, X={natsum['X']:,}, total={sum(natsum.values()):,}")
print(f"  unratedContracts={len(unrated_contracts)}, unratedEligibleMem={out_obj['summary']['unratedEligibleMembers']:,}")
print(f"  pffsAdded={out_obj['summary']['pffsContractsAdded']}")
print(f"  base27=${simdata['base27']:,}, base30=${simdata['base30']:,}, rest30=${tot_excl_d30:,}, missingRates={missing_rate_pieces}")
print(f"  ALL RECONCILIATION ASSERTIONS PASSED (0 negative excluded rows, 0 rounding drift)")

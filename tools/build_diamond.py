#!/usr/bin/env python3
"""Build data/diamond_base.json: ADVaNCE MA eligibility, cohorts, and cohort units.

Public inputs (set DATA to the folder that holds them):
  CPSC_Contract_Info_2026_12.csv, CPSC_Enrollment_Info_2026_12.csv  (CMS monthly CPSC, Dec 2026)
  SNP_2026_12.xlsx                                                  (CMS SNP Comprehensive Report, Dec 2026)
  CY2027_Landscape_202612.csv                                       (CMS CY2027 Landscape, 12/14/2026 refresh)
Proposed rule references (CMS-4214-P2, FR Doc. 2026-23960):
  § 516.100(b)(1) eligible: HMO, local PPO, C-SNP, PFFS, D-SNP (subject to (c))
  § 516.100(b)(2) ineligible: I-SNP, MSA, regional PPO, EGWP
  § 516.5 "Cohort": General Enrollment (HMO, PPO, PFFS, C-SNP) or D-SNP
  § 516.5 "Low enrollment": fewer than 500 enrollees per parent, cohort, and state
  § 516.150(b)(2): D-SNPs move to D-SNP-only contracts (new contract number)
"""
import csv, json, collections, os, sys, openpyxl

DATA = os.environ.get('DATA', '/workspace/stars-desk-data/cms')
SITE = os.path.join(os.path.dirname(__file__), '..', 'data', 'site.js')
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'diamond_base.json')

S = json.loads(open(SITE).read().split('=', 1)[1].rstrip().rstrip(';'))
sd = S['simdata']

# ---- plan classification -------------------------------------------------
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
        hdr = row; continue
    d = dict(zip(hdr, row))
    t = {'Dual-Eligible': 'D', 'Chronic or Disabling Condition': 'C', 'Institutional': 'I'}.get(d['Special Needs Plan Type'])
    if t and d['Contract Number']:
        snp[(d['Contract Number'], str(d['Plan ID']).zfill(3))] = t

l27 = collections.defaultdict(set)      # contract -> plan types offered to individuals in CY2027
l27snp = {}
for r in csv.DictReader(open(land, encoding='latin-1')):
    cid = r['Contract ID']
    l27[cid].add(r['Plan Type'])
    if r.get('SNP Type') in ('Dual-Eligible', 'Chronic or Disabling Condition', 'Institutional'):
        l27snp[(cid, r['Plan ID'])] = {'Dual-Eligible': 'D', 'Chronic or Disabling Condition': 'C', 'Institutional': 'I'}[r['SNP Type']]

plan = {}
unknown_snp = 0
for r in csv.DictReader(open(cinfo, encoding='latin-1')):
    cid, pid = r['Contract ID'], r['Plan ID']
    if not pid: continue
    pt = r['Plan Type']
    egwp = r['EGHP'] == 'Yes' or (pid.isdigit() and int(pid) >= 800)
    if egwp: b = 'E'
    elif 'MSA' in pt: b = 'M'
    elif 'Regional PPO' in pt: b = 'R'
    elif r['SNP Plan'] == 'Yes':
        t = snp.get((cid, pid)) or l27snp.get((cid, pid))
        if t is None: unknown_snp += 1; t = 'C'
        b = {'D': 'D', 'C': 'C', 'I': 'I'}[t]
    elif pt in ('HMO/HMOPOS', 'Local PPO', 'PFFS') or 'HMO' in pt or pt == 'Local PPO': b = 'G'
    else: b = 'O'   # cost, PDP, PACE, demo
    plan[(cid, pid)] = b

# enrollment by contract x state x bucket (published cells only)
stb = collections.defaultdict(lambda: collections.defaultdict(collections.Counter))
for r in csv.DictReader(open(cenr, encoding='latin-1')):
    e = r['Enrollment'].strip()
    if not e.isdigit(): continue
    cid, pid, st = r['Contract Number'], r['Plan ID'], r['State']
    b = plan.get((cid, pid))
    if b is None: continue
    stb[cid][st or '?'][b] += int(e)

BUCKETS = ['G', 'C', 'D', 'E', 'I', 'M', 'R', 'O']   # C = C-SNP (General Enrollment cohort)

def shares(counter):
    t = sum(counter.values())
    return {b: counter[b] / t for b in BUCKETS if counter[b]} if t else None

contracts = {}
for c in S['contracts']:
    cid = c['id']
    nat = collections.Counter()
    for st, cnt in stb.get(cid, {}).items(): nat.update(cnt)
    tot = sum(nat.values())
    has = {b for b in BUCKETS if nat[b] > 0}
    gen = bool(has & {'G', 'C'}); dsnp = 'D' in has; eg = 'E' in has
    other_inel = has & {'I', 'M', 'R'}
    in27 = cid in l27
    if not has: cls = 'unknown'
    elif eg and not gen and not dsnp and not other_inel: cls = 'egwp'
    elif dsnp and not gen and not eg and not other_inel: cls = 'dsnp'
    elif gen and not dsnp and not eg and not other_inel: cls = 'general'
    elif not gen and not dsnp: cls = 'ineligible'
    else: cls = 'mixed'
    egwp27 = (not in27) and eg and cls != 'egwp'
    contracts[cid] = {
        'cls': cls, 'enr': tot,
        'mix': {b: nat[b] for b in BUCKETS if nat[b]},
        'in27': in27, 'egwp27': egwp27,
        'pt27': sorted(l27.get(cid, [])),
    }

# ---- cohort pieces at contract x state, on October county-reported members ----
code2key = {m['code']: m['key'] for m in S['measures']}
frac = {'C04', 'C05', 'C12', 'C14', 'C17', 'C20', 'D08', 'D09', 'D10'}
loc = [c for c in S['contracts'] if c['scope'] == 'local']
byid = {c['id']: c for c in S['contracts']}

def r2(x): return round(x + 1e-12, 2)
def qp(s): return 5 if s is not None and s >= 4 else 0
def reb(s): return 70 if s >= 4.5 else (65 if s >= 3.5 else 50)

pieces = collections.defaultdict(list)   # (parent, st, cohort) -> [(cid, members, split)]
rest = collections.defaultdict(lambda: collections.defaultdict(int))  # (parent, st) -> bucket -> members
for c in loc:
    cid = c['id']; info = contracts[cid]
    natc = collections.Counter(info['mix'])
    for st, n in c['st'].items():
        if n <= 0: continue
        key = (c['parent'].strip(), st)
        if info['cls'] == 'egwp' or info['egwp27']:
            rest[key]['E'] += n; continue
        sh = shares(stb.get(cid, {}).get(st, collections.Counter())) or shares(natc) or {'G': 1.0}
        g = round(n * (sh.get('G', 0) + sh.get('C', 0)))
        dd = round(n * sh.get('D', 0))
        if g + dd > n: dd = n - g
        x = n - g - dd
        if g > 0: pieces[key + ('G',)].append((cid, g, False))
        if dd > 0: pieces[key + ('D',)].append((cid, dd, g > 0 or info['cls'] == 'mixed'))
        if x > 0:
            # split the ineligible remainder by bucket shares for display
            xs = {b: sh.get(b, 0) for b in ('E', 'I', 'M', 'R', 'O')}
            t = sum(xs.values()) or 1
            for b, v in xs.items():
                if v: rest[key][b] += x * v / t

# Drop parent names that no longer own any unit or rest row (for example an organization folded
# into another after a completed affiliation; see tools/apply_affiliations.py).
_used = {k[0] for k in pieces} | {k[0] for k in rest} | {u['parent'].strip() for u in S['units']}
parents = [p for p in sd['parents'] if p.strip() in _used]
pidx = {p.strip(): i for i, p in enumerate(parents)}
units, umeta = [], []
for (par, st, coh), plist in sorted(pieces.items()):
    if par not in pidx: pidx[par] = len(parents); parents.append(par)
    tot = sum(n for _, n, _ in plist)
    vals = []
    for code in sd['measures']:
        k = code2key[code]; num = den = 0
        for cid, n, _ in plist:
            v = byid[cid]['m27'].get(k)
            if not v or v[1] is None: continue
            x = v[0] if v[0] is not None else (v[1] - 1) / 4 * 100
            if code in frac: x = x / 100
            num += x * n; den += n
        vals.append(round(num / den, 5) if den else None)
    nn = sum(1 for j, v in enumerate(vals) if v is not None and sd['measures'][j] not in ('C29', 'D04'))
    scored = 1 if (tot >= 500 and nn >= 6) else 0
    ov = {cid: byid[cid]['ov27'] for cid, _, _ in plist}
    m30 = {cid: (byid[cid].get('fit') or {}).get('y30', {}).get('rating') if byid[cid].get('fit') else None for cid, _, _ in plist}
    Q27 = r2(sum(qp(ov[c]) * n for c, n, _ in plist) / tot)
    Q30 = r2(sum(qp(m30[c]) * n for c, n, _ in plist if m30[c] is not None) / tot)
    d27 = round(tot * 12 * 1350 * Q27 / 100); d30 = round(tot * 12 * 1350 * Q30 / 100)
    i = len(units)
    units.append([pidx[par], st, tot, scored, d27, d30, vals, 1 if coh == 'D' else 0])
    umeta.append({'i': i, 'parent': par, 'st': st, 'cohort': coh, 'mem': tot, 'elig': scored, 'nMeasures': nn,
                  'd27': d27, 'd30': d30, 'q27': Q27, 'q30': Q30,
                  's27': round(sum(ov[c] * n for c, n, _ in plist) / tot, 2),
                  's30': round(sum((m30[c] or 0) * n for c, n, _ in plist) / tot, 2),
                  'r27': round(sum(reb(ov[c]) * n for c, n, _ in plist) / tot, 1),
                  'r30': round(sum(reb(m30[c] or 0) * n for c, n, _ in plist) / tot, 1),
                  'ids': [[c, n, 1 if sp else 0] for c, n, sp in plist]})

# rest: parent-state members and 2030 dollars that stay on Star Ratings
U = {(u['parent'].strip(), u['st']): u for u in S['units']}
rest30, restOut = collections.Counter(), {}
for (par, st), u in U.items():
    cu = [m for m in umeta if m['parent'] == par and m['st'] == st]
    d30 = u['d30'] - sum(m['d30'] for m in cu)
    d27 = u['d27'] - sum(m['d27'] for m in cu)
    mem = u['mem'] - sum(m['mem'] for m in cu)
    rest30[st] += d30
    if mem > 0 or abs(d30) > 0:
        restOut[par + '|' + st] = {'mem': mem, 'd27': d27, 'd30': d30, 'by': {b: round(v) for b, v in rest.get((par, st), {}).items() if round(v) > 0}}

base30P = [0] * len(parents)
for u in S['units']: base30P[pidx[u['parent'].strip()]] += u['d30']

simdata = dict(sd)
simdata['parents'] = parents
simdata['units'] = units
simdata['base30P'] = base30P
simdata['rest30'] = dict(rest30)

# national eligibility summary on October county-reported members (local MA)
natsum = collections.Counter()
for m in umeta: natsum['G' if m['cohort'] == 'G' else 'D'] += m['mem']
for v in restOut.values(): natsum['X'] += v['mem']
clsCount = collections.Counter(contracts[c['id']]['cls'] if not contracts[c['id']]['egwp27'] else 'egwp27' for c in loc)

json.dump({'contracts': contracts, 'simdata': simdata, 'units': umeta, 'rest': restOut,
           'summary': {'members': dict(natsum), 'classes': dict(clsCount), 'unknownSnpPlans': unknown_snp,
                       'notIn27': sorted(c['id'] for c in loc if not contracts[c['id']]['in27'])}},
          open(OUT, 'w'), separators=(',', ':'))
print('units', len(units), 'G', sum(1 for m in umeta if m['cohort'] == 'G'), 'D', sum(1 for m in umeta if m['cohort'] == 'D'))
print('members', dict(natsum), 'sum', sum(natsum.values()), 'site', sum(u['mem'] for u in S['units']))
print('classes', dict(clsCount), 'unknown snp plans', unknown_snp)
print('base30 check', sum(base30P), sd['base30'], 'rest30', sum(rest30.values()))
for cid in ['H5042', 'H3335', 'H7524', 'H3351', 'H3388']:
    print(cid, contracts.get(cid))
print('notIn27 local', [c for c in loc if not contracts[c['id']]['in27']].__len__(), [ (c['id'],contracts[c['id']]['cls'],contracts[c['id']]['egwp27']) for c in loc if not contracts[c['id']]['in27']])

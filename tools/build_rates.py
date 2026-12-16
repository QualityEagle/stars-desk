#!/usr/bin/env python3
"""Build data/rates.js: plan-weighted county benchmarks for the rebate estimate.

Inputs (public CMS files, under DATA, default /workspace/stars-desk-data/cms):
  rates/rb/CSV/CountyRate2027.csv   CY2027 MA Rate Book (county rates, 0% / 3.5% / 5% bonus)
  cpsc_2026_12/.../CPSC_Enrollment_Info_2026_12.csv   SSA-to-FIPS county crosswalk
Contract county members come from data/site.js (c.ec, October 2026 county enrollment).

Per county:
  b0  = Parts A&B 0% bonus rate (benchmark with no quality bonus, risk score 1.0)
  b5  = Parts A&B 5% bonus rate (includes the doubled bonus in qualifying counties and the benchmark cap)
  pp  = dollars per 1 percentage point of applicable-percentage increase, without doubling,
        used for the ADVaNCE MA benchmark adjustment (proposed 516.230(b)), capped at b5.
Per contract and state: member-weighted b0, b5, pp over the contract's counties in that state.
"""
import csv, json, os, re, glob
HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(HERE, '..')
DATA = os.environ.get('DATA', '/workspace/stars-desk-data/cms')

def num(s):
    s = (s or '').replace(',', '').replace('$', '').strip()
    try: return float(s)
    except ValueError: return None

raw = open(os.path.join(SITE, 'data/site.js')).read()
S = json.loads(raw[raw.index('{'):raw.rindex('}') + 1])

xw = {}
for f in glob.glob(os.path.join(DATA, 'cpsc_2026_12/**/CPSC_Enrollment_Info_2026_12.csv'), recursive=True):
    with open(f, newline='', encoding='latin-1') as fh:
        for r in csv.DictReader(fh):
            ssa, fips = r['SSA State County Code'].strip(), r['FIPS State County Code'].strip()
            if ssa and fips: xw[ssa] = fips.zfill(5)

county = {}
nb = {'single': 0, 'double': 0, 'capped': 0, 'flat': 0}
with open(os.path.join(DATA, 'rates/rb/CSV/CountyRate2027.csv'), newline='', encoding='utf-8-sig') as fh:
    rows = list(csv.reader(fh))
hdr = next(i for i, r in enumerate(rows) if r and r[0].strip() == 'Code')
for r in rows[hdr + 1:]:
    if not r or not re.match(r'^\d{5}$', r[0].strip()): continue
    b5, b35, b0 = num(r[3]), num(r[4]), num(r[5])
    if b0 is None or b5 is None: continue
    rc = (b5 - b0) / b0 if b0 else 0
    if b5 <= b0 + 0.005: pp, k = 0.0, 'flat'
    elif rc > 0.075: pp, k = (b5 - b0) / 10, 'double'
    elif rc > 0.040: pp, k = (b5 - b0) / 5, 'single'
    else: pp, k = (b5 - b0) / 5, 'capped'
    nb[k] += 1
    fips = xw.get(r[0].strip())
    if fips: county[fips] = (b0, b5, pp)

out, miss_mem, tot_mem = {}, 0, 0
nat = [0, 0, 0, 0]
for c in S['contracts']:
    if c.get('scope') != 'local': continue
    acc = {}
    for f, n in (c.get('ec') or {}).items():
        st = S['counties'].get(f, [None, None])[1]
        if not st or not n: continue
        tot_mem += n
        cr = county.get(f)
        if not cr: miss_mem += n; continue
        a = acc.setdefault(st, [0, 0, 0, 0])
        a[0] += n; a[1] += n * cr[0]; a[2] += n * cr[1]; a[3] += n * cr[2]
    if acc:
        out[c['id']] = {st: [a[0], round(a[1] / a[0], 2), round(a[2] / a[0], 2), round(a[3] / a[0], 3)] for st, a in acc.items()}
        for a in acc.values():
            for i in range(4): nat[i] += a[i]
meta = {
    'ratebook': 'CMS CY2027 Medicare Advantage Rate Book (CountyRate2027.csv), Parts A&B 0% and 5% bonus rates',
    'ratebookUrl': 'https://www.cms.gov/medicare/payment/medicare-advantage-rates-statistics/ratebooks-supporting-data/2027',
    'counties': len(county), 'countyKinds': nb,
    'members': tot_mem, 'membersNoRate': miss_mem,
    'natB0': round(nat[1] / nat[0], 2), 'natB5': round(nat[2] / nat[0], 2), 'natPP': round(nat[3] / nat[0], 3),
    'bidDefault': 77,
    'bidSource': 'MedPAC, A Data Book: Health care spending and the Medicare program, July 2026, Chart 9-7: enrollment-weighted MA bids estimated at 77 percent of benchmarks in 2026',
    'bidUrl': 'https://www.medpac.gov/wp-content/uploads/2026/07/July2026_MedPAC_DataBook_SEC.pdf',
    'bidCheck': 'CMS CY2027 Rate Book, Local EGWP rates: individual-market bid-to-benchmark ratios of 77.7% to 78.7% by quartile'
}
with open(os.path.join(SITE, 'data/rates.js'), 'w') as fh:
    fh.write('window.RATES = ' + json.dumps({'meta': meta, 'c': out}, separators=(',', ':')) + ';\n')
print(json.dumps(meta, indent=1))
print('contracts', len(out))

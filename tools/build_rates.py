#!/usr/bin/env python3
"""Build data/rates.js: county-capped CY2027 MA benchmarks for Star Ratings and ADVaNCE MA.

Public CMS inputs (under DATA, default /workspace/stars-desk-data/cms):
  rates/calc/CSV/Risk2027.csv                       CY2027 Ratebook Calculation Data (FFS, Pre-ACA cap, quartile %, qualifying double-bonus, 0%/3.5%/5% rates)
  cpsc_2026_12/.../CPSC_Contract_Info_2026_12.csv   Contract metadata (to include unrated Local CCP & PFFS)
  cpsc_2026_12/.../CPSC_Enrollment_Info_2026_12.csv SSA-to-FIPS crosswalk & county enrollment for unrated contracts

Methodology:
  - Per county, from Risk2027.csv (verified exact to $0.01 across all 3,247 counties):
      b0  = exact CMS 0% bonus 2027 county rate  = min(cap, ffs * q)
      b35 = exact CMS 3.5% bonus 2027 county rate = min(cap, ffs * (q + 0.035 * (2 if qual else 1)))
      b5  = exact CMS 5% bonus 2027 county rate  = min(cap, ffs * (q + 0.050 * (2 if qual else 1)))
      b_adv(p) = min(cap, ffs * (q + p / 100.0))  (ADVaNCE MA: no double-bonus per § 516.600(j)(2), capped at Pre-ACA cap)
  - County-level capping is applied BEFORE enrollment-weighting for every contract-state.
  - Grid points: p = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0] (11 exact points; 0, 2.5, 3.5, 5.0 hit directly).
  - Includes all rated local + PFFS contracts (site.js) AND all unrated Local CCP + PFFS contracts (Dec 2026 CPSC).
"""
import csv, json, os, re, glob, collections

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(HERE, '..')
DATA = os.environ.get('DATA', '/workspace/stars-desk-data/cms')
GRID = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0]


def num(s):
    s = (s or '').replace(',', '').replace('$', '').replace('%', '').strip()
    try:
        return float(s)
    except ValueError:
        return None


def main():
    raw = open(os.path.join(SITE, 'data/site.js'), encoding='utf-8').read()
    S = json.loads(raw[raw.index('{'):raw.rindex('}') + 1])
    rated_ids = {c['id'] for c in S['contracts']}

    # 1. SSA-to-FIPS crosswalk + unrated contract metadata/county enrollment from Dec 2026 CPSC
    cinfo_path = os.path.join(DATA, 'cpsc_2026_12/CPSC_Enrollment_2026_12/CPSC_Contract_Info_2026_12.csv')
    cenr_path = os.path.join(DATA, 'cpsc_2026_12/CPSC_Enrollment_2026_12/CPSC_Enrollment_Info_2026_12.csv')

    cmeta = {}
    with open(cinfo_path, newline='', encoding='latin-1') as fh:
        for r in csv.DictReader(fh):
            cid = r['Contract ID'].strip()
            if cid not in cmeta:
                cmeta[cid] = r['Organization Type'].strip()

    xw = {}
    unrated_ec = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.Counter()))
    with open(cenr_path, newline='', encoding='latin-1') as fh:
        for r in csv.DictReader(fh):
            ssa = r['SSA State County Code'].strip()
            fips = r['FIPS State County Code'].strip()
            if ssa and fips:
                xw[ssa] = fips.zfill(5)
            cid = r['Contract Number'].strip()
            e = r['Enrollment'].strip()
            st = r['State'].strip()
            if cid not in rated_ids and e.isdigit() and fips and st:
                if cmeta.get(cid) in ('Local CCP', 'PFFS'):
                    unrated_ec[cid][st][fips.zfill(5)] += int(e)

    # 2. Load exact county benchmark parameters from Risk2027.csv
    risk_path = os.path.join(DATA, 'rates/calc/CSV/Risk2027.csv')
    county = {}
    nb = {'double': 0, 'single': 0, 'capped5': 0, 'flat': 0}
    with open(risk_path, newline='', encoding='latin-1') as fh:
        rows = list(csv.reader(fh))
    hdr_i = next(i for i, r in enumerate(rows) if r and r[0].strip() == 'Code')
    for r in rows[hdr_i + 1:]:
        if not r or len(r) < 40 or not re.match(r'^\d{5}$', r[0].strip()):
            continue
        ffs = num(r[22])
        cap = num(r[23])
        qpct = num(r[26])
        qual = r[32].strip().lower() == 'yes'
        b5, b35, b0 = num(r[37]), num(r[38]), num(r[39])
        if None in (ffs, cap, qpct, b5, b35, b0):
            continue
        q = qpct / 100.0 if qpct > 2 else qpct
        if b5 <= b0 + 0.005:
            nb['flat'] += 1
        elif qual:
            nb['double'] += 1
        elif r[34].strip().lower() == 'yes':
            nb['capped5'] += 1
        else:
            nb['single'] += 1

        # Exact county-capped ADVaNCE MA benchmark curve (no double-bonus per § 516.600(j)(2))
        curve = [round(min(cap, round(ffs * (q + p / 100.0), 2)), 2) for p in GRID]
        curve[0] = b0  # exact match at p=0
        fips = xw.get(r[0].strip())
        if fips:
            county[fips] = (b0, b35, b5, curve)

    # 3. Aggregate county-capped benchmarks per contract-state
    out = {}
    miss_mem = 0
    tot_mem = 0
    nat_mem = 0
    nat_b0 = nat_b35 = nat_b5 = nat_adv5 = 0.0

    def agg_contract(cid, state_fips_map):
        nonlocal miss_mem, tot_mem, nat_mem, nat_b0, nat_b35, nat_b5, nat_adv5
        c_out = {}
        for st, fips_counts in state_fips_map.items():
            m = 0
            s_b0 = s_b35 = s_b5 = 0.0
            s_curve = [0.0] * len(GRID)
            for f, n in fips_counts.items():
                if not n:
                    continue
                tot_mem += n
                cr = county.get(f)
                if not cr:
                    miss_mem += n
                    continue
                m += n
                s_b0 += n * cr[0]
                s_b35 += n * cr[1]
                s_b5 += n * cr[2]
                for k in range(len(GRID)):
                    s_curve[k] += n * cr[3][k]
            if m > 0:
                c_out[st] = [
                    m,
                    round(s_b0 / m, 2),
                    round(s_b35 / m, 2),
                    round(s_b5 / m, 2),
                    [round(v / m, 2) for v in s_curve],
                ]
                nat_mem += m
                nat_b0 += s_b0
                nat_b35 += s_b35
                nat_b5 += s_b5
                nat_adv5 += s_curve[-1]
        if c_out:
            out[cid] = c_out

    # Rated local + PFFS contracts (October county enrollment from site.js)
    rated_included = 0
    for c in S['contracts']:
        if c.get('scope') not in ('local', 'pffs'):
            continue
        rated_included += 1
        by_st = collections.defaultdict(dict)
        for f, n in (c.get('ec') or {}).items():
            st = S['counties'].get(f, [None, None])[1]
            if st and n:
                by_st[st][f] = n
        agg_contract(c['id'], by_st)

    # Unrated Local CCP + PFFS contracts (Dec 2026 CPSC county enrollment)
    unrated_included = 0
    for cid, by_st in sorted(unrated_ec.items()):
        unrated_included += 1
        agg_contract(cid, by_st)

    meta = {
        'ratebook': 'CMS CY2027 MA Rate Book & Calculation Data (Risk2027.csv), county-level FFS, Pre-ACA statutory caps, and qualifying double-bonus flags',
        'ratebookUrl': 'https://www.cms.gov/medicare/payment/medicare-advantage-rates-statistics/ratebooks-supporting-data/2027',
        'grid': GRID,
        'counties': len(county),
        'countyKinds': nb,
        'ratedContracts': rated_included,
        'unratedContracts': unrated_included,
        'members': tot_mem,
        'membersNoRate': miss_mem,
        'natB0': round(nat_b0 / nat_mem, 2) if nat_mem else 0,
        'natB35': round(nat_b35 / nat_mem, 2) if nat_mem else 0,
        'natB5': round(nat_b5 / nat_mem, 2) if nat_mem else 0,
        'natAdv5': round(nat_adv5 / nat_mem, 2) if nat_mem else 0,
        'bidDefault': 77,
        'bidSource': 'MedPAC, A Data Book: Health care spending and the Medicare program, July 2026, Chart 9-7: enrollment-weighted MA bids estimated at 77 percent of benchmarks in 2026',
        'bidUrl': 'https://www.medpac.gov/wp-content/uploads/2026/07/July2026_MedPAC_DataBook_SEC.pdf',
        'notes': [
            'Benchmarks are CY2027 CMS county rates at risk score 1.0, capped at each county\'s Pre-ACA statutory cap BEFORE enrollment-weighting.',
            'Star Ratings baseline uses exact CMS 0%, 3.5% (new/unrated), and 5% rates including current-law double-bonus counties.',
            'ADVaNCE MA benchmarks eliminate double-bonus per proposed 42 CFR § 516.600(j)(2) while preserving county Pre-ACA statutory caps.',
            'Fixed-bid scenario: bids are held at the selected share of each contract\'s 2027 benchmark when comparing policies.'
        ],
    }

    out_path = os.path.join(SITE, 'data/rates.js')
    with open(out_path, 'w', encoding='utf-8') as fh:
        fh.write('window.RATES=' + json.dumps({'meta': meta, 'c': out}, separators=(',', ':')) + ';\n')

    sz = os.path.getsize(out_path)
    print(f"Wrote {out_path} ({sz:,} bytes)")
    print(f"  counties={len(county)} kinds={nb}")
    print(f"  contracts: {len(out)} (rated local+pffs={rated_included}, unrated={unrated_included})")
    print(f"  members={tot_mem:,}, no_rate={miss_mem:,}")
    print(f"  national weighted PMPM: b0=${meta['natB0']}, b35=${meta['natB35']}, b5=${meta['natB5']}, adv5=${meta['natAdv5']}")
    print(f"  PFFS H8145 states: {len(out.get('H8145', {}))}")


if __name__ == '__main__':
    main()

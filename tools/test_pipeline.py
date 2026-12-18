#!/usr/bin/env python3
"""Pipeline data integrity & reconciliation test suite for Stars Desk."""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def load_js_var(rel_path, prefix):
    txt = open(os.path.join(ROOT, rel_path), encoding='utf-8').read().strip()
    assert txt.startswith(prefix), rel_path + ' must start with ' + prefix
    return json.loads(txt[len(prefix):].rstrip(';'))

passed = 0
failed = 0
def check(name, cond, msg=''):
    global passed, failed
    if cond:
        passed += 1
        print('  PASS:', name)
    else:
        failed += 1
        print('  FAIL:', name, '->', msg)

print('=== Stars Desk Pipeline Integrity Tests (Python) ===')

site = load_js_var('data/site.js', 'window.SITE=')
rates = load_js_var('data/rates.js', 'window.RATES=')
base = json.load(open(os.path.join(ROOT, 'data/diamond_base.json'), encoding='utf-8'))
diam = load_js_var('data/diamond.js', 'window.DIAMOND=')

check('site.js has caiTable12 & riaCheck metadata', 'caiTable12' in site['meta'] and 'riaCheck' in site['meta'])
ria = site['meta']['riaCheck']
check('RIA drop% within band of CMS ~58% (55%-66%)', 55.0 <= ria['dropPct'] <= 66.0, str(ria['dropPct']))
check('RIA lose-QBP% within band of CMS ~20% (17%-24%)', 17.0 <= ria['loseQbpPctOfAll'] <= 24.0, str(ria['loseQbpPctOfAll']))

h0524 = next(c for c in site['contracts'] if c['id'] == 'H0524')
check('Kaiser H0524 y30 == 3.5 with FAC 1 CAI (-0.069659)', h0524['fit']['y30']['rating'] == 3.5 and h0524['fit']['y30']['cai'] == -0.069659)

h3351_ny = rates['c']['H3351']['NY']
check('H3351 NY Star 5% > ADVaNCE 5% (double-bonus removed in ADVaNCE)', h3351_ny[3] > h3351_ny[4][-1])
check('H3351 NY b35 strictly between b0 and b5', h3351_ny[1] < h3351_ny[2] < h3351_ny[3])

for cid in ('H2816', 'H4213', 'H5435', 'H8145'):
    check('PFFS ' + cid + ' in rates.js & diamond_base.json', cid in rates['c'] and any(id_ == cid for u in base['units'] for id_, *_ in u['ids']))

neg_rest = [k for k, v in base['simdata']['rest30'].items() if v < 0]
neg_par = [k for k, r in base['rest'].items() if r['d27'] < 0 or r['d30'] < 0]
check('Zero negative state excluded-member rows', len(neg_rest) == 0, str(neg_rest))
check('Zero negative parent-state excluded-member rows', len(neg_par) == 0, str(neg_par))

tot_u_d30 = sum(u['d30'] for u in base['units'])
tot_r_d30 = sum(base['simdata']['rest30'].values())
check('Unit d30 + rest30 reconciles to base30 within $10', abs((tot_u_d30 + tot_r_d30) - base['simdata']['base30']) < 10.0, str(abs((tot_u_d30 + tot_r_d30) - base['simdata']['base30'])))

mvp_units = [u for u in base['units'] if u['parent'] == 'MVP Health Care, Inc.' and u['st'] == 'NY']
check('Dec 8, 2026 MVP + Independent Health (H3362) affiliation preserved', any(id_ == 'H3362' for u in mvp_units for id_, *_ in u['ids']))

check('site.js national totals synced with diamond.js', site['meta']['national']['today'] == round(base['simdata']['base27']) and site['meta']['national']['p30'] == round(base['simdata']['base30']) and site['meta']['national']['mean'] == round(diam['sim']['nat']['mean']))

b_units = [u for u in base['units'] if u.get('borderlineMtm')]
check('Borderline nn==6 MTM units flagged (expect 2)', len(b_units) == 2, str([(u['parent'], u['st']) for u in b_units]))

print('\nSummary:', passed, 'passed,', failed, 'failed')
sys.exit(1 if failed else 0)

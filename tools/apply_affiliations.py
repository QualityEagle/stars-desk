#!/usr/bin/env python3
"""Apply completed parent-organization affiliations to data/site.js.

CMS's 2026 files list some organizations separately even after a completed affiliation.
This step maps the affiliated organization's CMS parent string to the acquiring
organization's CMS parent string, keeping each contract's CMS contract ID, contract
name, and legal entity name unchanged (so searching the old name still finds them).

Run before tools/build_diamond.py, which pools parent x state x cohort units from
data/site.js. Idempotent: running it again changes nothing.

Affiliations applied:
  Independent Health Association, Inc. -> MVP Health Care, Inc.
    MVP Health Care completed its affiliation with Independent Health on December 8, 2026:
    https://www.mvphealthcare.com/news-center/mvp-health-care-completes-affiliation-with-independent-health
"""
import json, os, collections

SITE = os.path.join(os.path.dirname(__file__), '..', 'data', 'site.js')
AFFIL = {'Independent Health Association, Inc.': 'MVP Health Care, Inc.'}

raw = open(SITE).read()
S = json.loads(raw.split('=', 1)[1].rstrip().rstrip(';'))

changed = 0
for c in S['contracts'] + S.get('excluded', []):
    p = (c.get('parent') or '').strip()
    if p in AFFIL:
        c['cmsParent'] = c.get('cmsParent') or c['parent']
        c['parent'] = AFFIL[p]
        changed += 1

# Merge parent x state units
groups = collections.OrderedDict()
for u in S['units']:
    p = u['parent'].strip()
    p = AFFIL.get(p, p)
    groups.setdefault((p, u['st']), []).append(u)

def wavg(us, k, dec=2):
    tot = sum(u['mem'] for u in us)
    if not tot or any(u.get(k) is None for u in us):
        vals = [(u[k], u['mem']) for u in us if u.get(k) is not None]
        t = sum(m for _, m in vals)
        return round(sum(v * m for v, m in vals) / t + 1e-12, dec) if t else None
    return round(sum(u[k] * u['mem'] for u in us) / tot + 1e-12, dec)

merged = []
nmerged = 0
for (p, st), us in groups.items():
    if len(us) == 1:
        u = dict(us[0]); u['parent'] = p; merged.append(u); continue
    nmerged += 1
    base = dict(us[0])
    base['parent'] = p
    base['mem'] = sum(u['mem'] for u in us)
    base['ids'] = sorted({i for u in us for i in u['ids']})
    for k in ('d27', 'd30', 'm4', 'm45', 'm4b'):
        if k in base: base[k] = sum(u.get(k) or 0 for u in us)
    for k, dec in (('s27', 2), ('s30', 2), ('q27', 2), ('q30', 2), ('r27', 1), ('r30', 1)):
        if k in base: base[k] = wavg(us, k, dec)
    base['elig'] = 1 if any(u.get('elig') for u in us) and base['mem'] >= 500 else 0
    base.pop('sim', None)
    merged.append(base)
for i, u in enumerate(merged):
    u['i'] = i
S['units'] = merged

for st, s in S['states'].items():
    s['parents'] = len({u['parent'].strip() for u in merged if u['st'] == st})

if 'parents' in S and isinstance(S['parents'], dict):
    for old, new in AFFIL.items():
        if old in S['parents']:
            a = S['parents'].pop(old)
            b = S['parents'].get(new)
            S['parents'][new] = [((x or 0) + (y or 0)) if (x is not None or y is not None) else None for x, y in zip(a, b)] if b else a

open(SITE, 'w').write('window.SITE=' + json.dumps(S, separators=(',', ':'), ensure_ascii=False) + ';\n')
print('contracts remapped', changed, 'units merged', nmerged, 'units', len(merged))

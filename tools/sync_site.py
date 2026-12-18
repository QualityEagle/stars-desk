#!/usr/bin/env python3
"""Sync S.meta.national and S.states[st] in data/site.js from CAI-updated contracts, data/rates.js, and data/diamond.js.

Ensures Atlas, Directory, Proposed Star Ratings, and Diamond Ratings tabs all display identical,
county-capped CY2027 Ratebook benchmark bonus totals and post-CAI 2030 Star Ratings shares.
"""
import json, os, collections

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(HERE, '..', 'data', 'site.js')
DIAMOND = os.path.join(HERE, '..', 'data', 'diamond.js')
RATES = os.path.join(HERE, '..', 'data', 'rates.js')

raw_s = open(SITE, encoding='utf-8').read()
prefix = raw_s[:raw_s.index('{')]
suffix = raw_s[raw_s.rindex('}') + 1:]
S = json.loads(raw_s[raw_s.index('{'):raw_s.rindex('}') + 1])
DM = json.loads(open(DIAMOND, encoding='utf-8').read().split('=', 1)[1].rstrip().rstrip(';'))
RT = json.loads(open(RATES, encoding='utf-8').read().split('=', 1)[1].rstrip().rstrip(';'))

# Aggregate state-level mem, d27, d30, parents from DM.units + DM.rest (100% reconciled!)
st_mem = collections.Counter()
st_d27 = collections.Counter()
st_d30 = collections.Counter()
st_parents = collections.defaultdict(set)

for u in DM['units']:
    st = u['st']
    st_mem[st] += u['mem']
    st_d27[st] += u['d27']
    st_d30[st] += u['d30']
    st_parents[st].add(u['parent'].strip())

for k, r in DM['rest'].items():
    par, st = k.rsplit('|', 1)
    st_mem[st] += r['mem']
    st_d27[st] += r['d27']
    st_d30[st] += r['d30']
    st_parents[st].add(par.strip())

# State-level 4+ and 4.5+ shares from rated local + PFFS contracts (with post-CAI y30!)
st_rmem = collections.Counter()
st_m4 = collections.Counter()
st_m45 = collections.Counter()
st_m4b = collections.Counter()
st_m45b = collections.Counter()

for c in S['contracts']:
    if c.get('scope') not in ('local', 'pffs'):
        continue
    ov27 = c.get('ov27')
    r30 = ((c.get('fit') or {}).get('y30') or {}).get('rating')
    for st, n in (c.get('st') or {}).items():
        if n <= 0:
            continue
        st_rmem[st] += n
        if ov27 is not None and ov27 >= 4.0:
            st_m4[st] += n
        if ov27 is not None and ov27 >= 4.5:
            st_m45[st] += n
        if r30 is not None and r30 >= 4.0:
            st_m4b[st] += n
        if r30 is not None and r30 >= 4.5:
            st_m45b[st] += n

sim_states = DM['sim']['states']
for st, info in S['states'].items():
    info['mem'] = st_mem.get(st, 0)
    info['parents'] = len(st_parents.get(st, set()))
    info['d27'] = st_d27.get(st, 0)
    info['d30'] = st_d30.get(st, 0)
    rm = st_rmem.get(st, 0)
    info['m4'] = st_m4[st] / rm if rm else 0.0
    info['m45'] = st_m45[st] / rm if rm else 0.0
    info['m4b'] = st_m4b[st] / rm if rm else 0.0
    info['m45b'] = st_m45b[st] / rm if rm else 0.0
    if st in sim_states:
        s = sim_states[st]
        info['advDraws'] = s[0]
        info['adv'] = s[1]
        info['advP5'] = s[2]
        info['advP95'] = s[3]

nat = dict(DM['sim']['nat'])
nat['mem'] = sum(st_mem.values())
nat['today'] = DM['simdata']['base27']
nat['p30'] = DM['simdata']['base30']
S['meta']['national'] = nat
S['meta']['benchBasis'] = DM['simdata']['benchBasis']
S['meta']['combos'] = DM['sim']['combinations']

with open(SITE, 'w', encoding='utf-8') as fh:
    fh.write(prefix + json.dumps(S, separators=(',', ':')) + suffix)

print("Synced data/site.js from diamond.js & CAI-updated contracts:")
print(f"  National: mem={nat['mem']:,}, today=${nat['today']:,}, p30=${nat['p30']:,}, adv_mean=${nat['mean']:,} (p5=${nat['p5']:,}, p95=${nat['p95']:,})")
print(f"  CA: mem={S['states']['CA']['mem']:,}, d27=${S['states']['CA']['d27']:,}, d30=${S['states']['CA']['d30']:,}, m4b={S['states']['CA']['m4b']*100:.1f}%, adv=${S['states']['CA']['adv']:,}")
print(f"  NY: mem={S['states']['NY']['mem']:,}, d27=${S['states']['NY']['d27']:,}, d30=${S['states']['NY']['d30']:,}, m4b={S['states']['NY']['m4b']*100:.1f}%, adv=${S['states']['NY']['adv']:,}")

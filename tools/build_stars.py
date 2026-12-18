#!/usr/bin/env python3
"""Recalculate 2027, 2029, and proposed 2030 Star Ratings in data/site.js with CMS 2027 CAI.

Regulatory references (CMS-4214-P2, FR Doc. 2026-23960):
  42 CFR § 422.166(f)(1): Removes Reward Factor starting with 2030 Star Ratings.
  42 CFR § 422.166(f)(2): Retains Categorical Adjustment Index (CAI); added before hold-harmless.
  42 CFR § 422.166(g)(1)(i)-(ii): Improvement measure hold-harmless at >=4.0★ (2027/2029) and >=4.5★ (2030).
  CMS 2027 Star Ratings Technical Notes, Table 12 (Overall MA-PD CAI by FAC) and Table 15 (Part C Summary CAI).

Note on 2027/2029 Reward Factor:
  This script preserves each contract's existing Reward Factor (rf) on y27/y29 fits while applying
  published 2027 Overall CAI by FAC prior to hold-harmless and half-star rounding. For y30, rf = 0.
"""
import json, os

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(HERE, '..', 'data', 'site.js')

# CMS 2027 Star Ratings Technical Notes, Table 12 (Overall Rating, MA-PD)
CAI_OVERALL_MAPD = {
    '1': -0.069659,
    '2': -0.036054,
    '3': -0.010250,
    '4':  0.008676,
    '5':  0.042618,
    '6':  0.075637,
    '7':  0.108248,
}

# CMS 2027 Star Ratings Technical Notes, Table 15 (Part C Summary, MA-only)
CAI_PARTC_MAONLY = {
    '1': -0.057651,
    '2': -0.026685,
    '3': -0.005963,
    '4':  0.009542,
    '5':  0.042302,
    '6':  0.070808,
    '7':  0.111696,
}

IMP_CODES = {'C29', 'D04'}


def half_star(x):
    """CMS half-star rounding (round half up to nearest 0.5, bounded [1.0, 5.0])."""
    return min(5.0, max(1.0, int(x * 2 + 0.5) / 2.0))


def calc_fit(c, measures, w_field, rf, cai, hh_threshold, mtm_star=None):
    """Compute weighted mean, apply RF + CAI, evaluate hold-harmless, and round to half-star."""
    num_all = den_all = n_all = 0
    num_ni = den_ni = 0
    for m in measures:
        w = m.get(w_field)
        if not w:
            continue
        v = (c.get('m27') or {}).get(m['key'])
        if not v or v[1] is None:
            continue
        st = v[1]
        num_all += st * w
        den_all += w
        n_all += 1
        if m['code'] not in IMP_CODES:
            num_ni += st * w
            den_ni += w
    if mtm_star is not None:
        # Proposed MTM CMR Completion measure has weight 1 (non-improvement)
        num_all += mtm_star * 1
        den_all += 1
        n_all += 1
        num_ni += mtm_star * 1
        den_ni += 1
    if den_all == 0:
        return None
    mean_all = num_all / den_all
    mean_ni = (num_ni / den_ni) if den_ni > 0 else mean_all
    s_all = mean_all + rf + cai
    s_ni = mean_ni + rf + cai
    held = False
    if half_star(s_ni) >= hh_threshold and s_ni > s_all:
        s_final = s_ni
        held = True
    else:
        s_final = s_all
    return {
        'rating': half_star(s_final),
        'score': round(s_final, 4),
        'mean': round(mean_all, 4),
        'rf': round(rf, 4),
        'cai': round(cai, 6),
        'n': n_all,
        'held': held,
    }


def main():
    raw = open(SITE, encoding='utf-8').read()
    prefix = raw[:raw.index('{')]
    suffix = raw[raw.rindex('}') + 1:]
    S = json.loads(raw[raw.index('{'):raw.rindex('}') + 1])
    measures = S['measures']

    flips_30_half = 0
    flips_30_qbp = 0
    flips_30_mem = 0
    flips_30_qbp_mem = 0
    y27_mm_before = 0
    y27_mm_after = 0

    ria_total = 0
    ria_drop = 0
    ria_lose_qbp = 0
    ria_qbp27 = 0

    for c in S['contracts']:
        fit = c.get('fit')
        if not fit:
            continue
        is_mapd = c.get('partD') is not None
        fac = str(c.get('fac') or '').strip()
        cai = (CAI_OVERALL_MAPD if is_mapd else CAI_PARTC_MAONLY).get(fac, 0.0)

        # Update y27
        if 'y27' in fit and fit['y27']:
            if fit['y27']['rating'] != c['ov27']:
                y27_mm_before += 1
            rf27 = float(fit['y27'].get('rf') or 0.0)
            fit['y27'] = calc_fit(c, measures, 'w27', rf27, cai, 4.0)
            if fit['y27']['rating'] != c['ov27']:
                y27_mm_after += 1

        # Update y29 and its sensitivity variants
        for k29 in ('y29', 'y29industry1', 'y29industry5', 'y29hold1', 'y29hold5'):
            if k29 in fit and fit[k29]:
                old = fit[k29]
                if k29 == 'y29':
                    rf29 = float(old.get('rf') or 0.0)
                    fit[k29] = calc_fit(c, measures, 'w29', rf29, cai, 4.0)
                else:
                    # Preserve scenario-adjusted mean/rf delta, add CAI consistently
                    if 'cai' not in old:
                        s_new = old['score'] + cai
                        old['score'] = round(s_new, 4)
                        old['cai'] = round(cai, 6)
                        old['rating'] = half_star(s_new)

        # Update y30 (RF = 0, CAI applied before 4.5★ hold-harmless)
        if 'y30' in fit and fit['y30']:
            old30 = fit['y30']
            new30 = calc_fit(c, measures, 'w30', 0.0, cai, 4.5)
            if new30['rating'] != old30['rating']:
                flips_30_half += 1
                flips_30_mem += c.get('mem', 0)
            if (new30['rating'] >= 4.0) != (old30['rating'] >= 4.0):
                flips_30_qbp += 1
                flips_30_qbp_mem += c.get('mem', 0)
            fit['y30'] = new30

            ria_total += 1
            if new30['rating'] < c['ov27']:
                ria_drop += 1
            if c['ov27'] >= 4.0:
                ria_qbp27 += 1
                if new30['rating'] < 4.0:
                    ria_lose_qbp += 1

    S.setdefault('meta', {})['caiTable12'] = CAI_OVERALL_MAPD
    S['meta']['caiTable15'] = CAI_PARTC_MAONLY
    S['meta']['riaCheck'] = {
        'ratedContracts': ria_total,
        'dropCount': ria_drop,
        'dropPct': round(ria_drop / ria_total * 100, 1) if ria_total else 0,
        'loseQbpCount': ria_lose_qbp,
        'loseQbpPctOfAll': round(ria_lose_qbp / ria_total * 100, 1) if ria_total else 0,
        'loseQbpPctOf4Plus': round(ria_lose_qbp / ria_qbp27 * 100, 1) if ria_qbp27 else 0,
    }

    with open(SITE, 'w', encoding='utf-8') as fh:
        fh.write(prefix + json.dumps(S, separators=(',', ':')) + suffix)

    print(f"Updated {SITE}")
    print(f"  y27 mismatches vs official ov27: {y27_mm_before} -> {y27_mm_after}")
    print(f"  y30 half-star flips: {flips_30_half} contracts ({flips_30_mem:,} members)")
    print(f"  y30 4.0★ QBP cliff flips: {flips_30_qbp} contracts ({flips_30_qbp_mem:,} members)")
    print(f"  CMS RIA sanity check ({ria_total} rated): {ria_drop} drop ({ria_drop/ria_total*100:.1f}% vs CMS ~58%), "
          f"{ria_lose_qbp} lose QBP ({ria_lose_qbp/ria_total*100:.1f}% of all vs CMS ~20%)")


if __name__ == '__main__':
    main()

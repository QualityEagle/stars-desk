# Stars Desk

An explorer for Medicare Advantage Star Ratings, built entirely from public CMS data (Star Ratings data tables, technical notes, enrollment, CPSC plan-level enrollment, the SNP Comprehensive Report, and the CY2027 MA Landscape). See the About page in the site for sources and methodology.

Tabs: Atlas, Directory (tick up to six contracts and choose "Compare selected"), Contract, Proposed Star Ratings (CMS-4214-P2 projection), Diamond Ratings (ADVaNCE MA simulation with eligibility, cohorts, and Medicaid D-SNP opt-out toggles), and About.

## Rebuilding the Diamond data

```
DATA=/path/to/cms python3 tools/build_diamond.py   # writes data/diamond_base.json (not committed)
node tools/run_published.js                         # writes data/diamond.js (10,000 draws, seed 2026)
```

`DATA` must hold the unzipped CMS files: Monthly Enrollment by CPSC (December 2026), SNP Comprehensive Report (December 2026), and the CY2027 MA Landscape (December 2026 release).

All projections are illustrative and based on a proposed rule. No employer or member data is used.

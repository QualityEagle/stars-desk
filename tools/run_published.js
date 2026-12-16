// Runs the published ADVaNCE MA draw (10,000 draws, seed 2026, no D-SNP opt-outs)
// on data/diamond_base.json and writes data/diamond.js for the site.
const fs = require('fs'), path = require('path');
const SIMULATE = require('../assets/sim.js');
const base = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/diamond_base.json'), 'utf8'));
const t = Date.now();
const res = SIMULATE(base.simdata, 10000, 2026);
base.sim = res;
base.meta = {
  built: new Date().toISOString().slice(0, 10), draws: 10000, seed: 2026,
  sources: [
    { title: 'Monthly Enrollment by Contract/Plan/State/County (CPSC)', date: 'Report period 2026-12', files: ['CPSC_Contract_Info_2026_12.csv', 'CPSC_Enrollment_Info_2026_12.csv'], url: 'https://www.cms.gov/data-research/statistics-trends-and-reports/medicare-advantagepart-d-contract-and-enrollment-data/monthly-enrollment-contract/plan/state/county/monthly-enrollment-cpsc-2026-12' },
    { title: 'Special Needs Plan (SNP) Comprehensive Report', date: 'Data as of December 2026', files: ['SNP_2026_12.xlsx'], url: 'https://www.cms.gov/data-research/statistics-trends-and-reports/medicare-advantagepart-d-contract-and-enrollment-data/special-needs-plan-snp-data/snp-comprehensive-report-2026-12' },
    { title: 'CY2027 MA and Part D Landscape', date: 'Data refresh 2026-12-14', files: ['CY2027_Landscape_202612.csv'], url: 'https://www.cms.gov/medicare/coverage/prescription-drug-coverage' },
    { title: 'CY2027 Medicare Advantage Rate Book (county rates)', date: 'Published 2026-04-06 with the CY2027 Rate Announcement', files: ['CountyRate2027.csv'], url: 'https://www.cms.gov/medicare/payment/medicare-advantage-rates-statistics/ratebooks-supporting-data/2027' }
  ]
};
fs.writeFileSync(path.join(__dirname, '../data/diamond.js'), 'window.DIAMOND=' + JSON.stringify(base) + ';');
console.log('ms', Date.now() - t, 'nat', JSON.stringify(res.nat).slice(0, 200));
console.log('NY', JSON.stringify(res.states.NY), 'CA', JSON.stringify(res.states.CA));

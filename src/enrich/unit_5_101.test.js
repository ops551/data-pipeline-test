'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { filterCandidates } = require('./filter');
const { parseCSV } = require('./csvParser');
const { isDisqualifiedLuxuryWebsite, buildLuxuryQualificationPrompt } = require('./aiClassifier');
const { searchCompany } = require('./search');

test('Unit 5.101: filterCandidates respects MIN_DAYS_OLD=75 to skip brand-new shells while ranking <=540d established companies first', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-5-101-'));
  const companiesPath = path.join(tmpDir, 'companies.csv');
  const enrichedPath = path.join(tmpDir, 'enriched.csv');
  const candidatesPath = path.join(tmpDir, 'candidates.csv');

  const daysAgo = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);

  const csvRows = [
    'company_number,company_name,date_of_creation,company_status,company_type,sic_codes,registered_office_address',
    `2001,Brand New 32d Watches Ltd,${daysAgo(32)},active,ltd,47770,"1 New St"`,
    `2002,Established 110d Apparel Ltd,${daysAgo(110)},active,ltd,47710,"2 High St"`,
    `2003,Established 90d Motors Ltd,${daysAgo(90)},active,ltd,45112,"3 Auto Rd"`,
    `2004,Old 650d Motors Ltd,${daysAgo(650)},active,ltd,45112,"4 Old Rd"`
  ].join('\n');

  fs.writeFileSync(companiesPath, csvRows, 'utf8');
  fs.writeFileSync(enrichedPath, 'company_number\n', 'utf8');

  const prevMin = process.env.MIN_DAYS_OLD;
  process.env.MIN_DAYS_OLD = '75';
  try {
    const count = filterCandidates(companiesPath, enrichedPath, candidatesPath, {
      maxDaysOld: 1460
    });
    assert.equal(count, 3);

    const rows = parseCSV(candidatesPath);
    assert.deepEqual(
      rows.map(r => r.company_number),
      ['2003', '2002', '2004'],
      'MIN_DAYS_OLD=75 excludes 32d shells and sorts established <=540d Rank 2 > Rank 1 ahead of >540d'
    );
  } finally {
    if (prevMin === undefined) delete process.env.MIN_DAYS_OLD;
    else process.env.MIN_DAYS_OLD = prevMin;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Unit 5.101: rejects Brazilian Portuguese / non-UK foreign storefront copy and requires UK/GBP in prompt', () => {
  assert.equal(
    isDisqualifiedLuxuryWebsite('Cavalletta C3 pro Scooter Elétrica Não Exige CNH Bicicleta Elétrica'),
    true
  );
  const prompt = buildLuxuryQualificationPrompt({ company_name: 'CAVALLETTA LTD' }, 'Moto Elétrica');
  assert.match(prompt, /Non-UK \/ foreign-language or non-GBP websites/i);
});

test('Unit 5.101: searchCompany prefers English root over /de/ foreign subpath', async () => {
  const mockScraper = {
    search: async () => ({
      html: '<html><body>Results</body></html>',
      links: [
        'https://fashionras.com/de/information/delivery',
        'https://fashionras.com/'
      ]
    })
  };

  const res = await searchCompany(mockScraper, {
    company_name: 'FASHIONRAS LTD',
    registered_office_address: 'London, SW1A 1AA, United Kingdom'
  });

  assert.equal(res.has_website, true);
  assert.equal(res.websiteUrl, 'https://fashionras.com/');
});

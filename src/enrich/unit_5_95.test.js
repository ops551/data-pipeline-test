'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { filterCandidates } = require('./filter');
const { parseCSV } = require('./csvParser');
const { isDirectory, isLikelyCompanyWebsite, searchCompany } = require('./search');

test('Unit 5.95: filterCandidates excludes dissolved and insolvent companies while ranking <=540d active ahead of stale leftovers', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-5-95-'));
  const companiesPath = path.join(tmpDir, 'companies.csv');
  const enrichedPath = path.join(tmpDir, 'enriched.csv');
  const candidatesPath = path.join(tmpDir, 'candidates.csv');

  const daysAgo = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);

  const csvRows = [
    'company_number,company_name,date_of_creation,company_status,company_type,sic_codes,registered_office_address',
    `1001,Dead Motors Ltd,${daysAgo(120)},dissolved,ltd,45112,"1 High St"`,
    `1002,Liquidated Watches Ltd,${daysAgo(120)},liquidation,ltd,47770,"2 High St"`,
    `1003,Stale Active Cars Ltd,${daysAgo(650)},active,ltd,45112,"3 High St"`,
    `1004,Fresh Active Apparel Ltd,${daysAgo(90)},active,ltd,47710,"4 High St"`,
    `1005,Fresh Active Luxury Watches Ltd,${daysAgo(90)},active,ltd,47770,"5 High St"`
  ].join('\n');

  fs.writeFileSync(companiesPath, csvRows, 'utf8');
  fs.writeFileSync(enrichedPath, 'company_number\n', 'utf8');

  try {
    const count = filterCandidates(companiesPath, enrichedPath, candidatesPath, {
      minDaysOld: 30,
      maxDaysOld: 1460
    });
    assert.equal(count, 3, 'Must drop dissolved and liquidation rows');

    const rows = parseCSV(candidatesPath);
    assert.deepEqual(
      rows.map(r => r.company_number),
      ['1005', '1004', '1003'],
      'Fresh <=540d active Rank 2 > Rank 1 must precede >540d stale Rank 2 leftovers'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Unit 5.95: isLikelyCompanyWebsite handles jewellers/jewellery variants and blocks pappers/northdata directories', () => {
  assert.equal(isDirectory('www.pappers.co.uk'.replace(/^www\./, '')), true);
  assert.equal(isDirectory('northdata.de'), true);
  assert.equal(isDirectory('companieshousedata.co.uk'), true);

  assert.equal(isLikelyCompanyWebsite('freyajewellery.co.uk', 'FREYA JEWELLERS LTD'), true);
  assert.equal(isLikelyCompanyWebsite('freyajewels.co.uk', 'FREYA JEWELLERS LTD'), true);
  assert.equal(isLikelyCompanyWebsite('pappers.co.uk', 'ROCHE JEWELS LIMITED'), false);
});

test('Unit 5.95: searchCompany falls back to clean trading name UK when postcode query returns only directories', async () => {
  const queries = [];
  const mockScraper = {
    search: async (q) => {
      queries.push(q);
      if (queries.length === 1) {
        return {
          html: '<html><body>Yahoo Search</body></html>',
          links: ['https://www.pappers.co.uk/company/ieiltd']
        };
      }
      return {
        html: '<html><body>Fallback Search</body></html>',
        links: ['https://ieiltd.co.uk/', 'https://ieiltd.co.uk/contact/']
      };
    }
  };

  const res = await searchCompany(mockScraper, {
    company_name: 'IEI LTD',
    registered_office_address: 'C/O Accountant, BT36 6HL, United Kingdom'
  });

  assert.equal(queries.length, 2);
  assert.equal(queries[0], 'IEI LTD BT36 6HL');
  assert.equal(queries[1], 'IEI UK');
  assert.equal(res.has_website, true);
  assert.equal(res.websiteUrl, 'https://ieiltd.co.uk/');
});

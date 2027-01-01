'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');

const { filterCandidates } = require('./filter');
const { parseCSV } = require('./csvParser');
const { createScraper, isSearchResponseBlocked } = require('./scraper');
const { searchCompany } = require('./search');
const { runEnrichment } = require('./index');

test('Unit 5.105: filterCandidates prioritizes Tier 1 ahead of fresh Tier 2 and real Tier 2 ahead of catch-all 96090', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-5-105-filter-'));
  const companiesPath = path.join(tmpDir, 'companies.csv');
  const enrichedPath = path.join(tmpDir, 'enriched.csv');
  const candidatesPath = path.join(tmpDir, 'candidates.csv');

  const daysAgo = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);

  const csvRows = [
    'company_number,company_name,date_of_creation,company_status,company_type,sic_codes,registered_office_address',
    `3001,Fresh Catchall Service Ltd,${daysAgo(90)},active,ltd,96090,"1 High St"`,
    `3002,Fresh Estate Agency Ltd,${daysAgo(90)},active,ltd,68310,"2 High St"`,
    `3003,Fresh Pilates Studio Ltd,${daysAgo(90)},active,ltd,93130,"3 High St"`,
    `3004,Established Motors Ltd,${daysAgo(650)},active,ltd,45112,"4 Auto Rd"`,
    `3005,Established Fashion Ltd,${daysAgo(650)},active,ltd,47710,"5 Style Rd"`,
    `3006,Fresh Luxury Watches Ltd,${daysAgo(120)},active,ltd,47770,"6 Watch Rd"`,
    `3007,Mixed Catchall And Fitness Ltd,${daysAgo(90)},active,ltd,93130;96090,"7 Gym Rd"`
  ].join('\n');

  fs.writeFileSync(companiesPath, csvRows, 'utf8');
  fs.writeFileSync(enrichedPath, 'company_number\n', 'utf8');

  try {
    const count = filterCandidates(companiesPath, enrichedPath, candidatesPath, {
      minDaysOld: 75,
      maxDaysOld: 1460
    });
    assert.equal(count, 7);

    const rows = parseCSV(candidatesPath);
    const ids = rows.map(r => r.company_number);
    assert.equal(ids[0], '3006', 'Fresh Tier 1 Rank 2 must come first');
    assert.equal(ids[1], '3004', 'Established older Tier 1 Rank 2 must beat all Tier 2');
    assert.equal(ids[2], '3005', 'Established older Tier 1 Rank 1 must beat all Tier 2');
    assert.equal(ids[ids.length - 1], '3001', 'Catch-all 96090-only must sort after real Tier 2 SICs');
    assert.ok(ids.slice(3, 6).includes('3002') && ids.slice(3, 6).includes('3003') && ids.slice(3, 6).includes('3007'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Unit 5.105: isSearchResponseBlocked detects HTTP blocks, empty pages, and allows valid SERPs', () => {
  assert.equal(isSearchResponseBlocked(null), true);
  assert.equal(isSearchResponseBlocked({ statusCode: 429, html: '<html>' + 'x'.repeat(500) + '</html>' }), true);
  assert.equal(isSearchResponseBlocked({ statusCode: 503, html: '<html>' + 'x'.repeat(500) + '</html>' }), true);
  assert.equal(isSearchResponseBlocked({ statusCode: 403, html: '<html>' + 'x'.repeat(500) + '</html>' }), true);
  assert.equal(isSearchResponseBlocked({ statusCode: 0, html: '<html>' + 'x'.repeat(500) + '</html>' }), true);
  assert.equal(isSearchResponseBlocked({ statusCode: 200, html: '<html><body>short</body></html>' }), true);
  assert.equal(
    isSearchResponseBlocked({
      statusCode: 200,
      html: '<html><body>' + 'No results here. '.repeat(40) + '</body></html>'
    }),
    true
  );

  // Valid external links
  assert.equal(
    isSearchResponseBlocked({
      statusCode: 200,
      html: '<html><body>' + ' '.repeat(350) + '<a href="https://examplemotors.co.uk/">Example</a></body></html>'
    }),
    false
  );

  // Valid directory-only SERP (all links filtered out by extractLinksFromHtml, but SERP markers present)
  assert.equal(
    isSearchResponseBlocked({
      statusCode: 200,
      html: '<html><body>' + ' '.repeat(350) + '<div class="comp-title">companieshouse.gov.uk</div></body></html>'
    }),
    false
  );
});

test('Unit 5.105: createScraper falls back to secondary engine on 429 and returns blocked:true when all engines block', async () => {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    if (req.url.startsWith('/primary')) {
      res.writeHead(429, { 'Content-Type': 'text/html' });
      res.end('<html><body>Too Many Requests' + ' '.repeat(400) + '</body></html>');
      return;
    }
    if (req.url.startsWith('/secondary-ok')) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(
        '<html><body>' +
        ' '.repeat(350) +
        '<a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fapexmotors.co.uk%2F&rut=1">Apex Motors</a>' +
        '</body></html>'
      );
      return;
    }
    res.writeHead(503, { 'Content-Type': 'text/html' });
    res.end('<html><body>Service Unavailable' + ' '.repeat(400) + '</body></html>');
  });

  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;

  const fallbackScraper = await createScraper({
    searchDelayMs: 0,
    searchEngines: [
      { name: 'primary', buildUrl: (q) => `http://127.0.0.1:${port}/primary?q=${encodeURIComponent(q)}` },
      { name: 'secondary', buildUrl: (q) => `http://127.0.0.1:${port}/secondary-ok?q=${encodeURIComponent(q)}` }
    ]
  });

  const allBlockedScraper = await createScraper({
    searchDelayMs: 0,
    searchEngines: [
      { name: 'primary', buildUrl: (q) => `http://127.0.0.1:${port}/primary?q=${encodeURIComponent(q)}` },
      { name: 'secondary', buildUrl: (q) => `http://127.0.0.1:${port}/secondary-blocked?q=${encodeURIComponent(q)}` }
    ]
  });

  try {
    const okRes = await fallbackScraper.search('Apex Motors Ltd');
    assert.equal(okRes.blocked, false);
    assert.equal(okRes.engine, 'secondary');
    assert.deepEqual(okRes.links, ['https://apexmotors.co.uk/']);

    const blockedRes = await allBlockedScraper.search('Apex Motors Ltd');
    assert.equal(blockedRes.blocked, true);
    assert.equal(blockedRes.engine, 'none');
    assert.deepEqual(blockedRes.links, []);

    // Verify searchCompany skips fallback query when search is blocked
    let calls = 0;
    const fakeBlockedScraper = {
      search: async () => {
        calls++;
        return { html: '', links: [], statusCode: 429, blocked: true };
      }
    };
    const scRes = await searchCompany(fakeBlockedScraper, {
      company_name: 'Apex Motors Ltd',
      registered_office_address: '10 High St, SW1A 1AA, United Kingdom'
    });
    assert.equal(calls, 1, 'searchCompany must not issue fallback query when primary returned blocked:true');
    assert.equal(scRes.searchBlocked, true);
    assert.equal(scRes.rawLinkCount, 0);
  } finally {
    await fallbackScraper.close();
    await allBlockedScraper.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Unit 5.105: runEnrichment calls AI qualifier once, skips leadership search without online presence, and trips circuit breaker without burning enriched.csv', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-5-105-enrich-'));
  const companiesPath = path.join(tmpDir, 'companies.csv');
  const enrichedPath = path.join(tmpDir, 'enriched.csv');
  const candidatesPath = path.join(tmpDir, 'candidates.csv');
  const leadsPath = path.join(tmpDir, 'leads.csv');
  const sentLeadsPath = path.join(tmpDir, 'sent_leads.csv');

  const d = new Date(Date.now() - 100 * 86400000).toISOString().slice(0, 10);
  fs.writeFileSync(companiesPath, [
    'company_number,company_name,date_of_creation,company_status,company_type,sic_codes,registered_office_address',
    `4001,Alpha Luxury Motors Ltd,${d},active,ltd,45112,"1 High St, SW1A 1AA"`,
    `4002,Ghost Motors Ltd,${d},active,ltd,45112,"2 High St, SW1A 1AA"`,
    `4003,Blocked One Ltd,${d},active,ltd,45112,"3 High St, SW1A 1AA"`,
    `4004,Blocked Two Ltd,${d},active,ltd,45112,"4 High St, SW1A 1AA"`,
    `4005,Blocked Three Ltd,${d},active,ltd,45112,"5 High St, SW1A 1AA"`
  ].join('\n'), 'utf8');
  fs.writeFileSync(enrichedPath, 'company_number\n', 'utf8');
  fs.writeFileSync(leadsPath, '', 'utf8');
  fs.writeFileSync(sentLeadsPath, '', 'utf8');

  let aiCalls = 0;
  let leadershipSearchCalls = 0;
  let processedCompanies = 0;

  const mockScraper = {
    search: async (query) => {
      if (/founder OR director/i.test(query)) {
        leadershipSearchCalls++;
        return { html: '', links: [], statusCode: 200, blocked: false };
      }
      if (/Alpha Luxury Motors/i.test(query)) {
        return {
          html: '<html><body>Alpha Luxury Motors</body></html>',
          links: ['https://alphaluxurymotors.co.uk/'],
          statusCode: 200,
          blocked: false
        };
      }
      if (/Ghost Motors/i.test(query)) {
        return {
          html: '<html><body>' + ' '.repeat(350) + '<div class="comp-title">companieshouse.gov.uk</div></body></html>',
          links: [],
          statusCode: 200,
          blocked: false
        };
      }
      processedCompanies++;
      return { html: '', links: [], statusCode: 429, blocked: true };
    },
    fetchHtml: async () => ({
      statusCode: 200,
      finalUrl: 'https://alphaluxurymotors.co.uk/',
      html: '<html><head><title>Alpha Luxury Motors</title></head><body><h1>Sports Cars & Supercars in London</h1><p>Email: sales@alphaluxurymotors.co.uk</p></body></html>'
    }),
    close: async () => {}
  };

  try {
    await runEnrichment({
      baseDir: tmpDir,
      companiesFile: companiesPath,
      enrichedFile: enrichedPath,
      candidatesFile: candidatesPath,
      leadsFile: leadsPath,
      sentLeadsFile: sentLeadsPath,
      scraper: mockScraper,
      batchSize: 10,
      maxConsecutiveSearchBlocked: 2,
      getOfficersFn: async () => ({ items: [] }),
      checkCatchAllFn: async () => ({ isCatchAll: false, unknown: false }),
      hasValidMxFn: async () => false,
      verifyEmailFn: async () => ({ status: 'unverified', reason: 'mock' }),
      classifyLuxuryWebsiteWithAi: async () => {
        aiCalls++;
        return { qualified: true, category: 'Luxury Cars', reason: 'Active showroom' };
      }
    });

    assert.equal(aiCalls, 1, 'classifyLuxuryWebsiteWithAi must be called strictly ONCE per homepage');
    assert.equal(leadershipSearchCalls, 1, 'searchCompanyLeadership must run only for Alpha (has website), NOT Ghost');
    assert.equal(processedCompanies, 2, 'Circuit breaker must halt after 2 consecutive blocked companies (skipping 4005)');

    const enrichedIds = parseCSV(enrichedPath).map(r => r.company_number);
    assert.ok(enrichedIds.includes('4001'), 'Normal company 4001 must be recorded enriched');
    assert.ok(enrichedIds.includes('4002'), 'Unblocked no-website company 4002 must be recorded enriched');
    assert.ok(!enrichedIds.includes('4003'), 'Search-blocked 4003 must NOT be burned into enriched.csv');
    assert.ok(!enrichedIds.includes('4004'), 'Search-blocked 4004 must NOT be burned into enriched.csv');
    assert.ok(!enrichedIds.includes('4005'), 'Unreached 4005 must NOT be burned into enriched.csv');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Unit 5.105: enrich.yml speeds up collect step and raises minimum enrich batch size to 180 while preserving job env invariants', () => {
  const workflowPath = path.resolve(__dirname, '../../.github/workflows/enrich.yml');
  const parsed = yaml.load(fs.readFileSync(workflowPath, 'utf8'));

  const jobEnv = parsed.jobs.enrich.env;
  assert.equal(jobEnv.COLLECT_MAX_DAYS_BACK, '1460');
  assert.equal(jobEnv.MAX_DAYS_OLD, '1460');
  assert.equal(jobEnv.ENRICH_BATCH_SIZE, "${{ inputs.batch_size || '120' }}");

  const steps = parsed.jobs.enrich.steps;
  const collectStep = steps.find(s => s.name === 'Collect recent companies');
  assert.ok(collectStep);
  assert.equal(collectStep.env.COLLECT_MAX_DAYS_BACK, '90');

  const floorStep = steps.find(s => s.name === 'Enforce minimum enrich batch size');
  assert.ok(floorStep);
  assert.match(floorStep.run, /-lt 180/);
  assert.match(floorStep.run, /ENRICH_BATCH_SIZE=180/);

  const enrichStep = steps.find(s => s.name === 'Enrich companies');
  assert.ok(enrichStep);
  assert.equal(enrichStep.env.MIN_DAYS_OLD, '75');
});

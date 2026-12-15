'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { buildLuxuryQualificationPrompt, classifyLuxuryWebsiteWithAi } = require('./aiClassifier');
const { runEnrichment } = require('./index');
const { parseCSV } = require('./csvParser');

test('Unit 5.96: Option A qualification prompt expands to commercial vans, fashion/sports retail, estates, hotels & fitness', () => {
  const prompt = buildLuxuryQualificationPrompt(
    { company_name: 'VANZILLA LTD', sic_codes: '45190' },
    'Used commercial vans and light commercial vehicle sales across the UK.'
  );
  assert.match(prompt, /Commercial Vans/i);
  assert.match(prompt, /Estate Agencies/i);
  assert.match(prompt, /Fitness\/Pilates Studios/i);
  assert.match(prompt, /Sports\/Golf Retail/i);
});

test('Unit 5.96: classifyLuxuryWebsiteWithAi fails open for active substantive sites when Gemini errors transiently', async () => {
  const failingModel = {
    generateContent: async () => {
      throw new Error('429 Too Many Requests');
    }
  };

  const res = await classifyLuxuryWebsiteWithAi(
    { company_name: 'VANZILLA LTD', sic_codes: '45190' },
    'Commercial van dealer in Manchester offering nationwide delivery and finance options on quality used vans.',
    { apiKey: 'fake_test_key', model: failingModel }
  );

  assert.equal(res.qualified, true);
  assert.equal(res.fallback, true);
});

test('Unit 5.96: runEnrichment rescues active sites with hidden form emails via MX + verified business inbox probe', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-5-96-'));
  const companiesFile = path.join(tmpDir, 'companies.csv');
  const enrichedFile = path.join(tmpDir, 'enriched.csv');
  const candidatesFile = path.join(tmpDir, 'candidates.csv');
  const leadsFile = path.join(tmpDir, 'leads.csv');
  const sentLeadsFile = path.join(tmpDir, 'sent_leads.csv');

  const past60 = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  fs.writeFileSync(
    companiesFile,
    'company_number,company_name,date_of_creation,company_status,company_type,sic_codes,registered_office_address\n' +
    `17581556,DLYSE LTD,${past60},active,ltd,47640,"10 High St, London, SW1A 1AA"\n`
  );
  fs.writeFileSync(enrichedFile, 'company_number\n');
  fs.writeFileSync(leadsFile, '');
  fs.writeFileSync(sentLeadsFile, '');

  const probedEmails = [];
  const mockScraper = {
    search: async () => ({
      html: '<html><body><a href="https://dlyse.co.uk/">Dlyse</a></body></html>',
      links: ['https://dlyse.co.uk/']
    }),
    fetchHtml: async () => ({
      html: '<html><head><title>Dlyse Sports</title></head><body><h1>Dlyse Sports Equipment</h1><form><input placeholder="Message"/></form></body></html>',
      finalUrl: 'https://dlyse.co.uk/',
      statusCode: 200
    }),
    close: async () => {}
  };

  try {
    await runEnrichment({
      baseDir: tmpDir,
      companiesFile,
      enrichedFile,
      candidatesFile,
      leadsFile,
      sentLeadsFile,
      minDaysOld: 30,
      maxDaysOld: 540,
      batchSize: 1,
      scraper: mockScraper,
      getOfficersFn: async () => ({ items: [] }),
      checkCatchAllFn: async () => ({ isCatchAll: false, unknown: false }),
      hasValidMxFn: async () => true,
      verifyEmailFn: async (email) => {
        probedEmails.push(email);
        if (email === 'hello@dlyse.co.uk') {
          return { status: 'valid_domain', reason: 'quickemailverification' };
        }
        return { status: 'invalid', reason: 'mailbox_not_found' };
      },
      classifyLuxuryWebsiteWithAi: async () => ({ qualified: true, category: 'Sports Retail', reason: 'Active sports gear brand' })
    });

    const saved = parseCSV(leadsFile);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].emails, 'hello@dlyse.co.uk');
    assert.equal(saved[0].verification_status, 'quickemailverification');
    assert.ok(probedEmails.includes('info@dlyse.co.uk'));
    assert.ok(probedEmails.includes('hello@dlyse.co.uk'));
    assert.equal(probedEmails.includes('sales@dlyse.co.uk'), false, 'Should stop probing immediately after verified hit');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Unit 5.96: enrich.yml SIC_CODES includes estate agents, hotels, and fitness alongside luxury retail', () => {
  const enrichYml = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/enrich.yml'), 'utf8');
  assert.match(enrichYml, /68310/);
  assert.match(enrichYml, /55100/);
  assert.match(enrichYml, /93130/);
});

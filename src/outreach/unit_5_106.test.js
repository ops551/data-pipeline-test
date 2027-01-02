'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  SECTOR_CONFIGS,
  DEFAULT_SIGNATURE,
  DEFAULT_SIGNATURE_TITLE,
  FORBIDDEN_SPAM_WORDS,
  formatCleanCompanyName,
  stripAiSlopPunctuation,
  getMockEmail,
  buildPrompt
} = require('./ai');
const { generateFollowUpEmail } = require('./followup');
const { ensureSignature, formatHtmlContent } = require('./email');
const { runEnrichment } = require('../enrich/index');
const { parseCSV } = require('../enrich/csvParser');

test('Unit 5.106: formatCleanCompanyName strips (Sales)/(Holdings) corporate tags while preserving (UK)', () => {
  assert.equal(formatCleanCompanyName('FRIENDS GREEN PORSCHE (SALES) LIMITED'), 'Friends Green Porsche');
  assert.equal(formatCleanCompanyName('APEX MOTOR GROUP (HOLDINGS) LTD'), 'Apex Motor Group');
  assert.equal(formatCleanCompanyName('THEO FAASSEN TRANSPORT (UK) LIMITED'), 'Theo Faassen Transport (UK)');
});

test('Unit 5.106: High-authority DevCenter outreach uses clean English punctuation, zero interrogation openers, proof-first no-call CTA, and agency signature', () => {
  assert.equal(DEFAULT_SIGNATURE_TITLE, 'Co-Founder, DevCenter | Software & AI Automation');
  assert.equal(DEFAULT_SIGNATURE.title, 'Co-Founder, DevCenter | Software & AI Automation');

  const productEmail = getMockEmail({
    company_name: 'FRIENDS GREEN PORSCHE (SALES) LIMITED',
    person_name: 'Tim',
    sic_codes: '45112',
    website_url: 'https://friendsgreenporsche.com'
  });

  const prodBeforeSig = productEmail.body.split('\n\nBest regards,')[0];
  assert.equal(productEmail.subject, 'Friends Green Porsche car videos');
  assert.ok(prodBeforeSig.startsWith('Hey Tim,\n\nLooking at Friends Green Porsche,'));
  assert.ok(prodBeforeSig.includes('At DevCenter, our engineering team builds'));
  assert.ok(prodBeforeSig.includes('Instagram, Facebook, and TikTok with zero staff time'));
  assert.ok(prodBeforeSig.includes('24/7 WhatsApp assistant'));
  assert.ok(prodBeforeSig.endsWith('no call needed?'));
  assert.equal(/\bWho\s+(?:handles|turns|answers|picks|catches|chases)\b/i.test(prodBeforeSig), false);
  assert.ok(productEmail.body.includes('Co-Founder, DevCenter | Software & AI Automation'));

  const serviceEmail = getMockEmail({
    company_name: 'WAVENEY AND BROADS LTD',
    person_name: 'George Berry',
    sic_codes: '68310',
    website_url: 'https://waveneyandbroads.co.uk'
  });

  const svcBeforeSig = serviceEmail.body.split('\n\nBest regards,')[0];
  assert.equal(serviceEmail.subject, 'Waveney And Broads viewing bookings');
  assert.ok(svcBeforeSig.startsWith('Hey George,\n\nLooking at Waveney And Broads,'));
  assert.ok(svcBeforeSig.includes('At DevCenter, our engineering team builds custom web booking systems'));
  assert.ok(svcBeforeSig.includes('working booking flow demo tailored to Waveney And Broads'));
  assert.ok(svcBeforeSig.endsWith('no call needed?'));
  assert.equal(/Instagram|TikTok/i.test(svcBeforeSig), false, 'Non-product estate agent should not get product social video pitch');

  // Ensure ensureSignature + formatHtmlContent never duplicate the upgraded agency signature
  const prev = process.env.PORTFOLIO_URL;
  process.env.PORTFOLIO_URL = 'https://nahidbuilds.cloud';
  try {
    const withCustomUrl = getMockEmail({
      company_name: 'WAVENEY AND BROADS LTD',
      person_name: 'George Berry',
      sic_codes: '68310'
    });
    const signed = ensureSignature(withCustomUrl.body);
    const html = formatHtmlContent(signed);
    assert.equal((signed.match(/Best regards,/g) || []).length, 1);
    assert.equal((signed.match(/Co-Founder, DevCenter/g) || []).length, 1);
    assert.equal((html.match(/Co-Founder, DevCenter/g) || []).length, 1);
  } finally {
    if (prev === undefined) delete process.env.PORTFOLIO_URL;
    else process.env.PORTFOLIO_URL = prev;
  }
});

test('Unit 5.106: All 18 sectors & prompts stay free of forbidden spam words and AI-slop symbols', () => {
  const SLOP = /[—–\-=_+!"“”`:;\\|~*•]/;
  for (const sector of Object.keys(SECTOR_CONFIGS)) {
    const mock = getMockEmail({ company_name: 'Sterling Heritage Ltd', person_name: 'Oliver' }, { sector });
    const bodyBeforeSig = mock.body.split('\n\nBest regards,')[0];
    assert.equal(SLOP.test(bodyBeforeSig), false, `Slop symbol in ${sector}:\n${bodyBeforeSig}`);
    assert.ok(bodyBeforeSig.includes('At DevCenter, our engineering team builds'), `Missing engineering authority in ${sector}`);
    assert.ok(bodyBeforeSig.endsWith('no call needed?'), `Missing no-call CTA in ${sector}`);

    const prompt = buildPrompt({ company_name: 'Sterling Heritage Ltd', person_name: 'Oliver' }, { sector });
    const promptWithoutForbiddenList = prompt.replace(/Forbidden words and phrases:[^\n]*/g, '');
    for (const spamWord of FORBIDDEN_SPAM_WORDS) {
      const rx = new RegExp(`\\b${spamWord}\\b`, 'i');
      assert.equal(rx.test(bodyBeforeSig), false, `Spam word "${spamWord}" in mock body (${sector})`);
      assert.equal(rx.test(promptWithoutForbiddenList), false, `Spam word "${spamWord}" in buildPrompt (${sector})`);
    }
  }

  // Adversarial stripAiSlopPunctuation check: won't -> will not (avoiding spam word), ! -> ., em-dash -> comma
  const cleaned = stripAiSlopPunctuation("We're building 24/7 systems—they won't fail! Zero-staff = awesome: yes;");
  assert.equal(cleaned, "We're building 24/7 systems, they will not fail. Zero staff awesome yes");
});

test('Unit 5.106: Follow-ups use upgraded executive copy and agency signature for both product and service businesses', () => {
  const prodTouch2 = generateFollowUpEmail({
    company_name: 'Friends Green Porsche (Sales) Limited',
    person_name: 'Tim',
    sent_to: 'tim@friendsgreenporsche.com',
    due_touch: 2,
    followup_number: 1,
    in_reply_to: '<orig_porsche>',
    lead_record: { sic_codes: '45112' }
  });
  assert.match(prodTouch2.freshText, /^Hey Tim,\n\nQuick follow up from DevCenter\./);
  assert.match(prodTouch2.freshText, /Our engineering team can still generate a finished AI product marketing video/);
  assert.match(prodTouch2.freshText, /Instagram, Facebook, and TikTok with zero staff time/);
  assert.match(prodTouch2.freshText, /no call needed\?/);
  assert.match(prodTouch2.freshText, /Co-Founder, DevCenter \| Software & AI Automation/);

  const svcTouch2 = generateFollowUpEmail({
    company_name: 'Waveney And Broads Ltd',
    person_name: 'George',
    sent_to: 'george@waveneyandbroads.co.uk',
    due_touch: 2,
    followup_number: 1,
    in_reply_to: '<orig_estate>',
    lead_record: { sic_codes: '68310' }
  });
  assert.match(svcTouch2.freshText, /60 second working preview/);
  assert.match(svcTouch2.freshText, /no call needed\?/);
  assert.equal(/Instagram|TikTok/i.test(svcTouch2.freshText), false);
});

test('Unit 5.106: runEnrichment enforces graceful time budget so leads commit cleanly before workflow timeout', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-5-106-time-'));
  const companiesPath = path.join(tmpDir, 'companies.csv');
  const enrichedPath = path.join(tmpDir, 'enriched.csv');
  const candidatesPath = path.join(tmpDir, 'candidates.csv');
  const leadsPath = path.join(tmpDir, 'leads.csv');
  const sentLeadsPath = path.join(tmpDir, 'sent_leads.csv');

  const d = new Date(Date.now() - 100 * 86400000).toISOString().slice(0, 10);
  fs.writeFileSync(companiesPath, [
    'company_number,company_name,date_of_creation,company_status,company_type,sic_codes,registered_office_address',
    `5001,First Motors Ltd,${d},active,ltd,45112,"1 High St, SW1A 1AA"`,
    `5002,Second Motors Ltd,${d},active,ltd,45112,"2 High St, SW1A 1AA"`,
    `5003,Third Motors Ltd,${d},active,ltd,45112,"3 High St, SW1A 1AA"`
  ].join('\n'), 'utf8');
  fs.writeFileSync(enrichedPath, 'company_number\n', 'utf8');
  fs.writeFileSync(leadsPath, '', 'utf8');
  fs.writeFileSync(sentLeadsPath, '', 'utf8');

  // Simulated clock: start at 0m, 5m after first company, 19m before second company (> 18m budget)
  let tick = 0;
  const fakeTimes = [0, 0, 19 * 60 * 1000, 19 * 60 * 1000];
  const nowFn = () => fakeTimes[Math.min(tick++, fakeTimes.length - 1)];

  const officersQueried = [];
  const mockScraper = {
    search: async () => ({
      html: '<html><body>' + ' '.repeat(350) + '<div class="comp-title">companieshouse.gov.uk</div></body></html>',
      links: [],
      statusCode: 200,
      blocked: false
    }),
    fetchHtml: async () => ({ statusCode: 404, html: '', finalUrl: '' }),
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
      maxRunMinutes: 18,
      nowFn,
      getOfficersFn: async (compNum) => {
        officersQueried.push(compNum);
        return { items: [] };
      }
    });

    assert.deepEqual(officersQueried, ['5001'], 'Loop must stop gracefully once 18m time budget is exceeded');
    const enrichedIds = parseCSV(enrichedPath).map(r => r.company_number);
    assert.deepEqual(enrichedIds, ['5001'], 'Only processed company 5001 should be marked enriched; 5002 & 5003 preserved');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

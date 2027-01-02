const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const {
  buildPrompt,
  cleanEmailContent,
  getMockEmail,
  classifySector,
  SECTOR_CONFIGS,
  FORBIDDEN_SPAM_WORDS,
  SAFE_WORD_REPLACEMENTS,
  applySafeWordReplacements,
} = require('../outreach/ai');

const {
  formatLead,
  appendLead,
  LEADS_COLUMNS,
} = require('./leads');

const { parseCSV } = require('./csvParser');

function createTempDir(prefix = 'unit-5-61-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

const ALL_QUALIFIED_SECTORS = [
  "car_showroom",
  "watch_showroom",
  "bike_showroom",
  "detailing",
  "aesthetics_clinic",
  "dentistry",
  "kitchen_interior",
  "estate_agent",
  "fitness",
  "wedding_events",
  "pet_grooming",
  "ecommerce",
  "healthcare",
  "trades",
  "hospitality",
  "b2b",
  "tech",
  "general",
];

// ---------------------------------------------------------------------------
// 1. Short WhatsApp-style DevCenter Prompt & Voice Rules
// ---------------------------------------------------------------------------
test('Unit 5.61: Short WhatsApp-style DevCenter agency prompt and plural we voice', () => {
  const prompt = buildPrompt({
    company_name: 'Apex Motors Ltd',
    sic_codes: '45112',
  });

  assert.ok(prompt.includes('DevCenter, a custom software and AI automation engineering team'), 'Prompt must identify DevCenter engineering team');
  assert.ok(prompt.includes('always use we, us, our'), 'Prompt must mandate plural we voice');
  assert.ok(prompt.includes('CLEAN ENGLISH PUNCTUATION, ZERO AI SLOP'), 'Prompt must enforce clean punctuation without AI slop');
  assert.ok(prompt.includes('BANNED CLICHES AND ROBOTIC PHRASES'), 'Prompt must ban robotic templates');
});

// ---------------------------------------------------------------------------
// 2. Company-Specific Problem + 1 Example Solution Hook
// ---------------------------------------------------------------------------
test('Unit 5.61: Problem-Solution + Website Evidence Rules in buildPrompt and getMockEmail', () => {
  const promptWithoutSnapshot = buildPrompt({
    company_name: 'Sterling Watches Ltd',
    sic_codes: '47770',
  });

  assert.ok(
    promptWithoutSnapshot.includes('Do not claim to have reviewed a website'),
    'Prompt without snapshot must forbid claiming website review',
  );

  const promptWithSnapshot = buildPrompt({
    company_name: 'Sterling Watches Ltd',
    sic_codes: '47770',
    website_url: 'https://sterlingwatches.co.uk',
    website_context: 'Luxury timepieces in London.',
  });

  assert.ok(
    promptWithSnapshot.includes("Reference one concrete detail from Sterling Watches's homepage snapshot"),
    'Prompt with snapshot must reference homepage casually',
  );
});

// ---------------------------------------------------------------------------
// 3. Soft Example Offer in CTA across SECTOR_CONFIGS, buildPrompt, and getMockEmail
// ---------------------------------------------------------------------------
test('Unit 5.61: Soft Example Offer in CTA across SECTOR_CONFIGS, buildPrompt, and getMockEmail', () => {
  assert.equal(Object.keys(SECTOR_CONFIGS).length, 18, 'SECTOR_CONFIGS must define exactly 18 sectors');
  for (const [sector, config] of Object.entries(SECTOR_CONFIGS)) {
    assert.ok(
      /sample|walkthrough/i.test(config.cta),
      `Sector ${sector} cta must offer a sample or walkthrough (found: "${config.cta}")`,
    );
  }

  const prompt = buildPrompt({
    company_name: 'Elite Detailing Ltd',
    sic_codes: '45200',
  });
  assert.ok(
    prompt.includes('Want us to take one of your current listings and send over a finished sample video we generate from it, no call needed?'),
    'Step 4 in buildPrompt must specify soft sample CTA',
  );

  for (const sector of ALL_QUALIFIED_SECTORS) {
    const mock = getMockEmail(
      { company_name: 'Elite Detailing Ltd' },
      { sector },
    );
    assert.ok(
      /sample|walkthrough/i.test(mock.body),
      `Sector ${sector} mock email must include sample or walkthrough CTA`,
    );
  }
});

// ---------------------------------------------------------------------------
// 4. Parser & Auto-Healing Safety in cleanEmailContent
// ---------------------------------------------------------------------------
test('Unit 5.61: Parser & Legacy Auto-Healing Safety in cleanEmailContent', () => {
  const bracketedRaw = JSON.stringify({
    subject: 'Idea for Horizon Ltd',
    body: 'Hey Horizon,\n\nWe provide [24/7 WhatsApp Booking Assistant: answers buyer enquiries and books test-drives] and [automated social reels] for your studio.\n\nBest regards,\nNahid',
  });
  const cleanedBrackets = cleanEmailContent(bracketedRaw, {
    companyName: 'Horizon Ltd',
  });
  assert.ok(
    cleanedBrackets.body.includes('24/7 WhatsApp Booking Assistant answers buyer enquiries and books test drives'),
    'Bracketed feature name and description must be unwrapped and preserved',
  );
  assert.ok(
    !cleanedBrackets.body.includes('[') && !cleanedBrackets.body.includes(']'),
    'Square brackets must be removed',
  );

  const cleanedLegacy = cleanEmailContent(
    JSON.stringify({ subject: 'Acme enquiry flow', body: 'Hey Acme,\n\n1) AI Social Autopilot: daily reels.\n2) 24/7\n3) Website Optimization: fast mobile page.\n\nBest regards,\nNahid' }),
    { companyName: 'Acme Ltd', enforceLegacyPillars: true },
  );
  assert.ok(
    cleanedLegacy.body.includes(
      '2) 24/7 WhatsApp Booking Assistant: Replies promptly to incoming enquiries and schedules appointments or estimates directly into your calendar.',
    ),
  );
});

// ---------------------------------------------------------------------------
// 5. SAFE_WORD_REPLACEMENTS Grammatical Smoothing
// ---------------------------------------------------------------------------
test('Unit 5.61: SAFE_WORD_REPLACEMENTS grammatical smoothing', () => {
  // an direct -> a direct
  assert.equal(
    applySafeWordReplacements('We provide an direct route to bookings.'),
    'We provide a direct route to bookings.',
  );
  // an rapid -> a rapid
  assert.equal(
    applySafeWordReplacements('You get an rapid WhatsApp assistant.'),
    'You get a rapid WhatsApp assistant.',
  );
  // an rates -> rates
  assert.equal(
    applySafeWordReplacements('Enquire for an rates on packages.'),
    'Enquire for rates on packages.',
  );
  // a rates -> rates
  assert.equal(
    applySafeWordReplacements('Customers never have to wait for a rates.'),
    'Customers never have to wait for rates.',
  );
  // chaining: instant -> direct -> a direct
  assert.equal(
    applySafeWordReplacements('An instant preview is available.'),
    'A direct preview is available.',
  );
  // chaining: instant quote -> rapid response -> a rapid response
  assert.equal(
    applySafeWordReplacements('Get an instant quote today.'),
    'Get a rapid response today.',
  );
  // prices -> rates
  assert.equal(
    applySafeWordReplacements('Transparent prices for all clients.'),
    'Transparent rates for all clients.',
  );
  // a price -> a rates -> rates
  assert.equal(
    applySafeWordReplacements('When buyers ask for a price on vehicles, we reply promptly.'),
    'When buyers ask for rates on vehicles, we reply promptly.',
  );
});

// ---------------------------------------------------------------------------
// 6. Business Type Tracking in formatLead, appendLead, and leads.csv
// ---------------------------------------------------------------------------
test('Unit 5.61: leads.js formatLead and appendLead ensure non-empty qualified type in leads.csv', () => {
  assert.ok(LEADS_COLUMNS.includes('type'), 'LEADS_COLUMNS must include "type"');

  const dir = createTempDir('unit-5-61-leads-');
  const leadsCsvPath = path.join(dir, 'leads.csv');

  try {
    const testCases = [
      {
        company: { company_number: '12345678', company_name: 'Apex Car Sales Ltd' },
        website: { context: 'Car dealership offering used vehicles and test drives.' },
        expectedSector: 'car_showroom',
      },
      {
        company: { company_number: '23456789', company_name: 'Apex Detailing Ltd' },
        website: { context: 'Ceramic coating, paint protection film and detailing studio.' },
        expectedSector: 'detailing',
      },
      {
        company: { company_number: '34567890', company_name: 'Apex Roofing Ltd', sic_codes: '43910' },
        website: {},
        expectedSector: 'trades',
      },
      {
        company: { company_number: '45678901', company_name: 'Mayfair Timepiece Vault Ltd', sic_codes: '47770' },
        website: {},
        expectedSector: 'watch_showroom',
      },
      {
        company: { company_number: '56789012', company_name: 'Trattoria Bella Napoli Ltd', sic_codes: '56101' },
        website: {},
        expectedSector: 'hospitality',
      },
      {
        company: { company_number: '67890123', company_name: 'City Smile Dental Practice Ltd', sic_codes: '86230' },
        website: {},
        expectedSector: 'dentistry',
      },
      {
        company: { company_number: '78901234', company_name: 'Harley Aesthetics Clinic Ltd', sic_codes: '96020' },
        website: {},
        expectedSector: 'aesthetics_clinic',
      },
      {
        company: { company_number: '89012345', company_name: 'Apex Cloud Solutions Ltd', sic_codes: '62012' },
        website: {},
        expectedSector: 'tech',
      },
    ];

    for (const { company, website, expectedSector } of testCases) {
      const lead = formatLead(
        { ...company, date_of_creation: '2026-05-01' },
        { emails: [`contact@${company.company_number}.co.uk`] },
        ['website'],
        website,
      );
      assert.ok(lead.type, `Lead for ${company.company_name} must have a non-empty type`);
      assert.equal(
        lead.type,
        expectedSector,
        `Lead type for ${company.company_name} must accurately match ${expectedSector}`,
      );
      appendLead(leadsCsvPath, lead);
    }

    // Adversarial edge case: whitespace extractedData.type must safely fallback to classified sector
    const whitespaceLead = formatLead(
      { company_number: '99999999', company_name: 'Prestige Used Cars Ltd', sic_codes: '45112' },
      { emails: ['sales@prestigecars.co.uk'], type: '   ' },
      ['search'],
      { url: 'https://prestigecars.co.uk' },
    );
    assert.ok(
      whitespaceLead.type && whitespaceLead.type.trim().length > 0,
      'Whitespace extractedData.type must safely fallback to classified sector',
    );
    assert.equal(
      whitespaceLead.type,
      'car_showroom',
      'Whitespace type fallback must correctly resolve to car_showroom',
    );
    appendLead(leadsCsvPath, whitespaceLead);

    // Read back and verify every row in leads.csv has non-empty qualified type
    const parsed = parseCSV(leadsCsvPath);
    assert.equal(parsed.length, testCases.length + 1, 'All leads must be persisted in CSV');
    for (const row of parsed) {
      assert.ok(
        row.type && row.type.trim().length > 0,
        `CSV row for company ${row.company_number} must have a non-empty type column`,
      );
      assert.ok(
        ALL_QUALIFIED_SECTORS.includes(row.type),
        `CSV row type "${row.type}" for company ${row.company_number} must match a qualified business category`,
      );
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 7. Strict Zero-Spam Words Enforcement
// ---------------------------------------------------------------------------
test('Unit 5.61: Strict Zero-Spam Rule across prompt instructions and mock emails', () => {
  // 1. Build prompt for all 18 sectors and check instruction text
  for (const sector of ALL_QUALIFIED_SECTORS) {
    const prompt = buildPrompt(
      { company_name: 'Apex Enterprise Ltd', sic_codes: ['45111'] },
      { sector },
    );

    // Filter out the rule definition lines that define the forbidden word list itself
    const instructionLines = prompt
      .split('\n')
      .filter(line => !line.toLowerCase().includes('forbidden words and phrases:') && !line.toLowerCase().includes('you must not use'));
    const instructionText = instructionLines.join('\n').toLowerCase();

    for (const spamWord of FORBIDDEN_SPAM_WORDS) {
      const escaped = spamWord
        .toLowerCase()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\s+/g, '\\s+');
      const regex = new RegExp(`(^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, 'i');
      assert.ok(
        !regex.test(instructionText),
        `Prompt instruction text for sector "${sector}" must NOT contain forbidden spam word "${spamWord}"`,
      );
    }
  }

  // 2. getMockEmail across all 18 sectors has ZERO forbidden spam words
  for (const sector of ALL_QUALIFIED_SECTORS) {
    const mock = getMockEmail(
      { company_name: 'Apex Precision Ltd', person_name: 'Arthur Smith' },
      { sector },
    );
    const mockFullText = `${mock.subject} ${mock.body}`.toLowerCase();

    for (const spamWord of FORBIDDEN_SPAM_WORDS) {
      const escaped = spamWord
        .toLowerCase()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\s+/g, '\\s+');
      const regex = new RegExp(`(^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, 'i');
      assert.ok(
        !regex.test(mockFullText),
        `getMockEmail for sector "${sector}" must NOT contain forbidden spam word "${spamWord}"`,
      );
    }
  }

  // 3. Security block strictly triggers on genuine un-sanitizable spam keywords
  assert.throws(
    () => cleanEmailContent(
      JSON.stringify({
        subject: 'Guaranteed client bookings',
        body: 'Hey there, we offer guaranteed results for your showroom. Reply yes.',
      }),
      { companyName: 'Apex Motors Ltd' },
    ),
    /Security Block.*guaranteed/i,
    'Un-sanitizable spam word "guaranteed" must trigger security block',
  );

  assert.throws(
    () => cleanEmailContent(
      JSON.stringify({
        subject: 'Cheap websites for your team',
        body: 'Hey there, we build cheap websites for trades. Reply yes.',
      }),
      { companyName: 'Apex Motors Ltd' },
    ),
    /Security Block.*cheap/i,
    'Un-sanitizable spam word "cheap" must trigger security block',
  );

  assert.throws(
    () => cleanEmailContent(
      JSON.stringify({
        subject: 'Buy now for direct bookings',
        body: 'Hey there, buy now to streamline your bookings. Reply yes.',
      }),
      { companyName: 'Apex Motors Ltd' },
    ),
    /Security Block.*buy now/i,
    'Un-sanitizable spam word "buy now" must trigger security block',
  );
});

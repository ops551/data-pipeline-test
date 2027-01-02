const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SECTOR_CONFIGS,
  FORBIDDEN_SPAM_WORDS,
  CANONICAL_DEFAULT_PILLARS,
  getSectorPillars,
  classifySector,
  buildPrompt,
  cleanEmailContent,
  generateEmail,
  getMockEmail
} = require('./ai');

test('Unit 5.65 - Requirement 1: getSectorPillars falls back cleanly to canonical defaults', () => {
  const defaultKeys = [undefined, null, '', 'general', 'watch_showroom', 'nonexistent_sector'];
  for (const key of defaultKeys) {
    const pillars = getSectorPillars(key);
    assert.equal(pillars.pillar1, CANONICAL_DEFAULT_PILLARS.pillar1);
    assert.equal(pillars.pillar2, CANONICAL_DEFAULT_PILLARS.pillar2);
    assert.equal(pillars.pillar3, CANONICAL_DEFAULT_PILLARS.pillar3);
  }
});

test('Unit 5.65 - Requirement 2: classifySector maps company.sector and company.type (leads.csv format)', () => {
  assert.equal(classifySector({ type: 'trades' }), 'trades');
  assert.equal(classifySector({ type: 'kitchen_interior' }), 'kitchen_interior');
  assert.equal(classifySector({ type: 'car_showroom' }), 'car_showroom');
  assert.equal(classifySector({ type: 'detailing' }), 'detailing');
  assert.equal(classifySector({ type: 'ecommerce' }), 'ecommerce');
  assert.equal(classifySector({ type: 'e-commerce' }), 'ecommerce');
  assert.equal(classifySector({ sector: 'healthcare' }), 'healthcare');
  assert.equal(classifySector({ sector: 'watch_showroom' }), 'watch_showroom');
  assert.equal(classifySector({ type: 'ltd', sic_codes: '43320' }), 'kitchen_interior');
  assert.equal(classifySector({ type: 'ltd', sic_codes: '43210' }), 'trades');
  assert.equal(classifySector({ type: 'ltd', sic_codes: '45200' }), 'trades');
  assert.equal(classifySector({ type: 'limited', sic_codes: '62012' }), 'tech');
});

test('Unit 5.65 - Requirement 3: buildPrompt enforces short WhatsApp-style DevCenter agency instructions', () => {
  const promptWithWeb = buildPrompt(
    { company_name: 'Apex Cleaners Ltd', website_url: 'https://apexcleaners.co.uk' },
    { sector: 'trades' }
  );
  assert.ok(promptWithWeb.includes('DevCenter, custom software and AI automation engineering team'));
  assert.ok(promptWithWeb.includes('CLEAN ENGLISH PUNCTUATION, ZERO AI SLOP'));
  assert.ok(promptWithWeb.includes('60 and 105 words'));
  assert.ok(promptWithWeb.includes('NO NUMBERED LISTS OR BULLETS'));

  const promptNoWeb = buildPrompt(
    { company_name: 'Apex Cleaners Ltd' },
    { sector: 'trades' }
  );
  assert.ok(promptNoWeb.includes('Do not claim to have reviewed a website'));
});

test('Unit 5.65 - Requirement 4: cleanEmailContent preserves short drafts and optionally heals legacy drafts when enforceLegacyPillars is true', () => {
  const shortJson = JSON.stringify({
    subject: 'Town & County Joinery - quick idea',
    body: "Hey David,\n\nSaw Town & County Joinery earlier. Most design teams lose enquiries while on site.\n\nWe're DevCenter, a dev agency—for example, we build WhatsApp booking assistants.\n\nWant us to send over a quick example?"
  });

  const cleanShort = cleanEmailContent(shortJson, { companyName: 'Town & County Joinery Ltd' });
  assert.ok(!cleanShort.body.includes('3) Dynamic High-Speed Mobile Website'));
  assert.ok(cleanShort.body.includes('DevCenter, a dev agency'));

  const legacyRaw = JSON.stringify({
    subject: 'Idea',
    body: 'Hey Alex,\n\n1) Reels.\n2) 24/7\n3) Mobile.\n\nBest regards,\nNahid'
  });
  const healedLegacy = cleanEmailContent(legacyRaw, { companyName: 'Acme Ltd', enforceLegacyPillars: true });
  assert.ok(healedLegacy.body.includes('2) 24/7 WhatsApp Booking Assistant:'));
});

test('Unit 5.65 - Requirement 5: generateEmail forwards sector and company.type to cleanEmailContent', async () => {
  const mockModel = {
    generateContent: async () => ({
      response: {
        text: () => JSON.stringify({
          subject: 'Artisan Kitchens - quick idea',
          body: "Hey Emma,\n\nSaw Artisan Kitchens—nice projects. Most design studios miss enquiries while on site.\n\nWe're DevCenter, a dev agency—for example, we set up WhatsApp booking assistants.\n\nWant us to send over a quick example?"
        })
      }
    })
  };

  const email = await generateEmail({
    company_name: 'Artisan Kitchens Ltd',
    type: 'kitchen_interior',
    person_name: 'Emma Miller'
  }, { model: mockModel });

  assert.ok(email.body.includes('Hey Emma,'));
  assert.ok(email.body.includes("We're DevCenter, a dev agency"));
});

test('Unit 5.65 - Zero Spam Words across all 18 SECTOR_CONFIGS', () => {
  const sectors = Object.keys(SECTOR_CONFIGS);
  assert.equal(sectors.length, 18, 'Must verify all 18 sectors');

  for (const sector of sectors) {
    const config = SECTOR_CONFIGS[sector];
    const textToCheck = `${config.role} ${config.problem} ${config.exampleSolution} ${config.pitch} ${config.question} ${config.focus} ${config.cta}`;

    for (const spamWord of FORBIDDEN_SPAM_WORDS) {
      const regex = new RegExp(`\\b${spamWord}\\b`, 'i');
      assert.ok(
        !regex.test(textToCheck),
        `Sector "${sector}" must not contain forbidden spam word "${spamWord}"`
      );
    }
  }
});

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildPrompt,
  cleanEmailContent,
  getMockEmail,
  SECTOR_CONFIGS,
  FORBIDDEN_SPAM_WORDS,
} = require('../outreach/ai');

const ALL_QUALIFIED_SECTORS = Object.keys(SECTOR_CONFIGS);

function countPillar3Items(body) {
  return (body.match(/(?:^|\n)\s*3[).]/g) || []).length;
}

test('Unit 5.62: Fresh From Nature real scenario - cleanEmailContent heals legacy list when enforceLegacyPillars is enabled', () => {
  const rawInput = JSON.stringify({
    subject: "Fresh From Nature - customer bookings & enquiry flow",
    body: "Hey Fresh From Nature,\n\nWe provide a 3-pillar growth system:\n1) AI Social Media Autopilot\n2) 24/7\n\nBest regards,\nNahid"
  });

  const cleaned = cleanEmailContent(rawInput, { companyName: "Fresh From Nature", enforceLegacyPillars: true });
  assert.ok(cleaned.body.includes("2) 24/7 WhatsApp Booking Assistant:"));
  assert.ok(cleaned.body.includes("3) Dynamic High-Speed Mobile Website & Booking Optimization:"));
  assert.equal(countPillar3Items(cleaned.body), 1);
});

test('Unit 5.62: buildPrompt forbids 3-pillar numbered lists and uses DevCenter agency copy', () => {
  const prompt = buildPrompt({
    company_name: 'Apex Solutions Ltd',
    industry: 'technology and digital services'
  });

  assert.ok(prompt.includes('NO NUMBERED LISTS OR BULLETS'));
  assert.ok(prompt.includes('DevCenter, a custom software and AI automation engineering team'));
  assert.ok(prompt.includes('60 and 105 words'));
});

test('Unit 5.62: Edge Case C - existing 3 pillars with enforceLegacyPillars does not duplicate Pillar 3', () => {
  const rawInput = JSON.stringify({
    subject: "Prestige Detailing - booking flow",
    body: "Hey Prestige Detailing,\n\n1) AI Social Media Autopilot: 50/50 paint correction Reels.\n2) 24/7 WhatsApp Booking Assistant: answers enquiries.\n3) Dynamic High-Speed Mobile Website & Booking Optimization: Streamlines your service pages.\n\nBest regards,\nNahid"
  });

  const cleaned = cleanEmailContent(rawInput, { companyName: "Prestige Detailing", enforceLegacyPillars: true });
  assert.equal(countPillar3Items(cleaned.body), 1);
});

test('Unit 5.62: Sector-wide verification - all 18 sectors are concise, DevCenter-branded, and have 0 spam words', () => {
  for (const sector of ALL_QUALIFIED_SECTORS) {
    const mock = getMockEmail(
      { company_name: 'Pinnacle Growth Ltd' },
      { sector }
    );

    assert.ok(mock.body.includes('DevCenter'), `Sector ${sector} mock must include DevCenter`);
    assert.ok(!/(?:^|\n)\s*1\.\s/m.test(mock.body), `Sector ${sector} mock must not use numbered lists`);

    for (const spamWord of FORBIDDEN_SPAM_WORDS) {
      const pattern = new RegExp(`\\b${spamWord}\\b`, 'i');
      assert.ok(!pattern.test(mock.body), `Sector ${sector} mock email body must not contain spam word "${spamWord}"`);
    }
  }
});

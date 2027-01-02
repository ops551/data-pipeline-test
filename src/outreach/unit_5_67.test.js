const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildPrompt,
  cleanEmailContent
} = require('./ai');

test('Unit 5.67 - Legacy 3-pillar healer remains available behind enforceLegacyPillars option', () => {
  const rawJson = JSON.stringify({
    subject: 'Sultan Grill Preston - table reservations',
    body: 'Hey Team,\n\n1) AI Social Media Autopilot: Dish reels.\n2) Hybrid 24/7\n3) Dynamic High-Speed Mobile Website: 1-tap table bookings.\n\nWould you like a quick demo?'
  });

  const cleaned = cleanEmailContent(rawJson, {
    companyName: 'Sultan Grill Preston Ltd',
    sector: 'hospitality',
    enforceLegacyPillars: true
  });

  assert.ok(cleaned.body.includes('2) 24/7 WhatsApp Booking Assistant:'));
  assert.ok(!cleaned.body.includes('\n2) Hybrid 24/7\n'));
});

test('Unit 5.67 - By default cleanEmailContent does NOT rewrite casual drafts into 3-pillar essays', () => {
  const rawJson = JSON.stringify({
    subject: 'Auctentic - quick idea',
    body: "Hey Akiva,\n\nCame across Auctentic—lovely watches. Missing late-night enquiries happens easily.\n\nWe're DevCenter, a dev agency—for example, we set up a 24/7 WhatsApp assistant for private viewings.\n\nWant us to send over a quick example?"
  });

  const cleaned = cleanEmailContent(rawJson, {
    companyName: 'AUCTENTIC LTD',
    sector: 'watch_showroom'
  });

  assert.ok(!cleaned.body.includes('3) Dynamic High-Speed Mobile Website'));
  assert.ok(cleaned.body.includes('DevCenter, a dev agency'));
});

test('Unit 5.67 - Length guidance in buildPrompt targets 60 to 105 words before signature', () => {
  const prompt = buildPrompt({ company_name: 'Auctentic Ltd' }, { sector: 'watch_showroom' });
  assert.ok(prompt.includes('65 to 105 words max'));
  assert.ok(prompt.includes('between 60 and 105 words'));
});

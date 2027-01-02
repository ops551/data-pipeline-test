const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SECTOR_CONFIGS,
  buildPrompt,
  cleanEmailContent,
  generateEmail
} = require('./ai');

test('Unit 5.66 - Layer 1: buildPrompt enforces short WhatsApp-style DevCenter agency message without numbered lists', () => {
  const sectorsToTest = ['watch_showroom', 'kitchen_interior', 'car_showroom', 'trades', 'general'];

  for (const sector of sectorsToTest) {
    const prompt = buildPrompt(
      { company_name: 'Apex Test Enterprise Ltd', website_url: 'https://apextest.co.uk' },
      { sector }
    );

    assert.ok(prompt.includes('CLEAN ENGLISH PUNCTUATION, ZERO AI SLOP'));
    assert.ok(prompt.includes('DevCenter, a custom software and AI automation engineering team'));
    assert.ok(prompt.includes('always use we, us, our'));
    assert.ok(prompt.includes('60 and 105 words'));
    assert.ok(prompt.includes('NO NUMBERED LISTS OR BULLETS'));
  }
});

test('Unit 5.66 - Layer 2: cleanEmailContent preserves short drafts cleanly across all sectors', () => {
  for (const sector of Object.keys(SECTOR_CONFIGS)) {
    const draft = JSON.stringify({
      subject: 'Apex Test - quick idea',
      body: "Hey Alex,\n\nSaw Apex Test earlier. Most teams miss late-night WhatsApp messages.\n\nWe're DevCenter, a dev agency—for example, we set up a 24/7 WhatsApp assistant.\n\nWant us to send over a quick example?"
    });

    const cleaned = cleanEmailContent(draft, { companyName: 'Apex Test Ltd', sector });
    assert.ok(cleaned.body.includes('DevCenter, a dev agency'));
    assert.ok(!cleaned.body.includes('3) Dynamic High-Speed Mobile Website'));
    assert.ok(cleaned.body.includes('Best regards,\nNahid'));
  }
});

test('Unit 5.66 - End-to-End Simulation: Watch showroom generates short DevCenter message', async () => {
  const mockModel = {
    generateContent: async () => ({
      response: {
        text: () => JSON.stringify({
          subject: 'Auctentic - quick idea',
          body: "Hey Akiva,\n\nSaw Auctentic—nice timepiece collection. Watch boutiques often miss late-night WhatsApp enquiries.\n\nWe're DevCenter, a dev agency—for example, we build a 24/7 WhatsApp assistant that books private viewings.\n\nWant us to send over a quick example?"
        })
      }
    })
  };

  const email = await generateEmail({
    company_name: 'AUCTENTIC LTD',
    sector: 'watch_showroom',
    person_name: 'Akiva'
  }, { model: mockModel });

  assert.ok(email.body.startsWith('Hey Akiva,'));
  assert.ok(email.body.includes('DevCenter, a dev agency'));
  assert.ok(!email.body.includes('3) Dynamic High-Speed Mobile Website'));
});

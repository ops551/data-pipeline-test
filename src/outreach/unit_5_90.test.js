const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const {
  buildPrompt,
  cleanEmailContent,
  getMockEmail,
  generateEmail,
  SECTOR_CONFIGS,
  FORBIDDEN_SPAM_WORDS
} = require('./ai');
const { sendEmail } = require('./email');

test('Unit 5.90: Gurusamy Goldsmiths UK / Saravana scenario produces human WhatsApp-style DevCenter agency email', async () => {
  const company = {
    company_name: 'GURUSAMY GOLDSMITHS UK LTD',
    sic_codes: '47770',
    person_name: 'Saravana',
    website_url: 'https://gurusamygoldsmiths.co.uk',
    website_context: 'Bespoke gold jewellery, diamond rings, and traditional bridal pieces.'
  };

  const prompt = buildPrompt(company);
  assert.ok(prompt.includes('DevCenter'), 'Prompt must specify DevCenter');
  assert.ok(prompt.includes('engineering team'), 'Prompt must specify engineering team context');
  assert.ok(prompt.includes('always use we, us, our'), 'Prompt must enforce plural we voice');
  assert.ok(prompt.includes('BANNED CLICHES AND ROBOTIC PHRASES'), 'Prompt must explicitly ban robotic opener');
  assert.ok(prompt.includes('65 to 105 words max'), 'Prompt must enforce concise executive length');

  const email = await generateEmail(company, { mock: true });
  const bodyWithoutSig = email.body.split('\n\nBest regards,')[0];
  const wordCount = bodyWithoutSig.trim().split(/\s+/).length;

  assert.ok(email.body.startsWith('Hey Saravana,'), 'Must greet Saravana naturally');
  assert.ok(email.body.includes('At DevCenter, our engineering team builds'), 'Must introduce DevCenter engineering authority using we');
  assert.ok(email.body.includes('finished sample video'), 'Must offer to send a finished sample video');
  assert.ok(!email.body.includes('Reviewing the'), 'Must not contain robotic Reviewing opener');
  assert.ok(!email.body.includes('tailored automation workflows'), 'Must not contain robotic workflow buzzwords');
  assert.ok(!/\b(?:I|I'm|I've)\b/.test(bodyWithoutSig), `Must use we instead of I/I'm in body:\n${bodyWithoutSig}`);
  assert.ok(wordCount >= 50 && wordCount <= 125, `Body before signature must be 50-125 words, got ${wordCount}`);
});

test('Unit 5.90: All 18 sectors produce concise executive messages (<=125 words, zero spam words, zero numbered lists)', () => {
  for (const sector of Object.keys(SECTOR_CONFIGS)) {
    const email = getMockEmail({
      company_name: 'Apex Luxury Group Ltd',
      person_name: 'Alex Morgan'
    }, { sector });

    const bodyWithoutSig = email.body.split('\n\nBest regards,')[0];
    const words = bodyWithoutSig.trim().split(/\s+/).length;

    assert.ok(words <= 125, `Sector ${sector} body (${words} words) exceeds 125 words`);
    assert.ok(email.body.includes('DevCenter'), `Sector ${sector} missing DevCenter agency context`);
    assert.ok(!/\b(?:I|I'm|I've)\b/.test(bodyWithoutSig), `Sector ${sector} uses singular I instead of we`);
    assert.ok(!/(?:^|\n)\s*[123][).]/m.test(bodyWithoutSig), `Sector ${sector} should not contain numbered pillar lists`);

    const fullText = `${email.subject} ${email.body}`.toLowerCase();
    for (const spamWord of FORBIDDEN_SPAM_WORDS) {
      const regex = new RegExp(`\\b${spamWord}\\b`, 'i');
      assert.equal(regex.test(fullText), false, `Sector ${sector} triggered spam word "${spamWord}"`);
    }
  }
});

test('Unit 5.90: cleanEmailContent preserves short AI drafts without injecting 3-pillar boilerplate', () => {
  const raw = JSON.stringify({
    subject: 'Gurusamy Goldsmiths - quick idea',
    body: "Hey Saravana,\n\nSaw Gurusamy Goldsmiths UK—lovely bridal pieces. Replying after hours on WhatsApp usually eats up hours.\n\nWe're DevCenter, a dev agency—for example, we set up a 24/7 assistant that answers buyer questions and books viewings.\n\nWant us to send over a quick example?"
  });

  const cleaned = cleanEmailContent(raw, {
    companyName: 'GURUSAMY GOLDSMITHS UK LTD',
    directorName: 'Saravana',
    sector: 'watch_showroom'
  });

  assert.equal(cleaned.subject, 'Gurusamy Goldsmiths quick idea');
  assert.ok(!cleaned.body.includes('3) Dynamic High-Speed Mobile Website'), 'Must never inject legacy Pillar 3 essay');
  assert.ok(!cleaned.body.includes('2) 24/7 WhatsApp Booking Assistant'), 'Must never inject legacy Pillar 2 essay');
  assert.ok(cleaned.body.includes('Best regards,\nNahid'), 'Must preserve signature');
});

test('Unit 5.90: sendEmail passes optional attachments array cleanly to Nodemailer payload', async () => {
  const sentPayloads = [];
  const mockTransporter = {
    sendMail: async (payload) => {
      sentPayloads.push(payload);
      return { messageId: '<attach-test@resend.com>', accepted: [payload.to] };
    }
  };

  const attachments = [{ filename: 'example-showcase.pdf', content: Buffer.from('%PDF-1.4 test') }];
  const res = await sendEmail({
    to: 'founder@luxurywatches.co.uk',
    subject: 'Example showcase',
    text: 'Hey Alex,\n\nHere is the quick example we mentioned.',
    attachments
  }, { transporter: mockTransporter });

  assert.equal(res.success, true);
  assert.equal(sentPayloads.length, 1);
  assert.deepEqual(sentPayloads[0].attachments, attachments);
});

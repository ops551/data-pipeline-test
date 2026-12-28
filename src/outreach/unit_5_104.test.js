'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  SECTOR_CONFIGS,
  FORBIDDEN_SPAM_WORDS,
  stripAiSlopPunctuation,
  stripClicheOpeners,
  buildPrompt,
  getMockEmail,
  cleanEmailContent
} = require('./ai');
const { generateFollowUpEmail } = require('./followup');
const { ensureSignature, formatHtmlContent } = require('./email');

const AI_SLOP_PUNCT_REGEX = /[—–\-=_+.,?!'’"“”`:;\/\\|]/;

test('Unit 5.104: stripAiSlopPunctuation expands contractions, converts 24/7, strips symbols, and preserves paragraphs', () => {
  const input = [
    "Hey Chloe,",
    "",
    "We're DevCenter—don't miss leads 24/7! Can't you see it's easy?",
    "Kirby's shop uses IG/FB/TikTok: zero-staff, fast + clean = win."
  ].join('\n');

  const cleaned = stripAiSlopPunctuation(input);
  assert.equal(AI_SLOP_PUNCT_REGEX.test(cleaned), false, `Unexpected punctuation left:\n${cleaned}`);
  assert.ok(cleaned.includes('Hey Chloe\n\nWe are DevCenter do not miss leads round the clock Cannot you see it is easy'));
  assert.ok(cleaned.includes('Kirbys shop uses IG FB TikTok zero staff fast clean win'));
});

test('Unit 5.104: stripClicheOpeners neutralizes Came across and generic filler openers', () => {
  assert.ok(!/came\s+across/i.test(stripClicheOpeners('Came across your store earlier')));
  assert.ok(!/stumbled\s+across/i.test(stripClicheOpeners('Just stumbled across your site')));
  assert.ok(!/most\s+brands\s+deal\s+with/i.test(stripClicheOpeners('Most brands deal with slow replies')));
});

test('Unit 5.104: All 18 sectors produce zero AI-slop punctuation, zero cliches, zero spam words, and <=85 words before signature', () => {
  for (const sector of Object.keys(SECTOR_CONFIGS)) {
    const email = getMockEmail({
      company_name: 'Apex Luxury Group Ltd',
      person_name: 'Alex Morgan'
    }, { sector });

    const beforeSig = email.body.split('\n\nBest regards,')[0];
    const wordCount = beforeSig.trim().split(/\s+/).length;

    assert.equal(
      AI_SLOP_PUNCT_REGEX.test(email.subject),
      false,
      `Subject for ${sector} has AI-slop punctuation: "${email.subject}"`
    );
    assert.equal(
      AI_SLOP_PUNCT_REGEX.test(beforeSig),
      false,
      `Body for ${sector} has AI-slop punctuation:\n${beforeSig}`
    );
    assert.equal(/came\s+across/i.test(beforeSig), false, `Sector ${sector} uses "Came across"`);
    assert.equal(/\bsaw\s+.*\s+earlier\b/i.test(beforeSig), false, `Sector ${sector} uses "Saw ... earlier"`);
    assert.equal(/\bchecked\s+out\b/i.test(beforeSig), false, `Sector ${sector} uses "Checked out"`);
    assert.equal(/\bmost\s+.*\s+deal\s+with\b/i.test(beforeSig), false, `Sector ${sector} uses "Most ... deal with"`);
    assert.ok(wordCount <= 85, `Sector ${sector} exceeds 85 words (${wordCount}):\n${beforeSig}`);

    const fullText = `${email.subject} ${email.body}`.toLowerCase();
    for (const spamWord of FORBIDDEN_SPAM_WORDS) {
      const regex = new RegExp(`\\b${spamWord}\\b`, 'i');
      assert.equal(regex.test(fullText), false, `Sector ${sector} triggered spam word "${spamWord}"`);
    }
  }
});

test('Unit 5.104: cleanEmailContent strips AI-slop punctuation & Came across from Gemini output while keeping signature intact', () => {
  const prev = process.env.PORTFOLIO_URL;
  process.env.PORTFOLIO_URL = 'https://nahidbuilds.cloud';
  try {
    const raw = JSON.stringify({
      subject: 'Asher Apparel - quick idea?!',
      body: "Hey Zeeshan,\n\nCame across Asher Apparel—we're DevCenter! Don't you hate 24/7 WhatsApp + IG/FB/TikTok manual work?\n\nWe're building zero-staff AI product videos."
    });

    const cleaned = cleanEmailContent(raw, {
      companyName: 'ASHER & ASHLEY APPAREL LTD',
      directorName: 'Zeeshan',
      sector: 'ecommerce'
    });

    const beforeSig = cleaned.body.split('\n\nBest regards,')[0];
    assert.equal(AI_SLOP_PUNCT_REGEX.test(cleaned.subject), false, `Subject dirty: ${cleaned.subject}`);
    assert.equal(AI_SLOP_PUNCT_REGEX.test(beforeSig), false, `Body dirty:\n${beforeSig}`);
    assert.equal(/came\s+across/i.test(beforeSig), false);
    assert.ok(beforeSig.includes('we are DevCenter'));
    assert.ok(beforeSig.includes('Do not you hate round the clock'));
    assert.ok(cleaned.body.includes('Best regards,\nNahid\nWeb Design & Business Automation\nPortfolio: https://nahidbuilds.cloud'));

    const once = ensureSignature(cleaned.body);
    const html = formatHtmlContent(once);
    assert.equal((once.match(/Best regards,/g) || []).length, 1);
    assert.equal((html.match(/Best regards,/g) || []).length, 1);
    assert.equal((html.match(/nahidbuilds\.cloud/g) || []).length, 1);
  } finally {
    if (prev === undefined) delete process.env.PORTFOLIO_URL;
    else process.env.PORTFOLIO_URL = prev;
  }
});

test('Unit 5.104: Product businesses retain AI video IG/FB/TikTok pitch across prompt, mock, and Touch 2/3 follow-ups without punctuation slop or forbidden words', () => {
  const company = {
    company_name: 'ASHER & ASHLEY APPAREL LTD',
    person_name: 'Zeeshan',
    sic_codes: '47710',
    website_url: 'https://asherapparel.co.uk',
    website_context: 'Online apparel store selling hoodies and joggers'
  };

  const prompt = buildPrompt(company);
  assert.match(prompt, /STRICT ZERO AI SLOP PUNCTUATION RULE/i);
  assert.match(prompt, /BANNED CLICHES/i);
  assert.match(prompt, /Came across/);
  assert.match(prompt, /Instagram Facebook and TikTok/i);

  const touch2 = generateFollowUpEmail({
    ...company,
    sent_to: 'asherapparelcompany@gmail.com',
    due_touch: 2,
    followup_number: 1,
    in_reply_to: '<orig_asher>',
    lead_record: company
  });
  const t2BeforeSig = touch2.freshText.split('\n\nBest regards,')[0];
  assert.equal(AI_SLOP_PUNCT_REGEX.test(t2BeforeSig), false, `Touch 2 body dirty:\n${t2BeforeSig}`);
  assert.match(t2BeforeSig, /Instagram Facebook and TikTok/i);
  assert.equal(/\bfree\b/i.test(t2BeforeSig), false);

  const touch3 = generateFollowUpEmail({
    ...company,
    sent_to: 'asherapparelcompany@gmail.com',
    due_touch: 3,
    followup_number: 2,
    in_reply_to: '<fup1_asher>',
    lead_record: company
  });
  const t3BeforeSig = touch3.freshText.split('\n\nBest regards,')[0];
  assert.equal(AI_SLOP_PUNCT_REGEX.test(t3BeforeSig), false, `Touch 3 body dirty:\n${t3BeforeSig}`);
  assert.match(t3BeforeSig, /Instagram Facebook and TikTok/i);
  assert.equal(/\bfree\b/i.test(t3BeforeSig), false);
});

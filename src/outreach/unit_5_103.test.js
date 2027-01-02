'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  hasProductOffering,
  extractSiteSignals,
  buildPrompt,
  getMockEmail,
  FORBIDDEN_SPAM_WORDS
} = require('./ai');
const { generateFollowUpEmail } = require('./followup');

test('Unit 5.103: hasProductOffering accurately identifies product-based UK businesses vs pure service/tech', () => {
  assert.equal(hasProductOffering({ company_name: 'ASHER & ASHLEY APPAREL LTD', sic_codes: '47710' }), true);
  assert.equal(hasProductOffering({ company_name: 'WESTERN CARPETS AND BEDS LTD', sic_codes: '47599' }), true);
  assert.equal(hasProductOffering({ company_name: 'MAYFAIR PRESTIGE MOTORS LTD', sic_codes: '45112' }), true);
  assert.equal(hasProductOffering({ company_name: 'JB JEWELLERY LONDON LIMITED', sic_codes: '47770' }), true);
  assert.equal(hasProductOffering({ company_name: 'SUNDERLAND SCUBA AND SHOOTING LTD', type: 'Sports/Golf Retail' }), true);
  assert.equal(hasProductOffering({ company_name: 'GOLF GEAR HUB LTD', website_context: 'Online golf store with add to cart' }), true);

  assert.equal(hasProductOffering({ company_name: 'CloudSync Solutions Ltd', sic_codes: '62020' }), false);
  assert.equal(hasProductOffering({ company_name: 'Apex Cleaners Ltd', sic_codes: '81210' }), false);
});

test('Unit 5.103: buildPrompt mandates hands-off AI product video -> IG/FB/TikTok automation for product businesses', () => {
  const prompt = buildPrompt({
    company_name: 'WESTERN CARPETS AND BEDS LTD',
    person_name: 'Alan',
    sic_codes: '47530;47599',
    website_url: 'https://westerncarpets.co.uk',
    website_context: 'Showroom selling carpets, beds, and mattresses in Kilmarnock.'
  });

  assert.ok(prompt.includes('Product Business Flag: YES'), 'Must flag product businesses');
  assert.match(prompt, /MANDATORY FOR PRODUCT BUSINESSES/i);
  assert.match(prompt, /AI creates studio quality marketing videos/i);
  assert.match(prompt, /Instagram, Facebook, and TikTok/i);
  assert.ok(prompt.includes('65 to 105 words max'), 'Preserves prompt word-limit contract');
});

test('Unit 5.103: getMockEmail never drops Instagram, Facebook & TikTok AI video pitch for product niches and stays spam-clean', () => {
  const productSamples = [
    {
      company_name: 'WESTERN CARPETS AND BEDS LTD',
      person_name: 'Alan',
      sic_codes: '47599',
      website_url: 'https://westerncarpets.co.uk',
      website_context: 'Carpets and beds showroom in Kilmarnock.'
    },
    {
      company_name: 'GURUSAMY GOLDSMITHS UK LTD',
      person_name: 'Saravana',
      sic_codes: '47770',
      website_url: 'https://gurusamygoldsmiths.co.uk',
      website_context: 'Bespoke gold jewellery and diamond rings.'
    },
    {
      company_name: 'SQUARE & COMPASS AUCTIONEERS LTD',
      person_name: 'Cameron Baird',
      type: 'Luxury Furniture, Luxury Home Decor, Art & Antiques',
      website_context: 'Online Antiques, Collectibles, Jewellery.'
    },
    {
      company_name: 'MAYFAIR SUPERCAR SHOWROOM LTD',
      person_name: 'Oliver',
      sic_codes: '45111',
      website_url: 'https://mayfairsupercars.co.uk',
      website_context: 'Pre-owned supercars and luxury vehicles.'
    }
  ];

  for (const company of productSamples) {
    const sig = extractSiteSignals(company);
    assert.equal(sig.isProductBusiness, true);

    const email = getMockEmail(company);
    const bodyWithoutSig = email.body.split('\n\nBest regards,')[0];
    const wordCount = bodyWithoutSig.trim().split(/\s+/).length;

    assert.match(bodyWithoutSig, /AI\s+(?:marketing|walkaround|product)\s+(?:videos|Reels)/i, `${company.company_name} missing AI marketing video pitch`);
    assert.match(bodyWithoutSig, /Instagram, Facebook, and TikTok/i, `${company.company_name} missing IG/FB/TikTok`);
    assert.match(bodyWithoutSig, /WhatsApp/i, `${company.company_name} should keep WhatsApp alongside`);
    assert.ok(wordCount <= 125, `${company.company_name} word count (${wordCount}) must stay <= 125 words`);

    const fullText = `${email.subject} ${email.body}`.toLowerCase();
    for (const spamWord of FORBIDDEN_SPAM_WORDS) {
      const regex = new RegExp(`\\b${spamWord}\\b`, 'i');
      assert.equal(regex.test(fullText), false, `Triggered spam word "${spamWord}" on ${company.company_name}`);
    }
  }
});

test('Unit 5.103: Follow-up Touch 2 & Touch 3 retain IG/FB/TikTok AI product video offer and PDF asset showcases it', () => {
  const touch2 = generateFollowUpEmail({
    company_name: 'ASHER & ASHLEY APPAREL LTD',
    person_name: 'Zeeshan',
    sent_to: 'asherapparelcompany@gmail.com',
    due_touch: 2,
    followup_number: 1,
    in_reply_to: '<orig_asher>',
    lead_record: { sic_codes: '47710', website_context: 'Online apparel store selling hoodies and joggers' }
  });
  assert.match(touch2.freshText, /Instagram, Facebook, and TikTok/i);
  assert.match(touch2.freshText, /AI product marketing video/i);

  const touch3 = generateFollowUpEmail({
    company_name: 'ASHER & ASHLEY APPAREL LTD',
    person_name: 'Zeeshan',
    sent_to: 'asherapparelcompany@gmail.com',
    due_touch: 3,
    followup_number: 2,
    in_reply_to: '<fup1_asher>',
    lead_record: { sic_codes: '47710', website_context: 'Online apparel store selling hoodies and joggers' }
  });
  assert.match(touch3.freshText, /Instagram, Facebook, and TikTok/i);

  const pdfText = fs.readFileSync(path.join(process.cwd(), 'assets', 'devcenter-example.pdf'), 'utf8');
  assert.ok(pdfText.startsWith('%PDF-1.4'));
  assert.match(pdfText, /Hands-Off AI Social Video & Auto-Posting/i);
  assert.match(pdfText, /Instagram, Facebook & TikTok/i);
  assert.ok(pdfText.includes('https://nahidbuilds.cloud'));
});

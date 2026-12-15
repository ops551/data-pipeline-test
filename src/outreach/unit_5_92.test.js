'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  resolveRecipientGreetingName,
  formatCleanCompanyName,
  classifySector,
  extractSiteSignals,
  getMockEmail,
  buildPrompt
} = require('./ai');
const { getFollowUpAttachments, runFollowUpPipeline } = require('./followup');

test('Unit 5.92: resolveRecipientGreetingName never turns shop@, cs@, or bookings@ into first names', () => {
  assert.equal(resolveRecipientGreetingName({ company_name: 'Grove Gallery Ltd', email: 'shop@grovegallery.com' }), '');
  assert.equal(resolveRecipientGreetingName({ company_name: 'Blackbird Jewellery Ltd', email: 'cs@blackbirdjewellery.com' }), '');
  assert.equal(resolveRecipientGreetingName({ company_name: 'Studio Example Ltd', email: 'bookings@studio.co.uk' }), '');

  // When director name IS present on shop@, uses director first name; without director falls back cleanly to company name
  const withDirector = getMockEmail({
    company_name: 'GROVE GALLERY (SHOREDITCH) LTD',
    person_name: 'Stacey William Dawes',
    sent_to: 'shop@grovegallery.com'
  });
  assert.ok(!withDirector.body.includes('Hey Shop,'), 'Must never greet shop@ as Hey Shop,');
  assert.ok(withDirector.body.startsWith('Hey Stacey,'));

  const noDirector = getMockEmail({
    company_name: 'GROVE GALLERY (SHOREDITCH) LTD',
    sent_to: 'shop@grovegallery.com'
  });
  assert.ok(!noDirector.body.includes('Hey Shop,'));
  assert.ok(noDirector.body.startsWith('Hey Grove Gallery (Shoreditch),'));
});

test('Unit 5.92: formatCleanCompanyName preserves 2-letter consonant brand initials like JB', () => {
  assert.equal(formatCleanCompanyName('JB JEWELLERY LONDON LIMITED'), 'JB Jewellery London');
  assert.equal(formatCleanCompanyName('JS MOTORS UK LTD'), 'JS Motors UK');
  assert.equal(formatCleanCompanyName('LUXE DIAMONDS LTD'), 'Luxe Diamonds');
});

test('Unit 5.92: Auctioneers and fine jewellers never receive mismatched timepiece pitch or "around that."', () => {
  const auctioneer = {
    company_name: 'SQUARE & COMPASS AUCTIONEERS LTD',
    person_name: 'Cameron Baird',
    sent_to: 'cameron.baird@squareandcompass.uk',
    type: 'Luxury Furniture, Luxury Home Decor, Art & Antiques',
    website_context: 'Page title: Square And Compass Auctioneers | Online Antiques, Collectibles, Furniture & more Meta description: Jewellery, Antiques, Collectibles'
  };
  assert.equal(classifySector(auctioneer), 'ecommerce');
  const auctionMock = getMockEmail(auctioneer);
  assert.ok(!auctionMock.body.includes('timepiece'), 'Auctioneer must not receive timepiece pitch');
  assert.ok(!auctionMock.body.includes('around that'), 'Must not contain awkward "around that." suffix');

  const jeweller = {
    company_name: 'JB JEWELLERY LONDON LIMITED',
    person_name: 'Bradley James Tompkins',
    sent_to: 'bradley@jbjewellerylondon.com',
    type: 'Luxury Watches, Fine Jewellery, Diamonds, Gold & Silver Bullion',
    website_context: 'Page title: Get In Touch - JB JEWELLERY LONDON Visible homepage text: bespoke engagement rings lab-grown diamonds Hatton Garden appointment only'
  };
  const jewellerMock = getMockEmail(jeweller);
  assert.ok(jewellerMock.subject.startsWith('JB Jewellery London'), `Unexpected subject: ${jewellerMock.subject}`);
  assert.ok(jewellerMock.body.includes('bespoke jewellery'), 'Fine jeweller must get bespoke jewellery copy');
  assert.ok(!jewellerMock.body.includes('timepiece enquiries'), 'Fine jeweller without watches must not get timepiece enquiries');
  assert.ok(!jewellerMock.body.includes('around that'));
});

test('Unit 5.92: extractSiteSignals detects US locale and zero-form booking gaps and injects into buildPrompt', () => {
  const company = {
    company_name: 'BLACKBIRD JEWELLERY LTD',
    website_url: 'https://blackbirdjewellery.com/en-us/pages/contact',
    website_context: 'Page title: Customer Service | Blackbird Jewellery Homepage forms: 0 Visible homepage text: United States (USD $) Free shipping on UK orders'
  };
  const signals = extractSiteSignals(company);
  assert.equal(signals.hasUsLocaleOnUk, true);
  assert.equal(signals.hasZeroForms, true);
  assert.ok(signals.observations.length >= 1);

  const prompt = buildPrompt(company);
  assert.ok(prompt.includes('Observed Site Signals'), 'Prompt must inject structured website observations');
  assert.ok(prompt.includes('"around that"'), 'Prompt must explicitly ban "around that"');
});

test('Unit 5.92: PORTFOLIO_URL="" omits free Render URL from signature when configured', () => {
  const prev = process.env.PORTFOLIO_URL;
  process.env.PORTFOLIO_URL = '';
  try {
    const email = getMockEmail({ company_name: 'Apex Autos Ltd', person_name: 'Alex' });
    assert.equal(email.body.includes('nahid-yf63.onrender.com'), false, 'Should omit Render link when PORTFOLIO_URL=""');
  } finally {
    if (prev === undefined) delete process.env.PORTFOLIO_URL;
    else process.env.PORTFOLIO_URL = prev;
  }
});

test('Unit 5.92: DevCenter 1-page PDF asset exists and attaches cleanly to Touch 2 follow-ups when configured', async () => {
  const pdfPath = path.join(process.cwd(), 'assets', 'devcenter-example.pdf');
  assert.equal(fs.existsSync(pdfPath), true, 'assets/devcenter-example.pdf must exist');
  const buf = fs.readFileSync(pdfPath);
  assert.ok(buf.subarray(0, 8).toString('utf8').startsWith('%PDF-1.'), 'Asset must be valid PDF header');

  const touch2Attachments = getFollowUpAttachments({ due_touch: 2 }, {}, { FOLLOWUP_ATTACHMENT_PATH: 'assets/devcenter-example.pdf' });
  assert.equal(touch2Attachments.length, 1);
  assert.equal(touch2Attachments[0].filename, 'devcenter-example.pdf');

  const touch3Attachments = getFollowUpAttachments({ due_touch: 3 }, {}, { FOLLOWUP_ATTACHMENT_PATH: 'assets/devcenter-example.pdf' });
  assert.equal(touch3Attachments, undefined, 'Touch 3 breakup should not attach PDF');

  // Verify runFollowUpPipeline forwards attachment to sendEmail on Touch 2
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-5-92-'));
  const sentLeadsPath = path.join(tmpDir, 'sent_leads.csv');
  const followUpsPath = path.join(tmpDir, 'follow_ups.csv');
  fs.writeFileSync(
    sentLeadsPath,
    'company_number,company_name,date_of_creation,type,emails,phones,whatsapp_candidate,status,sources,website_url,website_context,person_name,job_title,contact_type,email_source_url,role_source_url,pattern_detected,pattern_sample_count,pattern_confidence,verification_status,fallback_used,sent_at,sent_to,message_id,sic_codes\n' +
    '16300036,"JB JEWELLERY LONDON LIMITED",2025-03-07,"watch_showroom",bradley@jbjewellerylondon.com,,no,sent,officers_api,https://jbjewellerylondon.com,,Bradley Tompkins,director,person,,,,,,exact_match,no,2026-12-10T10:00:00.000Z,bradley@jbjewellerylondon.com,<orig_jb>,47770\n'
  );
  fs.writeFileSync(followUpsPath, 'company_number,sent_to,followup_number,sent_at,message_id,in_reply_to,sender_account,status\n');

  const capturedMails = [];
  try {
    const res = await runFollowUpPipeline(
      {
        now: new Date('2026-12-15T12:00:00.000Z'),
        limit: 1,
        delayMs: 0,
        sentLeadsPath,
        followUpsPath,
        skipBounceSync: true,
        checkRemoteDuplicates: false,
        attachmentPath: 'assets/devcenter-example.pdf',
        env: {
          FOLLOWUP_RESEND_API_KEY: 're_test_key',
          FOLLOWUP_EMAIL_FROM: 'Nahid <founder@engineers.nahidbuilds.cloud>'
        }
      },
      {
        logger: { log: () => {}, warn: () => {}, error: () => {} },
        sendEmail: async (mail) => {
          capturedMails.push(mail);
          return { messageId: '<fup_92>' };
        }
      }
    );

    assert.equal(res.sent, 1);
    assert.equal(capturedMails.length, 1);
    assert.equal(capturedMails[0].attachments.length, 1);
    assert.equal(capturedMails[0].attachments[0].filename, 'devcenter-example.pdf');
    assert.ok(capturedMails[0].text.includes('Quick follow-up on my note earlier—we are DevCenter, a dev agency.'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

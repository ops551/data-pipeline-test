'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { buildSignature, getMockEmail } = require('./ai');
const { stripExternalLinks } = require('./email');
const { generateFollowUpEmail } = require('./followup');

test('Unit 5.97: PORTFOLIO_URL=https://nahidbuilds.cloud outputs and preserves custom domain across outreach and followups', () => {
  const prev = process.env.PORTFOLIO_URL;
  process.env.PORTFOLIO_URL = 'https://nahidbuilds.cloud';
  try {
    const sig = buildSignature();
    assert.ok(sig.includes('Portfolio: https://nahidbuilds.cloud'));

    const mock = getMockEmail({ company_name: 'JB JEWELLERY LONDON LIMITED', person_name: 'Bradley' });
    assert.ok(mock.body.includes('Portfolio: https://nahidbuilds.cloud'));
    assert.equal(mock.body.includes('nahid-yf63.onrender.com'), false);

    const stripped = stripExternalLinks(mock.body);
    assert.ok(stripped.includes('Portfolio: https://nahidbuilds.cloud'), 'stripExternalLinks must whitelist nahidbuilds.cloud');

    const fup = generateFollowUpEmail({
      company_name: 'JB JEWELLERY LONDON LIMITED',
      person_name: 'Bradley',
      sent_to: 'bradley@jbjewellerylondon.com',
      due_touch: 2,
      followup_number: 1,
      in_reply_to: '<orig_jb>'
    });
    assert.ok(fup.freshText.includes('Portfolio: https://nahidbuilds.cloud'));
    assert.equal(fup.freshText.includes('nahid-yf63.onrender.com'), false);
  } finally {
    if (prev === undefined) delete process.env.PORTFOLIO_URL;
    else process.env.PORTFOLIO_URL = prev;
  }
});

test('Unit 5.97: outreach.yml and followup.yml both configure PORTFOLIO_URL=https://nahidbuilds.cloud', () => {
  const outreachYml = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/outreach.yml'), 'utf8');
  const followupYml = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/followup.yml'), 'utf8');

  assert.match(outreachYml, /PORTFOLIO_URL:\s*"https:\/\/nahidbuilds\.cloud"/);
  assert.match(followupYml, /PORTFOLIO_URL:\s*"https:\/\/nahidbuilds\.cloud"/);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { syncBouncesFromImap, checkResendDomainsHealth } = require('./bounceSync');

test('Unit 5.94: syncBouncesFromImap cleanly skips Resend SMTP credentials without failing Gmail IMAP login', async () => {
  const logs = [];
  const res1 = await syncBouncesFromImap({
    user: 'resend',
    pass: 're_live_12345',
    logger: { log: (m) => logs.push(m), warn: (m) => logs.push(m) }
  });
  assert.equal(res1.success, true);
  assert.equal(res1.skipped, true);
  assert.equal(res1.reason, 'non_imap_credentials');
  assert.ok(logs.some(l => l.includes('non_imap_credentials')));

  // Any re_ API key even with custom user is also detected cleanly
  const res2 = await syncBouncesFromImap({
    user: 'partners@usasocialhubofficial.com',
    pass: 're_anotherKey_99',
    logger: { log: () => {}, warn: () => {} }
  });
  assert.equal(res2.skipped, true);
  assert.equal(res2.reason, 'non_imap_credentials');
});

test('Unit 5.94: checkResendDomainsHealth identifies verified vs partially_failed domains and handles errors gracefully', async () => {
  const warnings = [];
  const healthyRes = await checkResendDomainsHealth(
    {
      env: { FOLLOWUP_RESEND_API_KEY: 're_test_key' },
      logger: { log: () => {}, warn: (m) => warnings.push(m) }
    },
    {
      fetchResendDomains: async () => [
        { name: 'engineers.nahidbuilds.cloud', status: 'verified', open_tracking: true, click_tracking: true }
      ]
    }
  );
  assert.equal(healthyRes.healthy, true);
  assert.equal(healthyRes.warnings.length, 0);
  assert.equal(healthyRes.domains[0].status, 'verified');

  const degradedRes = await checkResendDomainsHealth(
    {
      env: { FOLLOWUP_RESEND_API_KEY: 're_test_key' },
      logger: { log: () => {}, warn: (m) => warnings.push(m) }
    },
    {
      fetchResendDomains: async () => [
        { name: 'engineers.nahidbuilds.cloud', status: 'partially_failed', open_tracking: true, click_tracking: true }
      ]
    }
  );
  assert.equal(degradedRes.healthy, false);
  assert.equal(degradedRes.warnings.length, 1);
  assert.ok(warnings.some(w => w.includes('partially_failed')));

  // Network error must never crash
  const errRes = await checkResendDomainsHealth(
    {
      env: { FOLLOWUP_RESEND_API_KEY: 're_test_key' },
      logger: { log: () => {}, warn: (m) => warnings.push(m) }
    },
    {
      fetchResendDomains: async () => { throw new Error('network timeout'); }
    }
  );
  assert.equal(errRes.healthy, true);
  assert.ok(warnings.some(w => w.includes('network timeout')));
});

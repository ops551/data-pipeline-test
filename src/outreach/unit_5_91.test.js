'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  hasRemoteFollowUpSince,
  fetchRecentRemoteFollowUps,
  getEligibleFollowUps,
  runFollowUpPipeline
} = require('./followup');

function createTmpCsvEnv(sentRows = [], followUpRows = []) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-5-91-'));
  const sentLeadsPath = path.join(tmpDir, 'sent_leads.csv');
  const followUpsPath = path.join(tmpDir, 'follow_ups.csv');

  const sentHeader = 'company_number,company_name,date_of_creation,type,emails,phones,whatsapp_candidate,status,sources,website_url,website_context,person_name,job_title,contact_type,email_source_url,role_source_url,pattern_detected,pattern_sample_count,pattern_confidence,verification_status,fallback_used,sent_at,sent_to,message_id,sic_codes\n';
  const sentBody = sentRows.map(r => [
    r.company_number,
    `"${r.company_name || 'Test Luxury Ltd'}"`,
    r.date_of_creation || '2025-03-01',
    `"${r.type || 'car_showroom'}"`,
    r.sent_to,
    '',
    'no',
    r.status || 'sent',
    'officers_api',
    'https://example.co.uk',
    '',
    r.person_name || 'Alex Smith',
    'director',
    'person',
    '',
    '',
    '',
    '',
    '',
    'exact_match',
    'no',
    r.sent_at,
    r.sent_to,
    r.message_id,
    r.sic_codes || '45111'
  ].join(',')).join('\n');
  fs.writeFileSync(sentLeadsPath, sentHeader + (sentBody ? sentBody + '\n' : ''), 'utf8');

  const fupHeader = 'company_number,sent_to,followup_number,sent_at,message_id,in_reply_to,sender_account,status\n';
  const fupBody = followUpRows.map(f => [
    f.company_number,
    f.sent_to,
    f.followup_number,
    f.sent_at,
    f.message_id || '<fup_1>',
    f.in_reply_to || '<orig_1>',
    f.sender_account || 'Nahid <founder@engineers.nahidbuilds.cloud>',
    f.status || 'sent'
  ].join(',')).join('\n');
  fs.writeFileSync(followUpsPath, fupHeader + (fupBody ? fupBody + '\n' : ''), 'utf8');

  return { tmpDir, sentLeadsPath, followUpsPath };
}

test('Unit 5.91: followup.yml stages both follow_ups.csv and sent_leads.csv and fails loudly on push failure', () => {
  const workflowPath = path.join(process.cwd(), '.github', 'workflows', 'followup.yml');
  const yml = fs.readFileSync(workflowPath, 'utf8');

  assert.match(yml, /git status --porcelain follow_ups\.csv sent_leads\.csv/);
  assert.match(yml, /git add follow_ups\.csv sent_leads\.csv/);
  assert.match(yml, /exit 1/);
});

test('Unit 5.91: hasRemoteFollowUpSince matches Re: follow-ups after touch1 while ignoring cold non-Re emails', () => {
  const now = new Date('2026-12-15T12:00:00.000Z');
  const touch1 = new Date('2026-12-11T10:00:00.000Z');
  const map = new Map([
    ['info@goldenstar.org.uk', [{ sentAtMs: now.getTime() - 3600 * 1000, subject: 'Re: Quick question - Golden Star' }]],
    ['cold@fresh.co.uk', [{ sentAtMs: now.getTime() - 1000, subject: 'Fresh Co - quick idea' }]]
  ]);

  assert.equal(hasRemoteFollowUpSince(map, 'INFO@goldenstar.org.uk', touch1), true);
  assert.equal(hasRemoteFollowUpSince(map, 'cold@fresh.co.uk', touch1), false);
});

test('Unit 5.91: getEligibleFollowUps skips leads already sent in Resend API and advances limit=1 to next clean lead', () => {
  const now = new Date('2026-12-15T12:00:00.000Z');
  const { tmpDir, sentLeadsPath, followUpsPath } = createTmpCsvEnv([
    {
      company_number: '16424153',
      company_name: 'GOLDEN STAR INTERNATIONAL LTD',
      sent_to: 'info@goldenstar.org.uk',
      sent_at: '2026-12-11T10:00:00.000Z',
      message_id: '<orig_golden>'
    },
    {
      company_number: '16429999',
      company_name: 'NEXT CLEAN MOTORS LTD',
      sent_to: 'alex@nextcleanmotors.co.uk',
      sent_at: '2026-12-11T09:00:00.000Z',
      message_id: '<orig_next>'
    }
  ]);

  try {
    const remoteMap = new Map([
      ['info@goldenstar.org.uk', [{ sentAtMs: new Date('2026-12-15T08:17:00.000Z').getTime(), subject: 'Re: Quick question - Golden Star International' }]]
    ]);

    const res = getEligibleFollowUps(sentLeadsPath, followUpsPath, {
      now,
      limit: 1,
      filterNonTargetSics: false,
      remoteFollowUpsByRecipient: remoteMap
    });

    assert.equal(res.remoteDedupSkippedCount, 1);
    assert.equal(res.eligible.length, 1);
    assert.equal(res.eligible[0].sent_to, 'alex@nextcleanmotors.co.uk');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Unit 5.91: Touch 3 stays eligible if remote Re: was Touch 2, and is skipped if remote Re: happened after Touch 2', () => {
  const now = new Date('2026-12-15T12:00:00.000Z');
  const { tmpDir, sentLeadsPath, followUpsPath } = createTmpCsvEnv(
    [
      {
        company_number: '10000001',
        company_name: 'READY TOUCH THREE LTD',
        sent_to: 'owner@ready3.co.uk',
        sent_at: '2026-12-07T10:00:00.000Z',
        message_id: '<orig_r3>'
      },
      {
        company_number: '10000002',
        company_name: 'DUP TOUCH THREE LTD',
        sent_to: 'owner@dup3.co.uk',
        sent_at: '2026-12-07T09:00:00.000Z',
        message_id: '<orig_d3>'
      }
    ],
    [
      {
        company_number: '10000001',
        sent_to: 'owner@ready3.co.uk',
        followup_number: 1,
        sent_at: '2026-12-10T10:00:00.000Z'
      },
      {
        company_number: '10000002',
        sent_to: 'owner@dup3.co.uk',
        followup_number: 1,
        sent_at: '2026-12-10T09:00:00.000Z'
      }
    ]
  );

  try {
    const remoteMap = new Map([
      // Touch 2 recorded at 2026-12-10T10:00:00Z -> remote Re at 10:00Z must NOT block Touch 3
      ['owner@ready3.co.uk', [{ sentAtMs: new Date('2026-12-10T10:00:00.000Z').getTime() - 120000, subject: 'Re: Quick question - Ready Touch Three' }]],
      // Touch 3 sent today at 11:00Z (after Touch 2) -> MUST block duplicate Touch 3
      ['owner@dup3.co.uk', [{ sentAtMs: new Date('2026-12-15T11:00:00.000Z').getTime(), subject: 'Re: Quick question - Dup Touch Three' }]]
    ]);

    const res = getEligibleFollowUps(sentLeadsPath, followUpsPath, {
      now,
      limit: 10,
      filterNonTargetSics: false,
      remoteFollowUpsByRecipient: remoteMap
    });

    assert.equal(res.remoteDedupSkippedCount, 1);
    assert.equal(res.eligible.length, 1);
    assert.equal(res.eligible[0].sent_to, 'owner@ready3.co.uk');
    assert.equal(res.eligible[0].due_touch, 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Unit 5.91: runFollowUpPipeline uses fetchResendEmails deduplication and survives remote API warnings gracefully', async () => {
  const now = new Date('2026-12-15T12:00:00.000Z');
  const { tmpDir, sentLeadsPath, followUpsPath } = createTmpCsvEnv([
    {
      company_number: '16424153',
      company_name: 'GOLDEN STAR INTERNATIONAL LTD',
      sent_to: 'info@goldenstar.org.uk',
      sent_at: '2026-12-11T10:00:00.000Z',
      message_id: '<orig_golden>'
    },
    {
      company_number: '16428888',
      company_name: 'CLEAN SHOWROOM UK LTD',
      sent_to: 'founder@cleanshowroom.co.uk',
      sent_at: '2026-12-11T08:00:00.000Z',
      message_id: '<orig_clean>'
    }
  ]);

  const sentToList = [];
  const logs = [];
  try {
    const res = await runFollowUpPipeline(
      {
        now,
        limit: 1,
        delayMs: 0,
        sentLeadsPath,
        followUpsPath,
        skipBounceSync: true,
        filterNonTargetSics: false,
        env: {
          FOLLOWUP_RESEND_API_KEY: 're_test_key_123',
          FOLLOWUP_EMAIL_FROM: 'Nahid <founder@engineers.nahidbuilds.cloud>'
        }
      },
      {
        logger: {
          log: (m) => logs.push(m),
          warn: (m) => logs.push(m),
          error: (m) => logs.push(m)
        },
        fetchResendEmails: async () => [
          { id: 'em_1', to: ['info@goldenstar.org.uk'], subject: 'Re: Quick question - Golden Star', created_at: '2026-12-15T11:30:00.000Z' }
        ],
        sendEmail: async (mail) => {
          sentToList.push(mail.to);
          return { messageId: '<new_fup_msg>' };
        }
      }
    );

    assert.equal(res.sent, 1);
    assert.deepEqual(sentToList, ['founder@cleanshowroom.co.uk']);
    assert.ok(logs.some(l => l.includes('already followed up in Resend API')));

    // Graceful failure test when Resend API errors
    const map = await fetchRecentRemoteFollowUps(
      [{ host: 'smtp.resend.com', pass: 're_test_key_123' }],
      {},
      {
        logger: { warn: (m) => logs.push(m) },
        fetchResendEmails: async () => { throw new Error('502 Bad Gateway'); }
      }
    );
    assert.equal(map.size, 0);
    assert.ok(logs.some(l => l.includes('Remote Resend dedup check warning: 502 Bad Gateway')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

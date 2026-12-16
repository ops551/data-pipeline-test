const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runOutreachPipeline } = require('./index');

test('Unit 5.100: skips and removes lead if recipient already received initial email in Resend API', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit100-resend-'));
  const leadsPath = path.join(tmpDir, 'leads.csv');
  const sentLeadsPath = path.join(tmpDir, 'sent_leads.csv');

  fs.writeFileSync(
    leadsPath,
    [
      'company_number,company_name,date_of_creation,type,emails,phones,whatsapp_candidate,status,sources,website_url,website_context,person_name,job_title,contact_type,email_source_url,role_source_url,pattern_detected,pattern_sample_count,pattern_confidence,verification_status,fallback_used',
      '17574938,FASHIONRAS LTD,2026-11-11,Fashion,info@fashionras.com,,no,lead,web_scrape,https://fashionras.com/,Luxury fashion clothing,Kevin Harris,Director,person_fallback,,,,,,exact_match,yes',
      '17579999,FRESH WATCHES LTD,2026-11-11,Luxury Watches,hello@freshwatches.co.uk,,no,lead,web_scrape,https://freshwatches.co.uk/,Luxury watches showroom,Alex Reed,Director,person_fallback,,,,,,exact_match,yes'
    ].join('\n'),
    'utf8'
  );

  const sentTo = [];
  const res = await runOutreachPipeline(
    {
      leadsPath,
      sentLeadsPath,
      skipVerify: true,
      delay: 0,
      resendApiKey: 're_unit100_test',
      aiMock: true
    },
    {
      fetchResendEmails: async () => [
        {
          id: 'email_1',
          to: ['info@fashionras.com'],
          subject: 'Fashionras - quick idea',
          created_at: new Date().toISOString()
        },
        {
          id: 'email_2',
          to: ['hello@freshwatches.co.uk'],
          subject: 'Re: Fresh Watches - quick idea',
          created_at: new Date().toISOString()
        }
      ],
      classifyLuxuryWebsiteWithAi: async () => ({ qualified: true, category: 'Luxury Fashion', reason: 'Valid' }),
      sendEmail: async (mailOptions) => {
        sentTo.push(mailOptions.to);
        return { messageId: `<msg-${sentTo.length}@test>` };
      }
    }
  );

  assert.deepEqual(sentTo, ['hello@freshwatches.co.uk']);
  assert.equal(res.sent, 1);

  const remainingLeads = fs.readFileSync(leadsPath, 'utf8');
  assert.equal(remainingLeads.includes('17574938'), false, 'Duplicate Resend lead must be purged from leads.csv');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Unit 5.100: skips duplicate email in sent_leads.csv even when getPendingLeads is mocked', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit100-csv-'));
  const leadsPath = path.join(tmpDir, 'leads.csv');
  const sentLeadsPath = path.join(tmpDir, 'sent_leads.csv');

  fs.writeFileSync(
    leadsPath,
    'company_number,company_name,emails,verification_status\n17574938,FASHIONRAS LTD,info@fashionras.com,exact_match\n',
    'utf8'
  );
  fs.writeFileSync(
    sentLeadsPath,
    'company_number,company_name,emails,sent_to,sent_at,message_id\n17574938,FASHIONRAS LTD,info@fashionras.com,info@fashionras.com,2026-12-15T19:31:50.311Z,<1@test>\n',
    'utf8'
  );

  const sentTo = [];
  const res = await runOutreachPipeline(
    {
      leadsPath,
      sentLeadsPath,
      skipVerify: true,
      delay: 0,
      checkRemoteDuplicates: false,
      aiMock: true
    },
    {
      getPendingLeads: () => [
        {
          company_number: '17574938',
          company_name: 'FASHIONRAS LTD',
          emails: 'info@fashionras.com',
          verification_status: 'exact_match',
          type: 'Luxury Fashion'
        }
      ],
      sendEmail: async (mailOptions) => {
        sentTo.push(mailOptions.to);
        return { messageId: '<should-not-send@test>' };
      }
    }
  );

  assert.deepEqual(sentTo, []);
  assert.equal(res.sent, 0);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

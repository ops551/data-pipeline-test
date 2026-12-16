const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const { ensureSignature, formatHtmlContent, sendEmail } = require('./email');
const { buildSignature } = require('./ai');

test('Unit 5.99: ensureSignature is idempotent for nahidbuilds.cloud and custom PORTFOLIO_URL', () => {
  const prev = process.env.PORTFOLIO_URL;
  process.env.PORTFOLIO_URL = 'https://nahidbuilds.cloud';
  try {
    const body = 'Hey Chloe,\n\nWe are DevCenter.\n\n' + buildSignature();
    const once = ensureSignature(body);
    const twice = ensureSignature(once);
    const html = formatHtmlContent(twice);

    assert.equal((once.match(/Best regards,/g) || []).length, 1);
    assert.equal((twice.match(/Best regards,/g) || []).length, 1);
    assert.equal((html.match(/Best regards,/g) || []).length, 1);
    assert.equal((html.match(/nahidbuilds\.cloud/g) || []).length, 1);
  } finally {
    if (prev === undefined) delete process.env.PORTFOLIO_URL;
    else process.env.PORTFOLIO_URL = prev;
  }
});

test('Unit 5.99: ensureSignature does not duplicate when PORTFOLIO_URL="" leaves role-only signature', () => {
  const prev = process.env.PORTFOLIO_URL;
  process.env.PORTFOLIO_URL = '';
  try {
    const body = 'Hey John,\n\nQuick note.\n\n' + buildSignature();
    const once = ensureSignature(body);
    const html = formatHtmlContent(once);

    assert.equal((once.match(/Best regards,/g) || []).length, 1);
    assert.equal((html.match(/Best regards,/g) || []).length, 1);
  } finally {
    if (prev === undefined) delete process.env.PORTFOLIO_URL;
    else process.env.PORTFOLIO_URL = prev;
  }
});

test('Unit 5.99: sendEmail sends exactly one signature in both text and html with PORTFOLIO_URL=https://nahidbuilds.cloud', async () => {
  const prev = process.env.PORTFOLIO_URL;
  process.env.PORTFOLIO_URL = 'https://nahidbuilds.cloud';
  try {
    const sentPayloads = [];
    const transporter = {
      sendMail: async (payload) => {
        sentPayloads.push(payload);
        return { messageId: '<unit-99@test>' };
      }
    };

    const bodyWithSig = 'Hey Chloe,\n\nQuick idea.\n\n' + buildSignature();
    await sendEmail(
      {
        to: 'chloe@example.co.uk',
        subject: 'Revives London - quick idea',
        text: bodyWithSig,
        enableHtml: true
      },
      {
        transporter,
        env: {
          SMTP_HOST: 'smtp.resend.com',
          SMTP_PORT: '465',
          SMTP_USER: 'resend',
          SMTP_PASS: 're_test',
          EMAIL_FROM: 'Nahid <hello@nahidbuilds.cloud>',
          PORTFOLIO_URL: 'https://nahidbuilds.cloud'
        }
      }
    );

    assert.equal(sentPayloads.length, 1);
    assert.equal((sentPayloads[0].text.match(/Best regards,/g) || []).length, 1);
    assert.equal((sentPayloads[0].html.match(/Best regards,/g) || []).length, 1);
    assert.equal((sentPayloads[0].html.match(/https:\/\/nahidbuilds\.cloud/g) || []).length, 1);
  } finally {
    if (prev === undefined) delete process.env.PORTFOLIO_URL;
    else process.env.PORTFOLIO_URL = prev;
  }
});

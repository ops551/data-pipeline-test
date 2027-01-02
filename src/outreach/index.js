require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const path = require('node:path');
const { parseCSV: defaultParseCSV } = require('../enrich/csvParser');
const {
  getPendingLeads: defaultGetPendingLeads,
  moveLeadToSent: defaultMoveLeadToSent,
  purgeSentFromLeads: defaultPurgeSentFromLeads,
  removeLead: defaultRemoveLead,
  readSentRecipients: defaultReadSentRecipients,
  DEFAULT_LEADS_PATH,
  DEFAULT_SENT_LEADS_PATH
} = require('./csv');
const {
  getResendApiKeys,
  defaultFetchResendEmails
} = require('./bounceSync');
const {
  generateEmail: defaultGenerateEmail,
  buildSignature,
  DEFAULT_SIGNATURE,
  formatCleanCompanyName
} = require('./ai');
const {
  sendEmail: defaultSendEmail,
  verifyConnection: defaultVerifyConnection,
  normalizeRecipient,
  isSmtpQuotaExceeded: defaultIsSmtpQuotaExceeded
} = require('./email');
const { isValidEmailAddress: defaultIsValidEmailAddress } = require('../emailAddress');
const {
  isTargetSic: defaultIsTargetSic,
  isDisqualifiedCompany: defaultIsDisqualifiedCompany,
  isDisqualifiedWebsiteContext: defaultIsDisqualifiedWebsiteContext
} = require('../enrich/sic');
const { classifyLuxuryWebsiteWithAi: defaultClassifyLuxuryWebsiteWithAi } = require('../enrich/aiClassifier');

const DEFAULT_SIGNATURE_STRING = [
  'Best regards,',
  'Nahid',
  'Co-Founder, DevCenter | Software & AI Automation',
  'Portfolio: https://nahid-yf63.onrender.com/'
].join('\n');

const TRUSTED_DELIVERABILITY_STATUSES = new Set([
  'quickemailverification',
  'sniffmail',
  'reoon',
  'zerobounce',
  'verifalia',
  'exact_match'
]);

/**
 * Fetches recipient emails that already received an initial (non-follow-up)
 * outreach message in Resend to prevent duplicate sends across concurrent runs.
 */
async function fetchRecentInitialResendRecipients(env = process.env, deps = {}, options = {}) {
  const logger = deps.logger || options.logger || console;
  const fetchFn = deps.fetchResendEmails || defaultFetchResendEmails;
  const keys = getResendApiKeys(options, env) || [];
  const recipients = new Set();

  for (const key of keys) {
    try {
      const list = await fetchFn(key, options);
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const subject = String((item && item.subject) || '').trim();
        if (!subject || /^re:\s*/i.test(subject) || /\[Alert\]|\[Spam Block\]|Quota Exhausted/i.test(subject)) {
          continue;
        }
        const toList = Array.isArray(item.to) ? item.to : [item.to];
        for (const rawTo of toList) {
          const clean = String(rawTo || '').trim().toLowerCase();
          if (clean && clean.includes('@')) {
            recipients.add(clean);
          }
        }
      }
    } catch (err) {
      logger.warn(`[Outreach] Remote Resend dedup check warning: ${err.message}`);
    }
  }

  return recipients;
}

function parseCliArgs(argv = process.argv.slice(2)) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--dry-run' || arg === '-d' || arg === '--dry-run=true') {
      options.dryRun = true;
    } else if (arg === '--dry-run=false') {
      options.dryRun = false;
    } else if (arg === '--mock' || arg === '-m' || arg === '--mock=true') {
      options.mock = true;
    } else if (arg === '--mock=false') {
      options.mock = false;
    } else if (arg.startsWith('--limit=')) {
      options.limit = parseInt(arg.slice(8), 10);
    } else if (arg === '--limit' || arg === '-l') {
      options.limit = parseInt(argv[++i], 10);
    } else if (arg.startsWith('-l=')) {
      options.limit = parseInt(arg.slice(3), 10);
    } else if (arg.startsWith('--delay=')) {
      options.delay = parseInt(arg.slice(8), 10);
    } else if (arg === '--delay') {
      options.delay = parseInt(argv[++i], 10);
    } else if (arg.startsWith('--test-email=')) {
      options.testEmail = arg.slice(13);
    } else if (arg === '--test-email' || arg === '-t') {
      options.testEmail = argv[++i];
    } else if (arg.startsWith('-t=')) {
      options.testEmail = arg.slice(3);
    } else if (arg.startsWith('--leads-path=')) {
      options.leadsPath = arg.slice(13);
    } else if (arg === '--leads-path') {
      options.leadsPath = argv[++i];
    } else if (arg.startsWith('--sent-leads-path=')) {
      options.sentLeadsPath = arg.slice(18);
    } else if (arg === '--sent-leads-path') {
      options.sentLeadsPath = argv[++i];
    } else if (arg.startsWith('--companies-path=')) {
      options.companiesPath = arg.slice(17);
    } else if (arg === '--companies-path') {
      options.companiesPath = argv[++i];
    }
  }
  return options;
}

function printHelp() {
  console.log(`
Recent UK Companies - Automated Outreach Pipeline

Usage:
  npm run outreach -- [options]
  node src/outreach/index.js [options]

Options:
  -l, --limit <n>            Cap total number of leads to process
  -d, --dry-run              Preview AI generation without sending emails or modifying CSVs
      --delay <ms>           Delay in ms between consecutive emails (default: 1000)
  -t, --test-email <addr>    Send all emails to specified test address instead of lead emails
  -m, --mock                 Run nodemailer with mock JSON transport (offline)
      --leads-path <path>    Path to leads.csv (default: ./leads.csv)
      --sent-leads-path <path> Path to sent_leads.csv (default: ./sent_leads.csv)
      --companies-path <path> Path to companies.csv (default: ./companies.csv)
  -h, --help                 Display this help message

Environment Variables:
  OUTREACH_LIMIT             Default limit
  OUTREACH_DRY_RUN           Enable dry-run mode (1 or true)
  OUTREACH_DELAY             Default delay in ms
  TEST_EMAIL                 Default test email redirect
  SPAM_ALERT_EMAIL           Address for generated-email block alerts
  SMTP_MOCK                  Enable nodemailer mock transport (1 or true)
  LEADS_PATH                 Default path to leads.csv
  SENT_LEADS_PATH            Default path to sent_leads.csv
  COMPANIES_PATH             Default path to companies.csv
`);
}

async function runOutreachPipeline(options = {}, deps = {}) {
  const activeDeps = { ...(options.deps || {}), ...deps };
  const logger = options.logger || console;

  const leadsPath = options.leadsPath || process.env.LEADS_PATH || DEFAULT_LEADS_PATH;
  const sentLeadsPath = options.sentLeadsPath || process.env.SENT_LEADS_PATH || DEFAULT_SENT_LEADS_PATH;
  const companiesPath = options.companiesPath || process.env.COMPANIES_PATH || path.join(process.cwd(), 'companies.csv');

  const dryRun = options.dryRun !== undefined
    ? Boolean(options.dryRun)
    : Boolean(process.env.OUTREACH_DRY_RUN === 'true' || process.env.OUTREACH_DRY_RUN === '1' || process.env.DRY_RUN === 'true');

  const mock = options.mock !== undefined
    ? Boolean(options.mock)
    : Boolean(process.env.SMTP_MOCK === 'true' || process.env.SMTP_MOCK === '1' || process.env.OUTREACH_MOCK === 'true');

  const testEmail = options.testEmail || process.env.TEST_EMAIL || null;
  const spamAlertEmail = options.spamAlertEmail || process.env.SPAM_ALERT_EMAIL || null;

  const limit = (options.limit !== undefined && options.limit !== null)
    ? parseInt(options.limit, 10)
    : (process.env.OUTREACH_LIMIT ? parseInt(process.env.OUTREACH_LIMIT, 10) : null);

  const delay = (options.delay !== undefined && options.delay !== null)
    ? parseInt(options.delay, 10)
    : (process.env.OUTREACH_DELAY ? parseInt(process.env.OUTREACH_DELAY, 10) : 1000);

  const getLeads = activeDeps.getPendingLeads || defaultGetPendingLeads;
  const moveLead = activeDeps.moveLeadToSent || defaultMoveLeadToSent;
  const genEmail = activeDeps.generateEmail || defaultGenerateEmail;
  const send = activeDeps.sendEmail || defaultSendEmail;
  const verify = activeDeps.verifyConnection || defaultVerifyConnection;
  const sleep = activeDeps.sleepFn || ((ms) => new Promise(resolve => setTimeout(resolve, ms)));
  const parseCsvFn = activeDeps.parseCSV || defaultParseCSV;
  const isValidEmail = activeDeps.isValidEmailAddress || defaultIsValidEmailAddress;
  const isSmtpQuotaExceededFn = activeDeps.isSmtpQuotaExceeded || defaultIsSmtpQuotaExceeded;
  const isTargetSic = activeDeps.isTargetSic || defaultIsTargetSic;
  const isDisqualified = activeDeps.isDisqualifiedCompany || defaultIsDisqualifiedCompany;
  const removeLeadFn = activeDeps.removeLead || defaultRemoveLead;

  const skipVerify = options.skipVerify !== undefined
    ? Boolean(options.skipVerify)
    : Boolean(mock || (activeDeps.sendEmail && !options.transporter && !activeDeps.verifyConnection));

  // Pre-flight connection check via verifyConnection (skip if dry-run, mock, or skipVerify)
  if (!dryRun && !mock && !skipVerify) {
    try {
      logger.log('Performing pre-flight SMTP connection verification...');
      await verify(
        options.transporter,
        {
          logger,
          env: options.env || process.env,
          mock,
          ...(options.smtp ? { smtp: options.smtp } : {}),
          ...(options.emailOptions || {})
        },
        deps
      );
      logger.log('SMTP connection verified successfully.');
    } catch (verifyErr) {
      logger.error('Pre-flight SMTP connection verification failed:', verifyErr.message);
      throw verifyErr;
    }
  }

  // Auto-purge any already-sent leads before fetching pending leads
  const purgeSent = activeDeps.purgeSentFromLeads || defaultPurgeSentFromLeads;
  if (typeof purgeSent === 'function') {
    const purgeResult = purgeSent(leadsPath, sentLeadsPath, { dryRun });
    if (purgeResult && purgeResult.purgedCount > 0) {
      logger.log(`Purged ${purgeResult.purgedCount} already-sent lead(s) from ${path.basename(leadsPath)}.`);
    }
  }

  const readSentRecipientsFn = activeDeps.readSentRecipients || defaultReadSentRecipients;
  const sentRecipientsSet = typeof readSentRecipientsFn === 'function'
    ? readSentRecipientsFn(sentLeadsPath)
    : new Set();

  let remoteSentRecipients = new Set();
  const shouldCheckRemote =
    !dryRun &&
    !testEmail &&
    options.checkRemoteDuplicates !== false &&
    (typeof activeDeps.fetchResendEmails === 'function' ||
      (!mock && !options.transporter && !activeDeps.sendEmail));
  if (shouldCheckRemote) {
    remoteSentRecipients = await fetchRecentInitialResendRecipients(
      options.env || process.env,
      { ...activeDeps, logger },
      options
    );
  }

  // Read pending leads using getPendingLeads({ leadsPath, sentLeadsPath, channel: 'email', limit })
  const leads = getLeads({
    leadsPath,
    sentLeadsPath,
    channel: 'email',
    limit
  });

  const total = leads.length;
  if (total === 0) {
    logger.log('No pending leads found to process.');
    return {
      total: 0,
      processed: 0,
      sent: 0,
      failed: 0,
      errors: []
    };
  }

  logger.log(`Found ${total} pending lead(s) for email outreach.`);
  if (dryRun) {
    logger.log('[DRY-RUN] Running in dry-run mode. Emails will NOT be sent and CSV files will NOT be modified.');
  }
  if (testEmail) {
    logger.log(`[TEST-EMAIL] All outreach emails will be redirected to: ${testEmail}`);
  }

  // Look up company details in companies.csv (e.g. SIC codes / locality) to enrich the AI prompt if available
  const companiesMap = new Map();
  if (companiesPath && fs.existsSync(companiesPath)) {
    try {
      const companyRows = parseCsvFn(companiesPath);
      for (const row of companyRows) {
        if (row && row.company_number) {
          companiesMap.set(String(row.company_number).trim(), row);
        }
      }
      logger.log(`Loaded ${companiesMap.size} company details from ${companiesPath} for AI prompt enrichment.`);
    } catch (loadErr) {
      logger.warn(`Could not load companies from ${companiesPath}: ${loadErr.message}`);
    }
  }

  let processedCount = 0;
  let sentCount = 0;
  let failedCount = 0;
  const errors = [];

  // Iterate through leads with fault isolation
  for (let i = 0; i < leads.length; i++) {
    const lead = leads[i];
    if (!lead || typeof lead !== 'object') {
      logger.warn(`Skipping malformed or null lead at index ${i}`);
      continue;
    }

    processedCount++;
    const companyNum = lead.company_number || '';
    const companyName = lead.company_name || 'Unknown Company';
    logger.log(`\n[${i + 1}/${total}] Processing ${companyName} (${companyNum})...`);

    // Pre-flight Deliverability Guard
    const rawEmails = lead.emails ? String(lead.emails).split(/[;,]/).map(e => e.trim()).filter(Boolean) : [];
    const leadEmail = rawEmails.length > 0 ? rawEmails[0] : null;

    const leadStatusRaw = String(lead.verification_status || '').trim().toLowerCase();
    const isInvalidStatus = leadStatusRaw === 'invalid';
    const isUntrustedStatus = !TRUSTED_DELIVERABILITY_STATUSES.has(leadStatusRaw);
    let isInvalidSyntax = false;
    let badEmailValue = leadEmail;

    try {
      if (!leadEmail || !isValidEmail(leadEmail)) {
        isInvalidSyntax = true;
        badEmailValue = leadEmail;
      } else if (testEmail && !isValidEmail(String(testEmail).trim())) {
        isInvalidSyntax = true;
        badEmailValue = String(testEmail).trim();
      }
    } catch {
      isInvalidSyntax = true;
    }

    if (isInvalidSyntax || isInvalidStatus || isUntrustedStatus) {
      const reason = isInvalidSyntax
        ? `invalid email syntax: "${badEmailValue}"`
        : isInvalidStatus
          ? 'verification_status is invalid'
          : `unverified deliverability status ("${lead.verification_status || ''}")`;
      logger.warn(`Skipping lead ${companyName} (${companyNum}): ${reason}`);
      continue;
    }

    // Pre-flight SIC Gate: Skip legacy corporate shells and non-target SICs
    const companyInfo = companiesMap.get(String(companyNum).trim()) || {};
    const companySics = lead.sic_codes || companyInfo.sic_codes;
    if (companySics && !isTargetSic(companySics)) {
      logger.warn(`Skipping lead ${companyName} (${companyNum}): non-target SIC codes ("${companySics}")`);
      if (!dryRun) {
        removeLeadFn(companyNum, { leadsPath });
        logger.log(`Purged non-target lead ${companyNum} from leads.csv to prevent queue blocking.`);
      }
      continue;
    }

    const leadType = String(lead.type || '').trim().toLowerCase();
    if (leadType && (leadType === 'trades' || leadType === 'tech' || leadType === 'b2b' || leadType === 'general' || leadType === 'corporate')) {
      logger.warn(`Skipping lead ${companyName} (${companyNum}): non-target sector type ("${leadType}")`);
      if (!dryRun) {
        removeLeadFn(companyNum, { leadsPath });
        logger.log(`Purged non-target sector lead ${companyNum} from leads.csv to prevent queue blocking.`);
      }
      continue;
    }

    if (isDisqualified(lead) || isDisqualified(companyInfo)) {
      logger.warn(`Skipping lead ${companyName} (${companyNum}): disqualified company name pattern`);
      if (!dryRun) {
        removeLeadFn(companyNum, { leadsPath });
        logger.log(`Purged disqualified lead ${companyNum} from leads.csv to prevent queue blocking.`);
      }
      continue;
    }

    const websiteContext = lead.website_context || companyInfo.website_context || '';
    if (websiteContext) {
      const isDisqualifiedCtx = activeDeps.isDisqualifiedWebsiteContext || defaultIsDisqualifiedWebsiteContext;
      if (isDisqualifiedCtx(websiteContext)) {
        logger.warn(`Skipping lead ${companyName} (${companyNum}): non-target sector pattern in website context`);
        if (!dryRun) {
          removeLeadFn(companyNum, { leadsPath });
          logger.log(`Purged disqualified non-target lead ${companyNum} from leads.csv.`);
        }
        continue;
      }
      const classifyAi = activeDeps.classifyLuxuryWebsiteWithAi || defaultClassifyLuxuryWebsiteWithAi;
      const aiQual = await classifyAi({ ...companyInfo, ...lead }, websiteContext, options);
      if (!aiQual.qualified) {
        logger.warn(`Skipping lead ${companyName} (${companyNum}): AI qualifier rejected - ${aiQual.reason}`);
        if (!dryRun) {
          removeLeadFn(companyNum, { leadsPath });
          logger.log(`Purged lead ${companyNum} rejected by AI qualifier from leads.csv.`);
        }
        continue;
      }
    }

    const normalizedLeadEmail = leadEmail.toLowerCase();
    if (!testEmail && (remoteSentRecipients.has(normalizedLeadEmail) || sentRecipientsSet.has(normalizedLeadEmail))) {
      const reason = remoteSentRecipients.has(normalizedLeadEmail)
        ? 'already sent in Resend API'
        : 'already recorded in sent_leads.csv';
      logger.warn(`Skipping lead ${companyName} (${companyNum}): ${leadEmail} ${reason}.`);
      if (!dryRun) {
        removeLeadFn(companyNum, { leadsPath });
      }
      continue;
    }

    let isSending = false;
    try {
      // 1. Enrich company data
      const enrichedCompany = {
        ...companyInfo,
        ...lead,
        company_number: companyNum,
        company_name: companyName,
        sic_codes: companySics || '',
        registered_office_address: lead.registered_office_address || companyInfo.registered_office_address || '',
        locality: lead.locality || companyInfo.locality || companyInfo.registered_office_address || ''
      };

      // 2. Generate email via deps.generateEmail(company, aiOptions)
      const aiOptions = {
        ...(options.aiOptions || {}),
        mock: mock || options.aiMock
      };
      const emailContent = await genEmail(enrichedCompany, aiOptions);
      if (!emailContent || (!emailContent.body && !emailContent.text)) {
        throw new Error(`AI generated empty content for ${companyName}`);
      }

      // 3. Ensure mandatory personal signature is present
      let body = emailContent.body || emailContent.text || '';
      const hasMandatorySignature = body.includes('Best regards,') && body.includes('Nahid');
      if (!hasMandatorySignature) {
        const sig = typeof activeDeps.buildSignature === 'function'
          ? activeDeps.buildSignature()
          : (typeof buildSignature === 'function' ? buildSignature() : DEFAULT_SIGNATURE_STRING);
        body = `${body.trim()}\n\n${sig}`;
      }

      const cleanName = typeof formatCleanCompanyName === 'function' ? formatCleanCompanyName(companyName) : companyName;
      const subject = emailContent.subject || `Web Design & Business Automation for ${cleanName}`;

      // 4. Determine destination recipient
      const rawRecipient = (testEmail && String(testEmail).trim()) ? String(testEmail).trim() : leadEmail;
      if (!rawRecipient || !rawRecipient.trim()) {
        throw new Error(`No email address available for ${companyName} (${companyNum})`);
      }
      const recipient = normalizeRecipient(rawRecipient);

      // 5. Send or dry-run
      if (dryRun) {
        logger.log(`[DRY-RUN] Would send to: ${recipient}`);
        logger.log(`[DRY-RUN] Subject: ${subject}`);
        logger.log(`[DRY-RUN] Body:\n${body.slice(0, 300)}...`);
      } else {
        const mailOptions = {
          to: recipient,
          subject,
          text: body,
          enableHtml: options.enableHtml !== undefined ? options.enableHtml : true
        };
        const emailOptions = {
          mock,
          logger,
          enableHtml: options.enableHtml !== undefined ? options.enableHtml : true,
          env: options.env || process.env,
          ...(options.smtp ? { smtp: options.smtp } : {}),
          ...(options.transporter ? { transporter: options.transporter } : {}),
          ...(options.emailOptions || {})
        };
        isSending = true;
        const sendResult = await send(mailOptions, emailOptions, deps);
        logger.log(`Email sent successfully to ${recipient} (messageId: ${sendResult && sendResult.messageId ? sendResult.messageId : 'ok'})`);
        if (sendResult && sendResult.previewUrl) {
          logger.log(`Ethereal preview: ${sendResult.previewUrl}`);
        }

        // A redirected test message does not count as delivery to the lead.
        if (testEmail) {
          logger.log(`Test email sent; leaving lead ${companyNum} pending.`);
        } else {
          // 6. Atomically move processed lead to sent_leads.csv
          const moveRes = moveLead(companyNum, {
            leadsPath,
            sentLeadsPath,
            extraFields: {
              sent_at: new Date().toISOString(),
              sent_to: recipient,
              message_id: sendResult && sendResult.messageId ? sendResult.messageId : ''
            }
          });

          if (!moveRes.success) {
            logger.warn(`Warning: moveLeadToSent returned unsuccessful for ${companyNum}: ${moveRes.reason}`);
          } else {
            logger.log(`Moved lead ${companyNum} to sent_leads.csv`);
          }
        }

        sentCount++;
        if (!testEmail) {
          sentRecipientsSet.add(normalizedLeadEmail);
          remoteSentRecipients.add(normalizedLeadEmail);
        }
      }
    } catch (leadErr) {
      if (leadErr.blockedContent) {
        const isSpamAlertDisabled =
          !spamAlertEmail ||
          ['off', 'none', 'disabled', 'false', '0'].includes(String(spamAlertEmail).trim().toLowerCase()) ||
          String(spamAlertEmail).toLowerCase().includes('jr6259094') ||
          process.env.DISABLE_SPAM_ALERTS === 'true' ||
          process.env.DISABLE_SPAM_ALERTS === '1' ||
          process.env.DISABLE_ALERTS === 'true';

        if (dryRun) {
          logger.warn(`[DRY-RUN] Spam block alert for ${companyName} was not sent.`);
        } else if (isSpamAlertDisabled) {
          logger.log(`[SpamGuard] Spam block alert suppressed for ${companyName} (${spamAlertEmail ? 'user-suppressed or alerts disabled' : 'no recipient'}).`);
        } else {
          const blockedSubject = leadErr.blockedContent.subject || '';
          const blockedBody = leadErr.blockedContent.body || '';
          try {
            const alertRecipient = normalizeRecipient(spamAlertEmail);
            const alertOptions = {
              to: alertRecipient,
              subject: 'Spam Block Alert: Outreach Email Aborted',
              text: [
                'A generated outreach email was blocked and was not sent to the lead.',
                '',
                `Company: ${companyName} (${companyNum})`,
                `Error: ${leadErr.message}`,
                '',
                '--- Blocked Content ---',
                `Subject: ${blockedSubject}`,
                '',
                blockedBody
              ].join('\n')
            };

            await send(alertOptions, {
              mock,
              logger,
              env: options.env || process.env,
              ...(options.smtp ? { smtp: options.smtp } : {}),
              ...(options.transporter ? { transporter: options.transporter } : {}),
              ...(options.emailOptions || {})
            }, deps);
            logger.log(`Spam block alert sent for ${companyName} to ${alertRecipient}.`);
          } catch (alertErr) {
            logger.error(`Could not send spam block alert for ${companyName}:`, alertErr.message);
          }
        }
      }

      // Fault isolation: DO NOT move to sent_leads.csv (leave in leads.csv for retry)
      failedCount++;
      errors.push({
        company_number: companyNum,
        company_name: companyName,
        error: leadErr.message,
        cause: leadErr
      });
      logger.error(`Failed to process lead ${companyName} (${companyNum}):`, leadErr.message);

      // Quota Exhaustion Break Guard:
      // If all SMTP accounts in the pool have exhausted their daily quota during email sending,
      // cleanly break the loop immediately to avoid hammering the provider with dead requests.
      if (
        isSending && (
          isSmtpQuotaExceededFn(leadErr) ||
          (leadErr.message && /all smtp accounts in pool are exhausted/i.test(leadErr.message))
        )
      ) {
        logger.error(`[Outreach] All SMTP accounts in pool have exhausted their daily quota. Cleanly breaking loop to prevent spam.`);
        break;
      }
    }

    // Inter-email delay
    if (i < leads.length - 1 && delay > 0) {
      await sleep(delay);
    }
  }

  // Log summary: total, processed, sent, failed, remaining
  const remaining = total - (dryRun || testEmail ? 0 : sentCount);
  logger.log('\n========================================');
  logger.log('       OUTREACH PIPELINE SUMMARY        ');
  logger.log('========================================');
  logger.log(`Total Pending:   ${total}`);
  logger.log(`Processed:       ${processedCount}`);
  logger.log(`Sent:            ${sentCount}`);
  logger.log(`Failed:          ${failedCount}`);
  logger.log(`Remaining:       ${remaining}`);
  logger.log('========================================\n');

  return {
    total,
    processed: processedCount,
    sent: sentCount,
    failed: failedCount,
    errors
  };
}

if (require.main === module) {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  runOutreachPipeline(args)
    .then((result) => {
      // If leads existed, but 0 succeeded and some failed in non-dry-run mode, exit 1
      if (result.total > 0 && result.sent === 0 && result.failed > 0 && !args.dryRun) {
        process.exit(1);
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error('Fatal outreach pipeline error:', err);
      process.exit(1);
    });
}

module.exports = {
  runOutreachPipeline,
  parseCliArgs,
  printHelp,
  DEFAULT_SIGNATURE_STRING,
  TRUSTED_DELIVERABILITY_STATUSES
};

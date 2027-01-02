const fs = require('node:fs');
const path = require('node:path');
const { isValidEmailAddress } = require('../emailAddress');
const { isTargetSic: defaultIsTargetSic, isDisqualifiedCompany: defaultIsDisqualifiedCompany } = require('../enrich/sic');
const { parseCSV } = require('../enrich/csvParser');
const {
  DEFAULT_SENT_LEADS_PATH,
  DEFAULT_FOLLOWUPS_PATH,
  DEFAULT_COMPANIES_PATH,
  readLeads,
  readFollowUps,
  appendFollowUp
} = require('./csv');
const { loadFollowUpSmtpConfig, sendEmail, isSmtpQuotaExceeded } = require('./email');
const {
  formatCleanCompanyName,
  extractFirstName,
  resolveRecipientGreetingName,
  isTechOrSoftwareCompany,
  classifySector,
  hasProductOffering,
  stripAiSlopPunctuation,
  getMockEmail
} = require('./ai');
const {
  safeSyncBouncedLeads: defaultSafeSyncBouncedLeads,
  getResendApiKeys,
  defaultFetchResendEmails,
  checkResendDomainsHealth
} = require('./bounceSync');

const MAX_FOLLOWUP_AGE_DAYS = 10;
const DEFAULT_MAX_DAILY_FOLLOWUPS = 100;

const TOUCH_INTERVALS = Object.freeze({
  touch2: 3 * 24 * 60 * 60 * 1000, // 72 hours after initial outreach (Day 3)
  touch3: 4 * 24 * 60 * 60 * 1000  // 96 hours after follow-up 1 (Day 7)
});

const FOLLOWUP_SECTOR_TEMPLATES = Object.freeze({
  car_showroom: Object.freeze({
    sector: 'car_showroom',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'automated buyer qualification and round the clock test drive booking flows',
    hook: 'automated buyer qualification and round the clock test drive booking flows',
    breakupPhrase: 'vehicle enquiry automation and test drive booking systems',
    touch3Phrase: 'vehicle enquiry automation and test drive booking systems'
  }),
  watch_showroom: Object.freeze({
    sector: 'watch_showroom',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'private boutique viewing booking and automated collector enquiry capture',
    hook: 'private boutique viewing booking and automated collector enquiry capture',
    breakupPhrase: 'collector enquiry automation and private boutique viewing systems',
    touch3Phrase: 'collector enquiry automation and private boutique viewing systems'
  }),
  bike_showroom: Object.freeze({
    sector: 'bike_showroom',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'automated rider enquiry capture and calendar test ride bookings',
    hook: 'automated rider enquiry capture and calendar test ride bookings',
    breakupPhrase: 'rider enquiry automation and test ride booking systems',
    touch3Phrase: 'rider enquiry automation and test ride booking systems'
  }),
  detailing: Object.freeze({
    sector: 'detailing',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'automated package answers and round the clock WhatsApp bay slot booking',
    hook: 'automated package answers and round the clock WhatsApp bay slot booking',
    breakupPhrase: 'detailing studio workflow automation and WhatsApp slot booking',
    touch3Phrase: 'detailing studio workflow automation and WhatsApp slot booking'
  }),
  aesthetics_clinic: Object.freeze({
    sector: 'aesthetics_clinic',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'automated treatment triage and direct consultation booking workflows',
    hook: 'automated treatment triage and direct consultation booking workflows',
    breakupPhrase: 'aesthetic clinic booking automation and consultation workflows',
    touch3Phrase: 'aesthetic clinic booking automation and consultation workflows'
  }),
  dentistry: Object.freeze({
    sector: 'dentistry',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'after hours cosmetic enquiry capture and smile assessment booking',
    hook: 'after hours cosmetic enquiry capture and smile assessment booking',
    breakupPhrase: 'dental practice patient booking and assessment automation',
    touch3Phrase: 'dental practice patient booking and assessment automation'
  }),
  kitchen_interior: Object.freeze({
    sector: 'kitchen_interior',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'automated project intake and home design visit booking flows',
    hook: 'automated project intake and home design visit booking flows',
    breakupPhrase: 'bespoke interior intake automation and design visit scheduling',
    touch3Phrase: 'bespoke interior intake automation and design visit scheduling'
  }),
  estate_agent: Object.freeze({
    sector: 'estate_agent',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'automated listing enquiry routing and calendar viewing bookings',
    hook: 'automated listing enquiry routing and calendar viewing bookings',
    breakupPhrase: 'property enquiry automation and viewing booking systems',
    touch3Phrase: 'property enquiry automation and viewing booking systems'
  }),
  fitness: Object.freeze({
    sector: 'fitness',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'automated trial pass sign ups and WhatsApp member onboarding',
    hook: 'automated trial pass sign ups and WhatsApp member onboarding',
    breakupPhrase: 'fitness studio lead capture and trial booking automation',
    touch3Phrase: 'fitness studio lead capture and trial booking automation'
  }),
  wedding_events: Object.freeze({
    sector: 'wedding_events',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'live date availability checks and automated venue viewing bookings',
    hook: 'live date availability checks and automated venue viewing bookings',
    breakupPhrase: 'wedding venue availability automation and date booking systems',
    touch3Phrase: 'wedding venue availability automation and date booking systems'
  }),
  pet_grooming: Object.freeze({
    sector: 'pet_grooming',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'automated breed sizing intake and round the clock WhatsApp appointment booking',
    hook: 'automated breed sizing intake and round the clock WhatsApp appointment booking',
    breakupPhrase: 'pet grooming appointment automation and intake systems',
    touch3Phrase: 'pet grooming appointment automation and intake systems'
  }),
  ecommerce: Object.freeze({
    sector: 'ecommerce',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'round the clock WhatsApp buyer answers checkout recovery and mobile storefront speed',
    hook: 'round the clock WhatsApp buyer answers checkout recovery and mobile storefront speed',
    breakupPhrase: 'ecommerce conversion fixes and WhatsApp checkout recovery systems',
    touch3Phrase: 'ecommerce conversion fixes and WhatsApp checkout recovery systems'
  }),
  trades: Object.freeze({
    sector: 'trades',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'round the clock on site WhatsApp estimate capture and mobile job booking',
    hook: 'round the clock on site WhatsApp estimate capture and mobile job booking',
    breakupPhrase: 'trade workflow automation and round the clock WhatsApp estimate booking systems',
    touch3Phrase: 'trade workflow automation and round the clock WhatsApp estimate booking systems'
  }),
  hospitality: Object.freeze({
    sector: 'hospitality',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'automated private dining enquiries and round the clock WhatsApp table bookings',
    hook: 'automated private dining enquiries and round the clock WhatsApp table bookings',
    breakupPhrase: 'hospitality enquiry automation and WhatsApp table reservation systems',
    touch3Phrase: 'hospitality enquiry automation and WhatsApp table reservation systems'
  }),
  healthcare: Object.freeze({
    sector: 'healthcare',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'round the clock WhatsApp appointment booking and digital patient intake automation',
    hook: 'round the clock WhatsApp appointment booking and digital patient intake automation',
    breakupPhrase: 'clinic digital intake and round the clock WhatsApp patient booking systems',
    touch3Phrase: 'clinic digital intake and round the clock WhatsApp patient booking systems'
  }),
  b2b: Object.freeze({
    sector: 'b2b',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'round the clock WhatsApp consultation booking and automated client onboarding',
    hook: 'round the clock WhatsApp consultation booking and automated client onboarding',
    breakupPhrase: 'client intake portals and onboarding automation',
    touch3Phrase: 'client intake portals and onboarding automation'
  }),
  tech: Object.freeze({
    sector: 'tech',
    touch2Intro: 'Bumping my earlier note from DevCenter in case client deadlines have been hectic',
    touch2Hook: 'handling backend API integrations and engineering overflow',
    hook: 'handling backend API integrations and engineering overflow',
    breakupPhrase: 'backend automation and API integrations',
    touch3Phrase: 'backend automation and API integrations'
  }),
  general: Object.freeze({
    sector: 'general',
    touch2Intro: 'Bumping my earlier note from DevCenter our dev agency',
    touch2Hook: 'round the clock WhatsApp enquiry booking and fast mobile website conversion',
    hook: 'round the clock WhatsApp enquiry booking and fast mobile website conversion',
    breakupPhrase: 'custom web workflows and WhatsApp appointment booking systems',
    touch3Phrase: 'custom web workflows and WhatsApp appointment booking systems'
  })
});

/**
 * Identifies leads eligible for follow-up outreach (Touch 2 or Touch 3).
 *
 * Rules:
 * 1. Expiry Cutoff: Leads sent > maxAgeDays ago (default 10 days) are marked aged_out and skipped.
 * 2. Touch 2 (Follow-up 1): Eligible when touch 1 was sent >= 72 hours ago and no followup_number=1 exists.
 * 3. Touch 3 (Breakup Note): Eligible when touch 2 was sent >= 96 hours ago and no followup_number=2 exists.
 * 4. Recency Priority: Freshest leads are prioritized first.
 * 5. Limit: Caps daily follow-ups to limit (default 100).
 */
function getCompanyFromMap(map, compNum) {
  if (!map || !compNum) return {};
  if (map instanceof Map || typeof map.get === 'function') {
    return map.get(compNum) || {};
  }
  return map[compNum] || {};
}

function hasRemoteFollowUpSince(remoteMap, recipientEmail, sinceDate) {
  if (!(remoteMap instanceof Map) || !recipientEmail || !(sinceDate instanceof Date)) return false;
  const entries = remoteMap.get(String(recipientEmail).trim().toLowerCase());
  if (!Array.isArray(entries) || entries.length === 0) return false;
  const sinceMs = sinceDate.getTime() - 60 * 1000; // 1-min clock skew tolerance
  return entries.some(item => item.sentAtMs >= sinceMs && /^re:\s*/i.test(String(item.subject || '').trim()));
}

async function fetchRecentRemoteFollowUps(pool = [], env = process.env, deps = {}, options = {}) {
  const logger = deps.logger || options.logger || console;
  const fetchFn = deps.fetchResendEmails || defaultFetchResendEmails;
  const keys = new Set(getResendApiKeys(options, env) || []);

  for (const cfg of Array.isArray(pool) ? pool : []) {
    const pass = cfg && cfg.pass ? String(cfg.pass).trim() : '';
    const host = cfg && cfg.host ? String(cfg.host).toLowerCase() : '';
    if (pass && (host.includes('resend') || /^re_/.test(pass))) {
      keys.add(pass);
    }
  }

  const byRecipient = new Map();
  for (const key of keys) {
    try {
      const list = await fetchFn(key, options);
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const subject = String(item && item.subject || '').trim();
        if (!/^re:\s*/i.test(subject)) continue;
        const sentAtMs = item && item.created_at ? new Date(item.created_at).getTime() : NaN;
        if (isNaN(sentAtMs)) continue;
        const recipients = Array.isArray(item.to) ? item.to : [item.to];
        for (const rawTo of recipients) {
          const cleanTo = String(rawTo || '').trim().toLowerCase();
          if (!cleanTo) continue;
          if (!byRecipient.has(cleanTo)) byRecipient.set(cleanTo, []);
          byRecipient.get(cleanTo).push({ sentAtMs, subject, id: item.id || null });
        }
      }
    } catch (err) {
      logger.warn(`[FollowUp] Remote Resend dedup check warning: ${err.message}`);
    }
  }

  return byRecipient;
}

function getEligibleFollowUps(
  sentLeadsPath = DEFAULT_SENT_LEADS_PATH,
  followUpsPath = DEFAULT_FOLLOWUPS_PATH,
  optionsOrCompaniesPath = {}
) {
  const options = typeof optionsOrCompaniesPath === 'string'
    ? { companiesPath: optionsOrCompaniesPath }
    : (optionsOrCompaniesPath || {});

  const now = options.now instanceof Date
    ? options.now
    : (typeof options.now === 'string' || typeof options.now === 'number' ? new Date(options.now) : new Date());

  const maxAgeDays = typeof options.maxAgeDays === 'number' ? options.maxAgeDays : MAX_FOLLOWUP_AGE_DAYS;
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
  const touch2DelayMs = typeof options.touch2DelayMs === 'number' ? options.touch2DelayMs : TOUCH_INTERVALS.touch2;
  const touch3DelayMs = typeof options.touch3DelayMs === 'number' ? options.touch3DelayMs : TOUCH_INTERVALS.touch3;
  const limit = typeof options.limit === 'number' ? options.limit : DEFAULT_MAX_DAILY_FOLLOWUPS;
  const requireMessageId = options.requireMessageId !== false;
  const isTargetSic = typeof options.isTargetSic === 'function' ? options.isTargetSic : defaultIsTargetSic;
  const isDisqualified = typeof options.isDisqualifiedCompany === 'function' ? options.isDisqualifiedCompany : defaultIsDisqualifiedCompany;
  const filterNonTargetSics = options.filterNonTargetSics !== false;
  const remoteFollowUpsByRecipient = options.remoteFollowUpsByRecipient instanceof Map ? options.remoteFollowUpsByRecipient : null;

  let companiesMap = options.companiesMap;
  if (!companiesMap) {
    let resolvedCompaniesPath = options.companiesPath;
    if (!resolvedCompaniesPath) {
      const siblingPath = path.join(path.dirname(sentLeadsPath), 'companies.csv');
      if (fs.existsSync(siblingPath)) {
        resolvedCompaniesPath = siblingPath;
      } else {
        resolvedCompaniesPath = DEFAULT_COMPANIES_PATH;
      }
    }
    if (resolvedCompaniesPath && fs.existsSync(resolvedCompaniesPath)) {
      try {
        const parsed = parseCSV(resolvedCompaniesPath);
        companiesMap = new Map(
          parsed.map(c => [String(c.company_number || '').trim(), c])
        );
      } catch (err) {
        companiesMap = new Map();
      }
    } else {
      companiesMap = new Map();
    }
  }

  const sentLeads = readLeads(sentLeadsPath);
  if (sentLeads.length === 0) {
    return {
      eligible: [],
      totalEligible: 0,
      agedOutCount: 0,
      missingMessageIdCount: 0,
      nonTargetSicCount: 0,
      remoteDedupSkippedCount: 0,
      touch2Count: 0,
      touch3Count: 0
    };
  }

  const existingFollowUps = readFollowUps(followUpsPath);
  const followUpMap = new Map();

  for (const f of existingFollowUps) {
    const key = `${f.company_number}:${f.sent_to.toLowerCase()}`;
    if (!followUpMap.has(key)) {
      followUpMap.set(key, []);
    }
    followUpMap.get(key).push(f);
  }

  let agedOutCount = 0;
  let missingMessageIdCount = 0;
  let nonTargetSicCount = 0;
  let remoteDedupSkippedCount = 0;
  const eligibleCandidates = [];
  const seenCandidates = new Set();

  for (const lead of sentLeads) {
    const compNum = String(lead.company_number || '').trim();
    if (!compNum) continue;

    const rawSentTo = lead.sent_to
      ? String(lead.sent_to).split(/[;,]/)[0]
      : (lead.emails ? String(lead.emails).split(/[;,]/)[0] : '');
    const sentTo = rawSentTo.trim();

    if (!sentTo || !isValidEmailAddress(sentTo)) continue;

    const candidateKey = `${compNum}:${sentTo.toLowerCase()}`;
    if (seenCandidates.has(candidateKey)) continue;

    const touch1Date = new Date(lead.sent_at);
    if (isNaN(touch1Date.getTime())) continue;

    const leadAgeMs = now.getTime() - touch1Date.getTime();
    if (leadAgeMs < 0) continue; // Future timestamp safeguard

    // 1. Expiry Cutoff: Leads older than maxAgeDays are aged out (e.g. 15-20 days old)
    if (leadAgeMs > maxAgeMs) {
      agedOutCount++;
      continue;
    }

    const previousFollowUps = followUpMap.get(candidateKey) || [];

    // Opt-out / Unsubscribe / Bounce / Replied Guard:
    // If the lead or any previous follow-up is marked unsubscribed, opt_out, bounced, replied, or do_not_contact, skip!
    const isOptedOut =
      /unsub|opt_?out|do_not_contact|block|suppress|bounce|replied|reply|converted/i.test(String(lead.status || '')) ||
      previousFollowUps.some(f => /unsub|opt_?out|do_not_contact|block|suppress|bounce|replied|reply|converted/i.test(String(f.status || '')));

    if (isOptedOut) {
      continue;
    }

    // Threading Guard: Skip leads missing original message_id to prevent unthreaded emails
    const rawMessageId = lead.message_id ? String(lead.message_id).trim() : '';
    if (requireMessageId && !rawMessageId) {
      missingMessageIdCount++;
      continue;
    }

    // Disqualified Sector & SIC Protection Shield Gate:
    const companyInfo = getCompanyFromMap(companiesMap, compNum);
    const companySics = lead.sic_codes || companyInfo.sic_codes || '';
    if (filterNonTargetSics) {
      if (companySics && !isTargetSic(companySics)) {
        nonTargetSicCount++;
        continue;
      }
      const leadType = String(lead.type || '').trim().toLowerCase();
      if (leadType && (leadType === 'trades' || leadType === 'tech' || leadType === 'b2b' || leadType === 'general' || leadType === 'corporate')) {
        nonTargetSicCount++;
        continue;
      }
      if (isDisqualified(lead) || isDisqualified(companyInfo) || isTechOrSoftwareCompany(lead.company_name || companyInfo.company_name)) {
        nonTargetSicCount++;
        continue;
      }
    }

    const touch1Fup = previousFollowUps.find(f => f.followup_number === 1);
    const touch2Fup = previousFollowUps.find(f => f.followup_number === 2);

    const mergedLeadRecord = { ...companyInfo, ...lead, sic_codes: companySics };

    // Case A: Eligible for Touch 2 (Follow-up 1)
    if (!touch1Fup) {
      if (hasRemoteFollowUpSince(remoteFollowUpsByRecipient, sentTo, touch1Date)) {
        remoteDedupSkippedCount++;
        continue;
      }
      if (leadAgeMs >= touch2DelayMs) {
        seenCandidates.add(candidateKey);
        eligibleCandidates.push({
          company_number: compNum,
          company_name: lead.company_name || companyInfo.company_name || '',
          person_name: lead.person_name || companyInfo.person_name || '',
          sent_to: sentTo,
          due_touch: 2,
          followup_number: 1,
          touch1_sent_at: lead.sent_at,
          sort_timestamp: touch1Date.getTime(),
          in_reply_to: lead.message_id || '',
          lead_record: mergedLeadRecord
        });
      }
      continue;
    }

    // Case B: Eligible for Touch 3 (Follow-up 2 / Breakup note)
    if (touch1Fup && !touch2Fup) {
      const touch2Date = new Date(touch1Fup.sent_at);
      if (!isNaN(touch2Date.getTime())) {
        if (hasRemoteFollowUpSince(remoteFollowUpsByRecipient, sentTo, touch2Date)) {
          remoteDedupSkippedCount++;
          continue;
        }
        const touch2AgeMs = now.getTime() - touch2Date.getTime();
        if (touch2AgeMs >= touch3DelayMs) {
          seenCandidates.add(candidateKey);
          eligibleCandidates.push({
            company_number: compNum,
            company_name: lead.company_name || companyInfo.company_name || '',
            person_name: lead.person_name || companyInfo.person_name || '',
            sent_to: sentTo,
            due_touch: 3,
            followup_number: 2,
            touch1_sent_at: lead.sent_at,
            touch2_sent_at: touch1Fup.sent_at,
            sort_timestamp: touch2Date.getTime(),
            in_reply_to: touch1Fup.message_id || lead.message_id || '',
            lead_record: mergedLeadRecord
          });
        }
      }
    }
  }

  // 2. Recency Sorting: Freshest leads get first priority
  eligibleCandidates.sort((a, b) => b.sort_timestamp - a.sort_timestamp);

  const totalEligible = eligibleCandidates.length;
  const touch2Count = eligibleCandidates.filter(c => c.due_touch === 2).length;
  const touch3Count = eligibleCandidates.filter(c => c.due_touch === 3).length;

  const limitedCandidates = limit > 0
    ? eligibleCandidates.slice(0, limit)
    : eligibleCandidates;

  return {
    eligible: limitedCandidates,
    totalEligible,
    agedOutCount,
    missingMessageIdCount,
    nonTargetSicCount,
    remoteDedupSkippedCount,
    touch2Count,
    touch3Count
  };
}

/**
 * Normalizes subject for threaded emails (e.g. "Re: Original Subject").
 * Idempotent: avoids duplicate "Re: Re: " prefixes.
 * If originalSubject is missing, gracefully falls back to "Re: Quick question - <CompanyName>".
 */
function formatThreadSubject(originalSubject, fallbackContext = '') {
  const clean = String(originalSubject || '').trim();
  if (clean) {
    if (/^re:\s*/i.test(clean)) {
      return clean;
    }
    return `Re: ${clean}`;
  }
  const cleanFallback = String(fallbackContext || '').trim();
  if (cleanFallback && cleanFallback.toLowerCase() !== 'there') {
    return `Re: Quick question - ${cleanFallback}`;
  }
  return 'Re: Quick question';
}

function formatAttribution(dateVal, senderName = 'Nahid', senderEmail = 'nahid@nahid.usasocialhubofficial.com') {
  let dateStr = '';
  if (dateVal) {
    const d = new Date(dateVal);
    if (!isNaN(d.getTime())) {
      try {
        dateStr = d.toLocaleDateString('en-GB', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'UTC'
        });
      } catch {
        dateStr = d.toISOString().slice(0, 10);
      }
    }
  }
  return dateStr
    ? `On ${dateStr}, ${senderName} <${senderEmail}> wrote:`
    : `On previous message, ${senderName} <${senderEmail}> wrote:`;
}

function formatFollowUpHtml(freshText, quotedBody, attribution) {
  const escapeHtml = (str) =>
    String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const freshParagraphs = freshText
    .split(/\r?\n\r?\n/)
    .map(p => `<p style="margin: 0 0 16px 0; line-height: 1.6;">${escapeHtml(p.trim()).replace(/\r?\n/g, '<br>')}</p>`)
    .join('\n');

  let quoteBlock = '';
  if (quotedBody && quotedBody.trim()) {
    const quotedParagraphs = quotedBody
      .trim()
      .split(/\r?\n\r?\n/)
      .map(p => `<p style="margin: 0 0 16px 0; line-height: 1.6;">${escapeHtml(p.trim()).replace(/\r?\n/g, '<br>')}</p>`)
      .join('\n');

    quoteBlock = `
<br>
<div class="gmail_quote">
  <div dir="ltr" class="gmail_attr">${escapeHtml(attribution)}<br></div>
  <blockquote class="gmail_quote" style="margin: 0px 0px 0px 0.8ex; border-left: 1px solid rgb(204, 204, 204); padding-left: 1ex;">
    ${quotedParagraphs}
  </blockquote>
</div>`.trim();
  }

  return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 15px; color: #1f2937; margin: 0; padding: 16px;">
  ${freshParagraphs}
  ${quoteBlock}
</body>
</html>`.trim();
}

/**
 * Generates personalized, persona-aware Touch 2 and Touch 3 follow-up copy.
 *
 * Rules:
 * - Touch 2 (Day 3-5 Quick Bump): Short 2-sentence note floating the original email back to top.
 * - Touch 3 (Day 7-10 Breakup Note): Polite 2-sentence closure note gracefully closing the loop.
 * - Persona aware: Tech companies get backend/API overflow pitch; non-tech get enquiry automation/social pitch.
 * - Clean signature: Nahid + verified Website & GitHub, zero WhatsApp.
 * - Quoted History: Standard RFC 2822 & Gmail-compatible blockquote history so client & sender see prior context folded under "...".
 */
function generateFollowUpEmail(candidate, options = {}) {
  const leadRec = candidate.lead_record || {};
  const companyRec = candidate.company_record || options.companyRec || {};
  const compName = candidate.company_name || leadRec.company_name || companyRec.company_name || '';
  const cleanCompany = formatCleanCompanyName(compName) || 'there';
  const combinedContext = { ...leadRec, ...companyRec, ...candidate };
  const firstName = resolveRecipientGreetingName(combinedContext, options);

  const greeting = firstName ? `Hey ${firstName},` : `Hey ${cleanCompany},`;

  const isTech = options.isTech !== undefined
    ? Boolean(options.isTech)
    : (options.sector === 'tech' || isTechOrSoftwareCompany(combinedContext));

  const sector = options.sector || (isTech ? 'tech' : classifySector(combinedContext));
  const sectorTemplate = FOLLOWUP_SECTOR_TEMPLATES[sector] || FOLLOWUP_SECTOR_TEMPLATES.general;
  const isProductBusiness = hasProductOffering(combinedContext, sector);

  const touch = candidate.due_touch === 3 ? 3 : 2;

  let body = '';
  if (touch === 2) {
    const intro = isTech
      ? 'Quick follow up from DevCenter in case sprint deadlines have been hectic.'
      : 'Quick follow up from DevCenter.';
    const baseHook = sectorTemplate.touch2Hook || sectorTemplate.hook;

    if (isProductBusiness) {
      const productPitch = /instagram|tiktok/i.test(baseHook)
        ? `Our engineering team can still generate a finished sample video from one of your live listings, showing how we run ${baseHook}.`
        : `Our engineering team can still generate a finished AI product marketing video from one of your live listings, showing how we auto publish to Instagram, Facebook, and TikTok with zero staff time alongside ${baseHook}.`;
      body = [
        intro,
        productPitch,
        'Want us to send that sample across, no call needed?'
      ].join('\n\n');
    } else {
      const servicePitch = isTech
        ? `Our engineering team can still share a quick architecture preview of how we support ${baseHook}.`
        : `Our engineering team can still share a 60 second working preview of how we wire ${baseHook} directly into your site and calendar.`;
      body = [
        intro,
        servicePitch,
        'Want us to send that link across, no call needed?'
      ].join('\n\n');
    }
  } else {
    // Touch 3: Breakup Note
    const defaultBreakup = isTech
      ? 'backend automation and API integrations'
      : 'custom web workflows and enquiry automation';
    const baseBreakup = sectorTemplate.breakupPhrase || sectorTemplate.touch3Phrase || defaultBreakup;
    const breakupPhrase = isProductBusiness && !/instagram|tiktok/i.test(baseBreakup)
      ? `${baseBreakup} or autonomous AI product videos for Instagram, Facebook, and TikTok`
      : baseBreakup;

    body = [
      'Last quick note from DevCenter so we do not clutter your inbox.',
      `If ${breakupPhrase} ever becomes a priority, just reply anytime and our engineering team can build a tailored sample first.`
    ].join('\n\n');
  }

  const senderName = options.senderName || 'Nahid';
  const roleTitle = isTech
    ? 'Backend & Automation Developer'
    : (options.senderTitle || process.env.SENDER_TITLE || 'Co-Founder, DevCenter | Software & AI Automation');
  const portfolioUrl = options.website !== undefined
    ? options.website
    : (process.env.PORTFOLIO_URL !== undefined
      ? process.env.PORTFOLIO_URL
      : (process.env.SENDER_WEBSITE !== undefined
        ? process.env.SENDER_WEBSITE
        : 'https://nahid-yf63.onrender.com/'));
  const signatureLines = [
    'Best regards,',
    senderName,
    roleTitle
  ];
  if (portfolioUrl && String(portfolioUrl).trim()) {
    signatureLines.push(`Portfolio: ${String(portfolioUrl).trim()}`);
  }
  const signature = signatureLines.join('\n');

  const freshBody = stripAiSlopPunctuation(`${greeting}\n\n${body}`);
  const freshText = `${freshBody}\n\n${signature}`;

  // Build quoted prior email history (RFC 2822 / Gmail quote standard)
  let text = freshText;
  let html = undefined;
  let quotedText = '';
  const includeQuotedHistory = options.includeQuotedHistory !== false && candidate.includeQuotedHistory !== false;

  if (includeQuotedHistory) {
    let priorBody = options.previousEmailBody || candidate.previous_body || candidate.previous_text || leadRec.body || '';
    if (!priorBody && typeof getMockEmail === 'function') {
      try {
        const mockPrior = getMockEmail(combinedContext, { isTech, sector });
        priorBody = mockPrior && mockPrior.body ? mockPrior.body : '';
      } catch {
        priorBody = '';
      }
    }

    if (priorBody && priorBody.trim()) {
      const priorDate = candidate.touch1_sent_at || leadRec.sent_at || candidate.touch2_sent_at || options.previousSentAt;
      const priorSenderEmail = options.previousSenderEmail || options.senderEmail || leadRec.sender_account || 'founder@engineers.nahidbuilds.cloud';
      const cleanSenderEmail = String(priorSenderEmail).replace(/^.*<([^>]+)>.*$/, '$1').trim();
      const attribution = formatAttribution(priorDate, senderName, cleanSenderEmail);

      const quotedLines = priorBody
        .trim()
        .split('\n')
        .map(l => (l.length > 0 ? `> ${l}` : '>'))
        .join('\n');

      quotedText = quotedLines;
      text = `${freshText}\n\n${attribution}\n${quotedLines}`;
      html = formatFollowUpHtml(freshText, priorBody, attribution);
    }
  }

  const originalSubject = leadRec.subject || candidate.subject || options.originalSubject || '';
  const subject = formatThreadSubject(originalSubject, cleanCompany);
  const inReplyTo = candidate.in_reply_to || leadRec.message_id || options.inReplyTo || '';

  return {
    subject,
    text,
    html,
    freshText,
    quotedText,
    due_touch: touch,
    followup_number: candidate.followup_number || (touch === 3 ? 2 : 1),
    inReplyTo,
    references: inReplyTo,
    isTech,
    sector
  };
}

function getFollowUpAttachments(candidate, options = {}, env = process.env) {
  if (!candidate || candidate.due_touch !== 2 || options.includeAttachment === false) {
    return undefined;
  }
  const rawPath = options.attachmentPath || (env && env.FOLLOWUP_ATTACHMENT_PATH) || '';
  if (!rawPath || !String(rawPath).trim()) {
    return undefined;
  }
  const resolved = path.isAbsolute(rawPath) ? rawPath : path.join(process.cwd(), rawPath);
  if (!fs.existsSync(resolved)) {
    return undefined;
  }
  return [{
    filename: path.basename(resolved),
    path: resolved,
    contentType: resolved.toLowerCase().endsWith('.pdf') ? 'application/pdf' : undefined
  }];
}

function getDailyFollowUpCount(followUpsPath = DEFAULT_FOLLOWUPS_PATH, now = new Date()) {
  const followUps = readFollowUps(followUpsPath);
  if (!Array.isArray(followUps) || followUps.length === 0) return 0;
  const dateStr = (now instanceof Date ? now : new Date(now)).toISOString().slice(0, 10);
  return followUps.filter(f => f.sent_at && String(f.sent_at).slice(0, 10) === dateStr).length;
}

/**
 * Executes follow-up email dispatch via Account 2.
 *
 * Rules:
 * 1. Checks Account 2 credentials via loadFollowUpSmtpConfig.
 * 2. Enforces Daily Quota Cap: gracefully skips if today's send count reached dailyCap.
 * 3. Fetches eligible follow-ups (Touch 2 & 3 within 10-day active window).
 * 4. Enforces rate-limiting delay between sends.
 * 5. Passes enableHtml: true for Resend 1x1 open tracking.
 * 6. Appends each sent follow-up atomically to follow_ups.csv.
 * 7. Supports dry-run and test-email redirection.
 */
async function runFollowUpPipeline(options = {}, deps = {}) {
  const env = options.env || process.env;
  const logger = deps.logger || options.logger || console;
  const sleepFn = deps.sleepFn || ((ms) => new Promise(res => setTimeout(res, ms)));
  const sendEmailFn = deps.sendEmail || sendEmail;
  const appendFollowUpFn = deps.appendFollowUp || appendFollowUp;

  const sentLeadsPath = options.sentLeadsPath || DEFAULT_SENT_LEADS_PATH;
  const followUpsPath = options.followUpsPath || DEFAULT_FOLLOWUPS_PATH;
  const isDryRun = Boolean(options.dryRun || options['dry-run']);
  const testEmail = options.testEmail || options['test-email'];
  const delayMs = typeof options.delayMs === 'number' ? options.delayMs : 2000;
  const limit = typeof options.limit === 'number' ? options.limit : DEFAULT_MAX_DAILY_FOLLOWUPS;
  const isMock = Boolean(
    options.mock ||
    options['mock'] ||
    isDryRun ||
    (deps.sendEmail && !options.transporter)
  );

  const smtpConfig = loadFollowUpSmtpConfig(env, { mock: isMock, ...options });
  if (!smtpConfig.enabled) {
    logger.log(`[FollowUp] Account 2 not configured (${smtpConfig.reason}). Skipping follow-ups.`);
    return {
      success: false,
      skipped: true,
      reason: smtpConfig.reason,
      eligible: 0,
      sent: 0,
      failed: 0,
      details: []
    };
  }

  const now = options.now instanceof Date
    ? options.now
    : (typeof options.now === 'string' || typeof options.now === 'number' ? new Date(options.now) : new Date());

  const todayUtcStr = now.toISOString().slice(0, 10);
  const pool = (smtpConfig.pool && smtpConfig.pool.length > 0) ? smtpConfig.pool : [smtpConfig.config];
  const defaultDailyCap = pool.length * 100;
  const dailyCap = typeof options.dailyCap === 'number'
    ? options.dailyCap
    : (parseInt(process.env.FOLLOWUP_DAILY_CAP, 10) || defaultDailyCap);

  // Check how many follow-ups were sent today (UTC calendar day)
  const sentTodayCount = getDailyFollowUpCount(followUpsPath, now);

  if (sentTodayCount >= dailyCap && !options.ignoreDailyCap && !isDryRun) {
    logger.log(`[FollowUp] Daily quota cap reached for today (${sentTodayCount}/${dailyCap} sent on ${todayUtcStr}). Skipping run to prevent Resend delivery failures.`);
    return {
      success: true,
      skipped: true,
      reason: 'daily_cap_reached',
      sentToday: sentTodayCount,
      dailyCap,
      eligible: 0,
      sent: 0,
      failed: 0,
      details: []
    };
  }

  const remainingDailyCapacity = Math.max(0, dailyCap - sentTodayCount);
  const effectiveLimit = Math.min(limit, remainingDailyCapacity > 0 ? remainingDailyCapacity : limit);

  // ── Pre-flight Bounce Sync & Domain Health: mark bounced leads & check Resend domains ──
  if (options.checkDomainHealth !== false && (deps.fetchResendDomains || (!isDryRun && !isMock))) {
    await checkResendDomainsHealth({ env, logger, mock: isMock }, deps);
  }
  const syncBouncesFn = deps.syncBounces || deps.safeSyncBouncedLeads || defaultSafeSyncBouncedLeads;
  if (options.skipBounceSync !== true && !isDryRun) {
    try {
      const syncRes = await syncBouncesFn({
        sentLeadsPath,
        followUpsPath,
        leadsPath: options.leadsPath,
        logger,
        mock: isMock
      }, deps);
      if (syncRes && syncRes.modifiedSentLeads > 0) {
        logger.log(`[FollowUp] Pre-flight bounce sync marked ${syncRes.modifiedSentLeads} lead(s) as bounced.`);
      }
    } catch (syncErr) {
      logger.warn(`[FollowUp] Pre-flight bounce sync skipped: ${syncErr.message}`);
    }
  }

  let remoteFollowUpsByRecipient = null;
  if (!isDryRun && !testEmail && options.checkRemoteDuplicates !== false && (deps.fetchResendEmails || !isMock)) {
    remoteFollowUpsByRecipient = await fetchRecentRemoteFollowUps(pool, env, deps, options);
  }

  const eligibilityResult = getEligibleFollowUps(sentLeadsPath, followUpsPath, {
    now,
    limit: effectiveLimit,
    maxAgeDays: options.maxAgeDays,
    touch2DelayMs: options.touch2DelayMs,
    touch3DelayMs: options.touch3DelayMs,
    companiesPath: options.companiesPath,
    companiesMap: options.companiesMap,
    isTargetSic: deps.isTargetSic || options.isTargetSic,
    filterNonTargetSics: options.filterNonTargetSics,
    remoteFollowUpsByRecipient
  });

  if (eligibilityResult.remoteDedupSkippedCount > 0) {
    logger.log(`[FollowUp] Skipped ${eligibilityResult.remoteDedupSkippedCount} candidate(s) already followed up in Resend API.`);
  }
  if (eligibilityResult.nonTargetSicCount > 0) {
    logger.log(`[FollowUp] skipped non-target SIC: ${eligibilityResult.nonTargetSicCount}`);
  }

  const candidates = eligibilityResult.eligible;
  if (candidates.length === 0) {
    logger.log(`[FollowUp] No eligible follow-ups due (total sent leads checked, aged out: ${eligibilityResult.agedOutCount}, missing message_id: ${eligibilityResult.missingMessageIdCount}).`);
    return {
      success: true,
      eligible: 0,
      sent: 0,
      failed: 0,
      agedOut: eligibilityResult.agedOutCount,
      missingMessageId: eligibilityResult.missingMessageIdCount,
      nonTargetSic: eligibilityResult.nonTargetSicCount,
      details: []
    };
  }

  logger.log(`[FollowUp] Found ${candidates.length} eligible follow-up candidates (Touch 2: ${eligibilityResult.touch2Count}, Touch 3: ${eligibilityResult.touch3Count}, skipped without message_id: ${eligibilityResult.missingMessageIdCount}).`);

  let currentAccountIndex = 0;
  let sentCount = 0;
  let failedCount = 0;
  let quotaExhausted = false;
  const details = [];

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const emailData = generateFollowUpEmail(candidate, options);
    const recipient = testEmail || candidate.sent_to;

    if (isDryRun) {
      logger.log(`[DRY-RUN] [${i + 1}/${candidates.length}] Would send Touch ${candidate.due_touch} (Follow-up #${candidate.followup_number}) to ${recipient} (Company: ${candidate.company_name})`);
      logger.log(`          Subject: ${emailData.subject}`);
      logger.log(`          In-Reply-To: ${emailData.inReplyTo || 'none'}`);
      sentCount++;
      details.push({
        company_number: candidate.company_number,
        sent_to: candidate.sent_to,
        followup_number: candidate.followup_number,
        due_touch: candidate.due_touch,
        status: 'dry_run',
        subject: emailData.subject,
        messageId: `dry-run-${Date.now()}`
      });
      continue;
    }

    let sendSuccess = false;
    while (!sendSuccess && currentAccountIndex < pool.length) {
      const activeAccount = pool[currentAccountIndex];
      try {
        logger.log(`[FollowUp] [${i + 1}/${candidates.length}] Sending Touch ${candidate.due_touch} (Follow-up #${candidate.followup_number}) to ${recipient} via [Account #${currentAccountIndex + 1}: ${activeAccount.from}]...`);
        const attachments = getFollowUpAttachments(candidate, options, env);
        const sendResult = await sendEmailFn(
          {
            to: recipient,
            subject: emailData.subject,
            text: emailData.text,
            html: emailData.html,
            inReplyTo: emailData.inReplyTo,
            references: emailData.references,
            enableHtml: true, // Enables Resend 1x1 Open Tracking Pixel injection!
            ...(attachments ? { attachments } : {}),
            headers: {
              'X-Campaign': 'uk-companies-followup',
              'X-Touch-Number': String(candidate.due_touch),
              'X-FollowUp-Number': String(candidate.followup_number)
            }
          },
          activeAccount
        );

        const messageId = sendResult && sendResult.messageId ? sendResult.messageId : '';
        const sentAt = new Date().toISOString();

        appendFollowUpFn(followUpsPath, {
          company_number: candidate.company_number,
          sent_to: candidate.sent_to,
          followup_number: candidate.followup_number,
          sent_at: sentAt,
          message_id: messageId,
          in_reply_to: emailData.inReplyTo,
          sender_account: activeAccount.from || 'account-2',
          status: 'sent'
        });

        sentCount++;
        details.push({
          company_number: candidate.company_number,
          sent_to: candidate.sent_to,
          followup_number: candidate.followup_number,
          due_touch: candidate.due_touch,
          status: 'sent',
          subject: emailData.subject,
          messageId
        });

        sendSuccess = true;
      } catch (err) {
        if (isSmtpQuotaExceeded(err)) {
          logger.log(`[FollowUp] Account #${currentAccountIndex + 1} (${activeAccount.from}) daily quota reached or exhausted (${err.message}).`);
          currentAccountIndex++;
          if (currentAccountIndex < pool.length) {
            logger.log(`[FollowUp] Automatically failing over to Account #${currentAccountIndex + 1} (${pool[currentAccountIndex].from})...`);
            continue; // retry sending current candidate with the next account!
          } else {
            logger.log(`[FollowUp] All available follow-up accounts (${pool.length}) exhausted their daily quota. Cleanly breaking loop to prevent spam.`);
            quotaExhausted = true;
            failedCount++;
            details.push({
              company_number: candidate.company_number,
              sent_to: candidate.sent_to,
              followup_number: candidate.followup_number,
              due_touch: candidate.due_touch,
              status: 'quota_exhausted',
              error: err.message
            });
            break;
          }
        } else {
          failedCount++;
          logger.error(`[FollowUp] Failed sending follow-up to ${candidate.sent_to}: ${err.message}`);
          details.push({
            company_number: candidate.company_number,
            sent_to: candidate.sent_to,
            followup_number: candidate.followup_number,
            due_touch: candidate.due_touch,
            status: 'failed',
            error: err.message
          });
          break; // individual error, proceed to next candidate
        }
      }
    }

    if (quotaExhausted) {
      break; // cleanly terminate pipeline!
    }

    // Inter-email delay to avoid spam filters and respect provider rate limits
    if (sendSuccess && i < candidates.length - 1 && delayMs > 0) {
      await sleepFn(delayMs);
    }
  }

  logger.log(`[FollowUp] Pipeline finished. Sent: ${sentCount}, Failed: ${failedCount}, Total Eligible: ${candidates.length}${quotaExhausted ? ' (Stopped early due to quota exhaustion)' : ''}.`);

  return {
    success: true,
    eligible: candidates.length,
    sent: sentCount,
    failed: failedCount,
    nonTargetSic: eligibilityResult.nonTargetSicCount,
    quotaExhausted,
    details
  };
}

module.exports = {
  MAX_FOLLOWUP_AGE_DAYS,
  DEFAULT_MAX_DAILY_FOLLOWUPS,
  TOUCH_INTERVALS,
  FOLLOWUP_SECTOR_TEMPLATES,
  hasRemoteFollowUpSince,
  fetchRecentRemoteFollowUps,
  getEligibleFollowUps,
  getDailyFollowUpCount,
  formatThreadSubject,
  formatAttribution,
  formatFollowUpHtml,
  generateFollowUpEmail,
  getFollowUpAttachments,
  runFollowUpPipeline
};

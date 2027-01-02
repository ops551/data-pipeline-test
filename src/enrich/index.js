require('dotenv').config();
const path = require('path');
const { filterCandidates } = require('./filter');
const { parseCSV } = require('./csvParser');
const { getCompanyOfficers } = require('../companiesHouse');
const { extractActiveDirectors, getActiveOfficers } = require('./officers');
const { createScraper } = require('./scraper');
const { searchCompany, searchCompanyLeadership, extractWebsiteContext, DIRECTORY_DOMAINS, BLOCKED_DOMAINS, isLikelyCompanyWebsite } = require('./search');
const { extractContactDetails, extractEmails, extractPhones, rankEmailsByCompanyName, extractPeople } = require('./extract');
const { detectPattern, inferEmails, verifyEmail, checkCatchAll, resolvePersonEmail, areAllVerificationApisExhausted, hasValidMx, GENERIC_PREFIXES } = require('./pattern');
const { formatLead, appendLead, recordEnriched } = require('./leads');
const { TRUSTED_DELIVERABILITY_STATUSES } = require('../outreach/index');
const { isDisqualifiedCompany, isDisqualifiedWebsiteContext } = require('./sic');
const { classifyLuxuryWebsiteWithAi } = require('./aiClassifier');

const PUBLIC_EMAIL_PROVIDERS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com',
  'yahoo.com', 'yahoo.co.uk', 'icloud.com', 'aol.com', 'live.com',
  'mail.com', 'proton.me', 'protonmail.com'
]);

const ROLE_WEIGHTS = {
  'Founder': 100,
  'Co-Founder': 100,
  'CTO': 95,
  'CEO': 90,
  'Managing Director': 90,
  'CMO': 90,
  'VP': 85,
  'VP Engineering': 85,
  'Head': 85,
  'Head of Engineering': 85,
  'Head of Marketing': 85,
  'Marketing Director': 85,
  'Head of Growth': 85,
  'Growth Lead': 80,
  'Manager': 75,
  'Engineering Manager': 75,
  'Lead': 75,
  'Backend Lead': 75,
  'Marketing Manager': 75,
  'Social Media Lead': 75,
  'Digital Marketing Lead': 75,
  'Social Media Manager': 70,
  'COO': 65,
  'Operations Head': 65,
  'IT Director': 60,
  'Head of Technology': 60,
  'Product Manager': 50,
  'CPO': 50,
  'President': 50,
  'HR': 30,
  'Recruiter': 30,
  'Director': 30
};

function getRoleWeight(roleStr) {
  if (!roleStr) return 0;
  const sortedRoles = Object.entries(ROLE_WEIGHTS).sort((a, b) => b[0].length - a[0].length);
  for (const [r, w] of sortedRoles) {
    if (roleStr.toLowerCase().includes(r.toLowerCase())) return w;
  }
  return 10;
}

async function runEnrichment(options = {}) {
  console.log('Starting enrichment process...');
  
  const baseDir = options.baseDir || path.join(__dirname, '..', '..');
  const companiesFile = options.companiesFile || path.join(baseDir, 'companies.csv');
  const enrichedFile = options.enrichedFile || path.join(baseDir, 'enriched.csv');
  const candidatesFile = options.candidatesFile || path.join(baseDir, 'candidates.csv');
  const leadsFile = options.leadsFile || path.join(baseDir, 'leads.csv');
  const sentLeadsFile = options.sentLeadsFile || path.join(baseDir, 'sent_leads.csv');

  // 1. Filter candidates
  console.log('Filtering candidates...');
  const count = filterCandidates(companiesFile, enrichedFile, candidatesFile, {
    leadsFile,
    sentLeadsFile,
    minDaysOld: options.minDaysOld,
    maxDaysOld: options.maxDaysOld
  });
  console.log(`Found ${count} candidates to enrich.`);

  if (count === 0) {
    console.log('No new candidates to enrich.');
    return;
  }

  const candidates = parseCSV(candidatesFile);
  
  // 2. Initialize scraper
  console.log('Initializing Puppeteer scraper...');
  const scraper = options.scraper || (await createScraper());
  const shouldRunAiQualifier = Boolean(
    options.classifyLuxuryWebsiteWithAi ||
    options.enableAiQualifier ||
    !options.scraper
  );
  const classifyLuxury = options.classifyLuxuryWebsiteWithAi || classifyLuxuryWebsiteWithAi;

  try {
    const BATCH_SIZE = options.batchSize || process.env.ENRICH_BATCH_SIZE || 25;
    const maxConsecutiveSearchBlocked = options.maxConsecutiveSearchBlocked ?? 8;
    const rawMaxMinutes = options.maxRunMinutes !== undefined
      ? Number(options.maxRunMinutes)
      : (process.env.ENRICH_MAX_RUN_MINUTES !== undefined && process.env.ENRICH_MAX_RUN_MINUTES !== ''
        ? Number(process.env.ENRICH_MAX_RUN_MINUTES)
        : 18);
    const maxRunMinutes = Number.isFinite(rawMaxMinutes) && rawMaxMinutes > 0 ? rawMaxMinutes : 0;
    const nowFn = typeof options.nowFn === 'function' ? options.nowFn : Date.now;
    const runStartedAt = nowFn();
    let consecutiveSearchBlocked = 0;
    const candidatesToProcess = candidates.slice(0, BATCH_SIZE);
    for (const [index, company] of candidatesToProcess.entries()) {
      if (maxRunMinutes > 0) {
        const elapsedMinutes = (nowFn() - runStartedAt) / 60000;
        if (elapsedMinutes >= maxRunMinutes) {
          console.log(`\n[TimeBudget] Reached ${elapsedMinutes.toFixed(1)}m / ${maxRunMinutes}m enrich time budget after processing ${index} candidates. Stopping gracefully so discovered leads commit cleanly.`);
          break;
        }
      }
      console.log(`\nProcessing [${index + 1}/${candidatesToProcess.length}] (Total pending: ${count}): ${company.company_name} (${company.company_number})`);
      
      let sources = [];
      let websiteEmails = [];
      
      // Officers API
      console.log('  Fetching officers...');
      let rawOfficers, activeOfficers = [], directorsStr = '';
      try {
        rawOfficers = options.getOfficersFn
          ? await options.getOfficersFn(company.company_number)
          : await getCompanyOfficers(company.company_number);
        activeOfficers = getActiveOfficers(rawOfficers);
        directorsStr = extractActiveDirectors(rawOfficers);
        if (activeOfficers.length > 0) {
          sources.push('officers_api');
        }
      } catch (err) {
        console.warn('  Failed to fetch officers:', err.message);
      }

      // Search & Social
      console.log('  Searching for website and social profiles...');
      const searchRes = options.searchFn
        ? await options.searchFn(scraper, company.company_name, company)
        : (typeof scraper.search === 'function' ? await searchCompany(scraper, company) : { has_website: false, websiteUrl: '', socialUrls: [] });
      if (searchRes && searchRes.searchBlocked) {
        consecutiveSearchBlocked++;
        console.warn(`  [SearchBlocked] Search engines unavailable/rate-limited for ${company.company_name} (${company.company_number}). Skipping without marking enriched.`);
        if (consecutiveSearchBlocked >= maxConsecutiveSearchBlocked) {
          console.warn(`\n[SearchCircuitBreaker] Search blocked for ${consecutiveSearchBlocked} consecutive companies. Halting batch to preserve un-enriched candidates.`);
          break;
        }
        continue;
      }
      consecutiveSearchBlocked = 0;
      const resolvedWebsiteUrl = (searchRes && (searchRes.websiteUrl || searchRes.website)) || '';
      let website = { url: resolvedWebsiteUrl, context: '' };
      let peopleFromSite = [];
      let aiAlreadyQualified = false;
      
      if (searchRes && searchRes.has_website && resolvedWebsiteUrl) {
        sources.push('existing_website');
        console.log(`  Inspecting company homepage: ${resolvedWebsiteUrl}`);
        const page = await scraper.fetchHtml(resolvedWebsiteUrl, {
          throwOnError: false,
          timeout: 20000
        });
        const statusCode = (page && (page.statusCode || page.status)) || 200;
        if (page && page.error) {
          console.warn(`  Could not inspect company homepage: ${page.error}`);
        } else if (statusCode < 200 || statusCode >= 400) {
          console.warn(`  Company homepage returned HTTP ${statusCode}.`);
        } else if (page && page.html) {
          website = {
            url: page.finalUrl || resolvedWebsiteUrl,
            context: extractWebsiteContext(page.html)
          };
          if (website.context) {
            if (isDisqualifiedWebsiteContext(website.context)) {
              console.log(`  Disqualified by homepage context for ${company.company_name} (${company.company_number}): non-target sector pattern detected. Skipping lead generation.`);
              recordEnriched(enrichedFile, company.company_number);
              continue;
            }
            if (shouldRunAiQualifier) {
              const aiQual = await classifyLuxury(company, website.context, options);
              if (!aiQual.qualified) {
                console.log(`  [AI Qualifier] Disqualified ${company.company_name} (${company.company_number}): ${aiQual.reason}. Skipping lead generation.`);
                recordEnriched(enrichedFile, company.company_number);
                continue;
              }
              aiAlreadyQualified = true;
              if (aiQual.category && aiQual.category !== 'None') {
                company.type = aiQual.category;
              }
            }
          }
          websiteEmails = extractEmails(page.html);
          if (!website.context) {
            console.warn('  Company homepage returned no readable page content.');
          }
          peopleFromSite = extractPeople(page.html, activeOfficers, page.finalUrl || resolvedWebsiteUrl, company.company_name);

            // Crawl high-value contact & team subpages
            try {
              const origin = new URL(page.finalUrl || resolvedWebsiteUrl).origin;
              const htmlSource = page.html.length > 1_500_000 ? page.html.slice(0, 1_500_000) : page.html;
              const linkMatches = [...htmlSource.matchAll(/href=["']([^"'#\s>]+)["']/gi)].map(m => m[1]);
              const subpageLinks = new Set();
              for (const rawHref of linkMatches) {
                try {
                  const resolved = new URL(rawHref, origin);
                  if (resolved.origin === origin) {
                    const p = resolved.pathname.toLowerCase();
                    if (
                      p.includes('/contact') ||
                      p.includes('/about') ||
                      p.includes('/team') ||
                      p.includes('/people') ||
                      p.includes('/leadership') ||
                      p.includes('/staff') ||
                      p.includes('/get-in-touch') ||
                      p.includes('/enquiry')
                    ) {
                      if (!/\.(jpg|jpeg|png|gif|webp|svg|pdf|css|js|woff|woff2)$/i.test(p)) {
                        subpageLinks.add(resolved.toString());
                      }
                    }
                  }
                } catch {}
              }

              const prioritized = [...subpageLinks].sort((a, b) => {
                const score = (u) => {
                  if (u.includes('team') || u.includes('leadership')) return 3;
                  if (u.includes('contact') || u.includes('get-in-touch') || u.includes('enquiry')) return 2;
                  if (u.includes('about')) return 1;
                  return 0;
                };
                return score(b) - score(a);
              }).slice(0, 3);

              for (const subUrl of prioritized) {
                console.log(`  Inspecting subpage: ${subUrl}`);
                const subPage = await scraper.fetchHtml(subUrl, { throwOnError: false, timeout: 15000 });
                if (subPage && subPage.html) {
                  const subEmails = extractEmails(subPage.html);
                  if (subEmails.length > 0) websiteEmails.push(...subEmails);
                  const subPeople = extractPeople(subPage.html, activeOfficers, subUrl, company.company_name);
                  if (subPeople.length > 0) peopleFromSite.push(...subPeople);
                }
              }
            } catch (subErr) {
              console.warn('  Subpage crawling error:', subErr.message);
            }
        }
      }
      
      let extractedData = { emails: [], phones: [] };

      if (searchRes && searchRes.searchResHtml) {
        const snippetEmails = extractEmails(searchRes.searchResHtml);
        const snippetPhones = extractPhones(searchRes.searchResHtml);
        if (snippetEmails.length > 0) extractedData.emails.push(...snippetEmails);
        if (snippetPhones.length > 0) extractedData.phones.push(...snippetPhones);
      }

      if (searchRes && Array.isArray(searchRes.socialUrls) && searchRes.socialUrls.length > 0) {
        console.log(`  Found ${searchRes.socialUrls.length} social/directory URLs. Extracting contacts...`);
        const moreData = await extractContactDetails(scraper, searchRes.socialUrls);
        extractedData.emails.push(...moreData.emails);
        extractedData.phones.push(...moreData.phones);
        extractedData.emails = [...new Set(extractedData.emails)];
        extractedData.phones = [...new Set(extractedData.phones)].slice(0, 5);
        if (extractedData.emails.length > 0 || extractedData.phones.length > 0) {
          if (!sources.includes('web_scrape')) sources.push('web_scrape');
        }
      } else if (searchRes && searchRes.has_website) {
        console.log('  Company has an official website but no social profiles found.');
      } else {
        console.log('  No website or social profiles found.');
      }
      
      if (websiteEmails.length > 0 && !sources.includes('web_scrape')) {
        sources.push('web_scrape');
      }

      const hasOnlinePresence = Boolean(
        (searchRes && searchRes.has_website) ||
        (searchRes && Array.isArray(searchRes.socialUrls) && searchRes.socialUrls.length > 0) ||
        websiteEmails.length > 0
      );
      let leadershipRes = { html: '', links: [] };
      if (typeof scraper?.search === 'function' && hasOnlinePresence) {
        leadershipRes = await searchCompanyLeadership(scraper, company.company_name);
      }
      if (leadershipRes.html) {
        const leadEmails = extractEmails(leadershipRes.html);
        if (leadEmails.length > 0) extractedData.emails.push(...leadEmails);
      }

      const candidateContext = {
        ...company,
        website_context: website.context,
        website_url: website.url
      };
      if (isDisqualifiedCompany(candidateContext) || isDisqualifiedWebsiteContext(website.context)) {
        console.log(`  Disqualified company/website context for ${company.company_name} (${company.company_number}). Skipping lead generation.`);
        recordEnriched(enrichedFile, company.company_number);
        continue;
      }
      if (shouldRunAiQualifier && website.context && !aiAlreadyQualified) {
        const aiQual = await classifyLuxury(company, website.context, options);
        if (!aiQual.qualified) {
          console.log(`  [AI Qualifier] Disqualified ${company.company_name} (${company.company_number}): ${aiQual.reason}. Skipping lead generation.`);
          recordEnriched(enrichedFile, company.company_number);
          continue;
        }
        if (aiQual.category && aiQual.category !== 'None') {
          company.type = aiQual.category;
        }
      }

      const allExtractedEmails = [...new Set([...websiteEmails, ...extractedData.emails])];
      const patternInfo = detectPattern(allExtractedEmails);

      const peopleMap = new Map();
      for (const off of activeOfficers) {
         peopleMap.set(off.name.toLowerCase(), {
           name: off.name,
           job_title: off.role || 'Director',
           role_source_url: 'officers_api',
           weight: getRoleWeight(off.role || 'Director')
         });
      }
      for (const p of peopleFromSite) {
         const key = p.name.toLowerCase();
         const w = getRoleWeight(p.role);
         if (peopleMap.has(key)) {
           const existing = peopleMap.get(key);
           if (w > existing.weight) {
             existing.job_title = p.role;
             existing.role_source_url = p.source_url;
             existing.weight = w;
           }
         } else {
           peopleMap.set(key, {
             name: p.name,
             job_title: p.role,
             role_source_url: p.source_url,
             weight: w
           });
         }
      }
      if (leadershipRes.html) {
        const snippetPeople = extractPeople(leadershipRes.html, activeOfficers, 'search_snippet', company.company_name);
        for (const p of snippetPeople) {
           const pNameLower = p.name.toLowerCase();
           const w = getRoleWeight(p.role);

           // Cross-reference existing company officers / site people to upgrade leadership role (e.g. Director -> Founder/CEO).
           // NEVER insert unverified strangers from open web search snippets into peopleMap!
           let existing = peopleMap.get(pNameLower);
           if (!existing) {
             const pParts = pNameLower.split(/\s+/).filter(Boolean);
             if (pParts.length >= 2) {
               for (const [key, val] of peopleMap.entries()) {
                 const exParts = key.split(/\s+/).filter(Boolean);
                 if (exParts.length >= 2 && exParts[0] === pParts[0] && exParts[exParts.length - 1] === pParts[pParts.length - 1]) {
                   existing = val;
                   break;
                 }
               }
             }
           }

           if (existing && w > existing.weight) {
             existing.job_title = p.role;
             existing.role_source_url = p.source_url;
             existing.weight = w;
           }
        }
      }
      const peopleList = Array.from(peopleMap.values()).sort((a,b) => b.weight - a.weight);

      let domain = '';
      if (website.url) {
        try {
          domain = new URL(website.url).hostname.replace(/^www\./, '');
        } catch(e) {}
      }
      
      const verifyEmailFn = options.verifyEmailFn || verifyEmail;
      const hasValidMxFn = options.hasValidMxFn || hasValidMx;
      const checkCatchAllFn = options.checkCatchAllFn || checkCatchAll;

      let isCatchAll = false;
      let catchAllUnknown = false;
      if (domain) {
        const catchAllCheck = await checkCatchAllFn(domain);
        isCatchAll = catchAllCheck.isCatchAll;
        catchAllUnknown = catchAllCheck.unknown;
      }

      let hadExhaustedEmail = false;
      const trackingVerifyEmail = async (email) => {
        const res = await verifyEmailFn(email);
        if (res && res.reason === 'all_apis_exhausted') {
          hadExhaustedEmail = true;
        }
        return res;
      };
      let personLeads = [];
      if (peopleList.length > 0) {
        console.log(`  Evaluating potential decision-maker emails for ${peopleList.length} officer(s)...`);
      }
      for (const person of peopleList) {
         const patternDetected = patternInfo.pattern || '';
         const resolved = await resolvePersonEmail({
           person,
           domain,
           patternInfo,
           allExtractedEmails,
           isCatchAll,
           officerCount: activeOfficers.length,
           peopleCount: peopleList.length,
           websiteUrl: website.url,
           verifyEmailFn: trackingVerifyEmail
         });
         
         const isTrusted = resolved && resolved.verificationStatus &&
           TRUSTED_DELIVERABILITY_STATUSES.has(String(resolved.verificationStatus).trim().toLowerCase());

         if (resolved && resolved.email && isTrusted) {
            personLeads.push({
               ...person,
               email: resolved.email,
               email_source_url: resolved.emailSource,
               pattern_detected: patternDetected,
               pattern_sample_count: patternInfo.sampleCount,
               pattern_confidence: patternInfo.confidence,
               verification_status: resolved.verificationStatus,
               fallback_used: 'no',
               contact_type: 'person'
            });
         } else if (resolved && resolved.email) {
            console.log(`  Skipping person email ${resolved.email} with untrusted verification status "${resolved.verificationStatus}".`);
            if (resolved.verificationStatus === 'all_apis_exhausted') {
              hadExhaustedEmail = true;
            }
         }
      }

      let companyHadLead = false;
      if (personLeads.length > 0) {
        for (const lead of personLeads) {
           const leadData = {
              emails: [lead.email],
              phones: extractedData.phones,
              person_name: lead.name,
              job_title: lead.job_title,
              contact_type: 'person',
              email_source_url: lead.email_source_url,
              role_source_url: lead.role_source_url,
              pattern_detected: lead.pattern_detected,
              pattern_sample_count: lead.pattern_sample_count,
              pattern_confidence: lead.pattern_confidence,
              verification_status: lead.verification_status,
              fallback_used: 'no'
           };
           const leadObj = formatLead(company, leadData, sources, website);
           if (leadObj.status === 'lead') {
             appendLead(leadsFile, leadObj);
             companyHadLead = true;
           }
        }
        console.log(`  Saved ${personLeads.length} person leads.`);
      } else {
         let bestGeneric = '';
         let vStatus = '';
         let validCandidates = [];
         if (allExtractedEmails.length > 0) {
           validCandidates = allExtractedEmails.filter(email => {
             const emailDomain = (email.split('@')[1] || '').toLowerCase();
             if (!emailDomain) return false;
             if (DIRECTORY_DOMAINS.some(d => emailDomain === d || emailDomain.endsWith('.' + d))) return false;
             if (BLOCKED_DOMAINS.has(emailDomain)) return false;

             // DOMAIN OWNERSHIP RULE:
             // If company has an identified website domain, the email MUST either match that domain
             // OR be from a recognized public small business email provider (e.g. gmail/outlook).
             // NEVER accept an email from an unrelated third-party corporate domain!
             if (domain) {
               const isOurDomain = emailDomain === domain || emailDomain.endsWith('.' + domain);
               const isPublic = PUBLIC_EMAIL_PROVIDERS.has(emailDomain);
               if (!isOurDomain && !isPublic) {
                 return false;
               }
             } else {
               // If company has NO identified website domain, DO NOT accept third-party corporate domains
               // from search snippets. Only accept public providers matching company or direct brand domain.
               const isPublic = PUBLIC_EMAIL_PROVIDERS.has(emailDomain);
               const isBrandSld = isLikelyCompanyWebsite(emailDomain, company.company_name);
               if (!isPublic && !isBrandSld) {
                 return false;
               }
             }
             return true;
           });

           // If we have an official company domain, prioritize emails belonging to that domain
           if (domain) {
             const domainMatch = validCandidates.find(e => {
               const ed = (e.split('@')[1] || '').toLowerCase();
               return ed === domain || ed.endsWith('.' + domain);
             });
             if (domainMatch) {
               bestGeneric = domainMatch;
               vStatus = 'extracted_generic';
             }
           }

           if (!bestGeneric) {
             const ranked = rankEmailsByCompanyName(validCandidates, company.company_name, directorsStr);
             if (ranked.length > 0) {
               bestGeneric = ranked[0];
               vStatus = 'extracted_generic';
             }
           }
         }
         
         let verifiedByProbe = false;
         if (!bestGeneric && domain && !isCatchAll && !hadExhaustedEmail) {
           const domainHasMx = await hasValidMxFn(domain);
           if (domainHasMx) {
             for (const prefix of ['info', 'hello', 'sales', 'contact']) {
               const candidateGeneric = `${prefix}@${domain}`;
               const probeRes = await trackingVerifyEmail(candidateGeneric);
               const isTrustedProbe = Boolean(
                 probeRes &&
                 probeRes.status === 'valid_domain' &&
                 TRUSTED_DELIVERABILITY_STATUSES.has(String(probeRes.reason || '').trim().toLowerCase())
               );
               if (isTrustedProbe) {
                 bestGeneric = candidateGeneric;
                 vStatus = probeRes.reason || 'quickemailverification';
                 verifiedByProbe = true;
                 console.log(`  Verified common business inbox via MX+API probe: ${bestGeneric} (${vStatus})`);
                 break;
               }
               if (hadExhaustedEmail) break;
             }
           }
         }

         if (bestGeneric && !verifiedByProbe) {
           let domainIsCatchAll = isCatchAll;
           const genericDomain = (bestGeneric.split('@')[1] || '').toLowerCase();
           if (!domainIsCatchAll && genericDomain && genericDomain !== domain) {
             const catchAllCheck = await checkCatchAllFn(genericDomain);
             domainIsCatchAll = catchAllCheck.isCatchAll;
           }

           const isVerifiedDomainEmail = Boolean(
             (domain && (genericDomain === domain || genericDomain.endsWith('.' + domain))) ||
             (validCandidates && validCandidates.includes(bestGeneric))
           );

           const mxValid = await hasValidMxFn(genericDomain);

           if (!mxValid) {
             console.log(`  Extracted generic email ${bestGeneric} domain has no valid MX records. Discarding.`);
             bestGeneric = '';
             vStatus = '';
           } else {
             const v = await verifyEmailFn(bestGeneric);
             if (v && v.reason === 'all_apis_exhausted') {
               hadExhaustedEmail = true;
             }
             const isCatchAll = Boolean(domainIsCatchAll || /catch[-_ ]?all/i.test(String(v && v.reason || '')));
             const isExplicitlyInvalid = Boolean(v && v.status === 'invalid' && !isCatchAll);
             const isTrustedDeliverable = Boolean(
               v && v.status === 'valid_domain' &&
               TRUSTED_DELIVERABILITY_STATUSES.has(String(v.reason || '').trim().toLowerCase())
             );

             if (isExplicitlyInvalid) {
               console.log(`  Extracted generic email ${bestGeneric} is explicitly invalid (${v.reason}). Discarding.`);
               bestGeneric = '';
               vStatus = '';
             } else if (isTrustedDeliverable) {
               vStatus = v.reason || 'exact_match';
             } else if (isVerifiedDomainEmail && (isCatchAll || v.reason === 'all_apis_exhausted' || v.reason === 'verification_unavailable' || v.status === 'unverified')) {
               console.log(`  Preserving extracted generic email ${bestGeneric} as exact_match (verified domain, active MX records, reason: ${v && v.reason || 'catch_all'}).`);
               vStatus = 'exact_match';
             } else if (isVerifiedDomainEmail) {
               console.log(`  Preserving extracted generic email ${bestGeneric} as exact_match (verified domain, active MX records).`);
               vStatus = 'exact_match';
             } else {
               console.log(`  Extracted generic email ${bestGeneric} is not deliverable (${v.status}: ${v.reason}). Discarding.`);
               if (v.reason === 'all_apis_exhausted') {
                 hadExhaustedEmail = true;
               }
               bestGeneric = '';
               vStatus = '';
             }
           }
         }
         
         let matchedPerson = null;
         if (bestGeneric && peopleList.length > 0) {
           const localPart = (bestGeneric.split('@')[0] || '').toLowerCase().trim();
           if (localPart && !GENERIC_PREFIXES.has(localPart)) {
             matchedPerson = peopleList.find((p) => {
               const tokens = String(p.name || '').toLowerCase().split(/[\s,._-]+/).filter((t) => t.length >= 3);
               return tokens.some((tok) => localPart.includes(tok));
             });
           }
         }
         const topPerson = matchedPerson || (peopleList.length > 0 ? peopleList[0] : null);
         const leadData = {
            emails: bestGeneric ? [bestGeneric] : [],
            phones: extractedData.phones,
            person_name: topPerson ? topPerson.name : '',
            job_title: topPerson ? topPerson.job_title : '',
            contact_type: topPerson ? (matchedPerson ? 'director' : 'person_fallback') : 'company',
            fallback_used: bestGeneric ? 'yes' : 'no',
            verification_status: vStatus
         };
         const leadObj = formatLead(company, leadData, sources, website);
         if (leadObj.status === 'lead') {
           appendLead(leadsFile, leadObj);
           companyHadLead = true;
           console.log(`  Saved company fallback lead. Status: ${leadObj.status}`);
         } else {
           console.log(`  No contact found for ${company.company_name} (${company.company_number}). Skipped appending to leads.csv.`);
         }
      }
      if (!companyHadLead && hadExhaustedEmail && areAllVerificationApisExhausted()) {
        console.log('\n[QuotaNotice] All email verification API quotas are exhausted for today. Halting batch to preserve un-enriched candidates.');
        break;
      }
      recordEnriched(enrichedFile, company.company_number);
    }
  } finally {
    console.log('\nClosing scraper...');
    if (!options.scraper && scraper && typeof scraper.close === 'function') {
      await scraper.close();
    }
    console.log('Enrichment finished.');
  }
}

if (require.main === module) {
  runEnrichment().catch(err => {
    console.error('Enrichment failed:', err);
    process.exit(1);
  });
}

module.exports = { runEnrichment };

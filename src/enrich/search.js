const DIRECTORY_DOMAINS = [
  'companieshouse.gov.uk',
  'find-and-update.company-information.service.gov.uk',
  'endole.co.uk',
  'bizstats.co.uk',
  'companycheck.co.uk',
  'suite.endole.co.uk',
  'checkatrade.com',
  'yell.com',
  'trustpilot.com',
  '192.com',
  'thomsonlocal.com',
  'yelp.co.uk',
  'cylex-uk.co.uk',
  'companiesintheuk.co.uk',
  'corpium.co.uk',
  'secret-bases.co.uk',
  'kompass.com',
  'scotlandscompanies.com',
  'uk.globaldatabase.com',
  'bizdb.co.uk',
  'companydirectorcheck.com',
  'checkcompany.co.uk',
  'cbdb.co.uk',
  'pomanda.com',
  'savills.com',
  'rightmove.co.uk',
  'zoopla.co.uk',
  'onthemarket.com',
  'foxtons.co.uk',
  'knightfrank.com',
  'hamptons.co.uk',
  'purplebricks.co.uk',
  'connells.co.uk',
  'countrywide.co.uk',
  'dentalplans.com',
  'bark.com',
  'pappers.co.uk',
  'northdata.de',
  'northdata.com',
  'companieshousedata.co.uk',
  'companieslist.co.uk',
  'globaldatabase.com'
];

const SOCIAL_DOMAINS = [
  // User requested to remove FB and LinkedIn as they block scrapers
  'twitter.com',
  'x.com',
  'tiktok.com'
];

const BLOCKED_DOMAINS = new Set([
  'youtube.com', 'youtu.be', 'vimeo.com', 'dailymotion.com',
  'wikipedia.org', 'wikimedia.org', 'wiktionary.org', 'wikidata.org',
  'thesaurus.com', 'dictionary.com', 'thefreedictionary.com', 'merriam-webster.com', 'collinsdictionary.com', 'cambridge.org', 'oxfordlearnersdictionaries.com',
  'google.com', 'bing.com', 'yahoo.com', 'duckduckgo.com',
  'facebook.com', 'instagram.com', 'linkedin.com', 'reddit.com', 'pinterest.com', 'quora.com', 'medium.com',
  'github.com', 'gitlab.com', 'npmjs.com', 'wordpress.org', 'wordpress.com',
  'amazon.co.uk', 'amazon.com', 'ebay.co.uk', 'ebay.com', 'etsy.com', 'aliexpress.com',
  'coral.co.uk', 'bet365.com', 'williamhill.com', 'ladbrokes.com', 'paddypower.com', 'skybet.com',
  'bbc.co.uk', 'theguardian.com', 'dailymail.co.uk', 'telegraph.co.uk', 'independent.co.uk', 'sky.com',
  'blacks.co.uk', 'millets.co.uk', 'gooutdoors.co.uk', 'jd-sports.co.uk',
  'savills.com', 'rightmove.co.uk', 'zoopla.co.uk', 'onthemarket.com', 'foxtons.co.uk', 'knightfrank.com', 'hamptons.co.uk', 'purplebricks.co.uk', 'connells.co.uk', 'countrywide.co.uk',
  'mytempurl.co', 'tempurl.host', 'wixsite.com', 'squarespace.com', 'weebly.com', 'godaddysites.com',
  'dentalplans.com', 'bark.com',
  // Large third-party marketplaces & aggregators that often bid on UK dealer/brand names
  'truecar.com', 'autotrader.com', 'autotrader.co.uk', 'cargurus.com', 'cargurus.co.uk',
  'motors.co.uk', 'carwow.co.uk', 'pistonheads.com', 'chrono24.com', 'chrono24.co.uk',
  'watchfinder.co.uk', '1stdibs.com', 'artsy.net', 'the-saleroom.com', 'easyliveauction.com'
]);

const NON_UK_COUNTRY_TLDS = new Set([
  'jp', 'dk', 'ch', 'de', 'fr', 'cn', 'ru', 'in', 'br', 'es', 'it', 'nl',
  'se', 'no', 'fi', 'pl', 'au', 'nz', 'ca', 'za', 'mx', 'kr', 'tw', 'hk',
  'sg', 'ae', 'tr', 'be', 'at', 'pt', 'gr', 'cz', 'ro', 'hu', 'vn', 'th',
  'id', 'my', 'ph', 'ua', 'cl', 'ar', 'co.jp', 'com.au', 'co.nz', 'com.br'
]);

const NON_COMMERCIAL_UK_TLDS = ['.org.uk', '.ac.uk', '.gov.uk', '.nhs.uk', '.police.uk', '.mod.uk', '.sch.uk'];

const GENERIC_INDUSTRY_WORDS = new Set([
  'car', 'cars', 'auto', 'autos', 'motor', 'motors', 'sales', 'vehicle', 'vehicles',
  'watch', 'watches', 'jewellery', 'jewelry', 'diamonds', 'diamond', 'luxury', 'london',
  'shop', 'store', 'online', 'gallery', 'studio', 'studios', 'design', 'designs',
  'interiors', 'interior', 'home', 'homes', 'property', 'estate', 'agents', 'bespoke'
]);

function isForeignOrNonCommercialDomain(domain) {
  if (!domain || typeof domain !== 'string') return true;
  const d = domain.trim().toLowerCase();
  for (const suffix of NON_COMMERCIAL_UK_TLDS) {
    if (d.endsWith(suffix)) return true;
  }
  const parts = d.split('.');
  const last1 = parts[parts.length - 1] || '';
  const last2 = parts.length >= 2 ? `${parts[parts.length - 2]}.${last1}` : '';
  return NON_UK_COUNTRY_TLDS.has(last1) || NON_UK_COUNTRY_TLDS.has(last2);
}

function isAdOrTrackingUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  return (
    /[?&](?:utm_medium=cpc|utm_source=bing|msclkid=|gclid=|fbclid=)/i.test(rawUrl) ||
    /^https?:\/\/(?:www\.)?(?:googleadservices\.com|(?:bing|google)\.com\/(?:aclk|ck\/a))/i.test(rawUrl)
  );
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'our', 'all', 'new', 'big', 'pro', 'one', 'top', 'best',
  'of', 'in', 'on', 'at', 'to', 'a', 'an',
  'ltd', 'limited', 'uk', 'co', 'inc', 'cic', 'llp', 'plc', 'corp', 'corporation',
  'group', 'services', 'solutions', 'holdings', 'enterprises', 'enterprise', 'international'
]);

function getSld(domain) {
  if (!domain) return '';
  const clean = domain.toLowerCase()
    .replace(/\.(co|org|gov|ac|ltd|net|plc)\.[a-z]{2,}$/i, '')
    .replace(/\.[a-z]{2,10}$/i, '');
  const parts = clean.split('.');
  return parts[parts.length - 1] || '';
}

function isBlocked(domain) {
  if (!domain) return true;
  if (isForeignOrNonCommercialDomain(domain)) return true;
  for (const b of BLOCKED_DOMAINS) {
    if (domain === b || domain.endsWith(`.${b}`)) {
      return true;
    }
  }
  return false;
}

function wordMatchesDomain(word, domainSld) {
  if (!word || !domainSld) return false;
  if (domainSld.includes(word)) return true;
  if (/^jewel(?:ler|lers|lery|ry|s)?$/i.test(word)) {
    return domainSld.includes('jewel');
  }
  if (word.length > 4 && word.endsWith('s')) {
    return domainSld.includes(word.slice(0, -1));
  }
  return false;
}

function isLikelyCompanyWebsite(domain, companyName) {
  if (!companyName || !domain) return false;
  if (isBlocked(domain)) return false;

  const d = getSld(domain);
  if (!d || d.length < 3) return false;

  const cleanName = companyName.toLowerCase().replace(/[^a-z0-9]/g, ' ').trim();
  const allWords = cleanName.split(/\s+/).filter(Boolean);
  const coreWords = allWords.filter(w => w.length > 2 && !STOPWORDS.has(w));
  const joinedCore = coreWords.join('');
  const joinedAll = allWords.filter(w => !STOPWORDS.has(w) || w.length > 3).join('');

  const ALLOWED_AFFIXES = new Set([
    '', 'ltd', 'limited', 'uk', 'co', 'group', 'services', 'solutions', 'app', 'online', 'store', 'shop'
  ]);

  // 1. Direct joined match (e.g. courtside.uk -> courtside, rsletz.co.uk -> rsletz, autodesign.works -> autodesign)
  if (joinedCore && d === joinedCore) return true;
  if (joinedAll && d === joinedAll) return true;
  if (joinedCore && (d.startsWith(joinedCore) || d.endsWith(joinedCore))) {
    const remaining = d.startsWith(joinedCore) ? d.slice(joinedCore.length) : d.slice(0, d.length - joinedCore.length);
    if (ALLOWED_AFFIXES.has(remaining)) return true;
  }
  if (joinedAll && (d.startsWith(joinedAll) || d.endsWith(joinedAll))) {
    const remaining = d.startsWith(joinedAll) ? d.slice(joinedAll.length) : d.slice(0, d.length - joinedAll.length);
    if (ALLOWED_AFFIXES.has(remaining)) return true;
  }

  // 2. Multi-word match: If company has multiple core words, require at least 2 matching words
  // AND prevent generic industry-word overlap (e.g. "truecar.com" matching "TRUE NORTH CAR SALES LTD")
  if (coreWords.length >= 2) {
    const matchingWords = coreWords.filter(w => wordMatchesDomain(w, d));
    const distinctiveWords = coreWords.filter(w => !GENERIC_INDUSTRY_WORDS.has(w));
    const matchingDistinctive = distinctiveWords.filter(w => wordMatchesDomain(w, d));
    if (coreWords.length >= 3 && distinctiveWords.length >= 2 && matchingDistinctive.length < 2) {
      return false;
    }
    if (matchingWords.length >= 2) {
      const matchedLength = matchingWords.reduce((acc, w) => acc + w.length, 0);
      if (matchedLength >= d.length * 0.5 || d.length <= matchedLength + 4) {
        return true;
      }
    }
    return false;
  }

  // 3. Single core word: exact match or strict company suffix (e.g. courtside.uk -> courtside)
  if (coreWords.length === 1) {
    const single = coreWords[0];
    if (d === single) return true;
    if (d.startsWith(single)) {
      const remaining = d.slice(single.length);
      if (ALLOWED_AFFIXES.has(remaining)) return true;
    }
  }

  return false;
}

function getDomain(url) {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function isSocial(domain) {
  if (!domain || typeof domain !== 'string') return false;
  const d = domain.trim().toLowerCase();
  for (const s of SOCIAL_DOMAINS) {
    if (d === s || d.endsWith(`.${s}`)) {
      return true;
    }
  }
  return false;
}

const DIRECTORY_BOUNDARY_REGEX = /^(?:companieshouse|find-and-update\.company|endole|bizstats|companycheck|checkatrade|yell|trustpilot|192|thomsonlocal|yelp|cylex-uk|pomanda|kompass|bizdb|cbdb|checkcompany)\b/i;
const DIRECTORY_KEYWORD_REGEX = /(?:[-.]|^)(?:directory|phonebook|yellowpages|business-directory|company-directory|companydirectory|directory-services)\./i;

function isDirectory(domain) {
  if (!domain || typeof domain !== 'string') return false;
  const d = domain.trim().toLowerCase();
  if (DIRECTORY_BOUNDARY_REGEX.test(d)) {
    return true;
  }
  if (DIRECTORY_KEYWORD_REGEX.test(d)) {
    return true;
  }
  return DIRECTORY_DOMAINS.some(entry => d === entry || d.endsWith('.' + entry));
}

function isSocialOrDirectory(domain) {
  return isSocial(domain) || isDirectory(domain);
}

function decodeHtmlEntities(value) {
  const decodeCodePoint = (code) => {
    const point = Number(code);
    return Number.isInteger(point) && point >= 0 && point <= 0x10ffff
      ? String.fromCodePoint(point)
      : ' ';
  };
  return value
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => decodeCodePoint(code))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      decodeCodePoint(parseInt(code, 16))
    );
}

function extractWebsiteContext(html, maxLength = 1800) {
  if (!html || typeof html !== 'string') return '';

  const readableHtml = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const textFrom = (value) =>
    decodeHtmlEntities(value.replace(/<[^>]*>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
  const title = textFrom(readableHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
  const descriptionTag = [...readableHtml.matchAll(/<meta\b([^>]*)>/gi)]
    .map(([, attributes]) => {
      const name = attributes.match(/\bname=["']([^"']+)["']/i)?.[1];
      const content = attributes.match(/\bcontent=["']([^"']*)["']/i)?.[1];
      return name?.toLowerCase() === 'description' ? content : '';
    })
    .find(Boolean);
  const description = textFrom(descriptionTag || '');
  const headings = [...readableHtml.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi)]
    .map((match) => textFrom(match[1]))
    .filter(Boolean)
    .slice(0, 8);
  const fields = [...readableHtml.matchAll(/<(input|textarea|select)\b([^>]*)>/gi)]
    .filter(([, tag, attributes]) =>
      tag.toLowerCase() !== 'input' ||
      !/\btype=["']hidden["']/i.test(attributes)
    )
    .map(([, tag, attributes]) => {
      const label =
        attributes.match(/\b(?:aria-label|placeholder|value)=["']([^"']+)["']/i)?.[1] ||
        tag.toLowerCase();
      return decodeHtmlEntities(label).trim();
    });
  const buttons = [...readableHtml.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi)]
    .map(([, label]) => textFrom(label))
    .filter(Boolean);
  const controls = [...fields, ...buttons].slice(0, 12);
  const visibleText = textFrom(readableHtml).slice(0, maxLength);
  const details = [
    title && `Page title: ${title}`,
    description && `Meta description: ${description}`,
    headings.length > 0 && `Headings: ${headings.join(' | ')}`,
    `Homepage forms: ${(readableHtml.match(/<form\b/gi) || []).length}`,
    controls.length > 0 && `Form and button labels: ${controls.join(' | ')}`,
    visibleText && `Visible homepage text: ${visibleText}`
  ].filter(Boolean);

  return details.join('\n').slice(0, maxLength);
}

function extractUkPostcode(address) {
  if (!address || typeof address !== 'string') return '';
  const match = address.match(/\b([A-Z]{1,2}[0-9][A-Z0-9]?\s*[0-9][A-Z]{2})\b/i);
  return match ? match[1].toUpperCase() : '';
}

function collectSearchLinks(links, companyName) {
  const websiteCandidates = [];
  const socialUrls = [];

  for (const link of links) {
    if (isAdOrTrackingUrl(link)) continue;
    const domain = getDomain(link);
    if (!domain || isBlocked(domain)) continue;

    if (isSocialOrDirectory(domain) && !domain.includes("gov.uk")) {
      socialUrls.push(link);
    } else if (!isDirectory(domain) && !domain.includes('gov.uk')) {
      if (isLikelyCompanyWebsite(domain, companyName)) {
        websiteCandidates.push({ link, domain });
      }
    }
  }

  return { websiteCandidates, socialUrls };
}

async function searchCompany(scraper, company) {
  const postCode = extractUkPostcode(company.registered_office_address);
  const cleanAddr = company.registered_office_address || '';
  const fallbackToken = cleanAddr ? cleanAddr.split(',').slice(-2, -1)[0]?.trim() : '';
  const location = postCode || (fallbackToken && !/^(?:england|wales|scotland|united kingdom)$/i.test(fallbackToken) ? fallbackToken : '');
  const query = `${company.company_name} ${location}`.trim();
  
  let res = await scraper.search(query);
  
  let has_website = false;
  let websiteUrl = '';
  const socialUrls = [];
  
  const links = Array.isArray(res?.links) ? res.links : (Array.isArray(res) ? res : []);
  const searchBlocked = Boolean(res?.blocked);
  let rawLinkCount = links.length;
  let { websiteCandidates, socialUrls: firstSocials } = collectSearchLinks(links, company.company_name);
  socialUrls.push(...firstSocials);

  // Clean trading-name fallback when registered postcode/LTD search returns results/directories but no official website
  const hasSearchResultPayload = links.length > 0 || Boolean(res && typeof res.html === 'string' && res.html.length > 0);
  if (!searchBlocked && websiteCandidates.length === 0 && hasSearchResultPayload && postCode) {
    const cleanTradingName = String(company.company_name || '')
      .replace(/\b(ltd\.?|limited|plc\.?|llp\.?|cic\.?|inc\.?|corp\.?)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanTradingName) {
      const fallbackQuery = `${cleanTradingName} UK`;
      const fallbackRes = await scraper.search(fallbackQuery).catch(() => null);
      const fbLinks = Array.isArray(fallbackRes?.links) ? fallbackRes.links : (Array.isArray(fallbackRes) ? fallbackRes : []);
      if (fbLinks.length > 0) {
        rawLinkCount += fbLinks.length;
        const fbMatches = collectSearchLinks(fbLinks, company.company_name);
        websiteCandidates = fbMatches.websiteCandidates;
        socialUrls.push(...fbMatches.socialUrls);
        if (fallbackRes?.html && res && typeof res === 'object') {
          res = { ...res, html: `${res.html || ''}\n${fallbackRes.html}` };
        }
      }
    }
  }

  if (websiteCandidates.length > 0) {
    has_website = true;
    const scoreLink = ({ link, domain }) => {
      let score = 0;
      if (domain.endsWith('.co.uk') || domain.endsWith('.uk')) score += 10;
      if (/\/(?:en-us|de|fr|es|pt|it|nl|br)(?:\/|$|\?)/i.test(link)) score -= 5;
      return score;
    };
    websiteCandidates.sort((a, b) => scoreLink(b) - scoreLink(a));
    websiteUrl = websiteCandidates[0].link;
  }

  // To maximise leads, we return social URLs even if we suspect a website exists,
  // because "website" is very often a false-positive from directory sites.
  return {
    has_website,
    websiteUrl,
    searchResHtml: res?.html,
    socialUrls: [...new Set(socialUrls)],
    searchBlocked,
    rawLinkCount
  };
}

async function searchCompanyLeadership(scraper, companyName) {
  if (!scraper || !companyName) {
    return { html: '', links: [] };
  }
  const cleanName = companyName
    .replace(/\b(ltd\.?|limited|plc\.?|llp\.?|cic\.?|inc\.?|corp\.?)\b/gi, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');

  const query = `"${cleanName}" founder OR director`;
  try {
    const res = await scraper.search(query);
    return {
      html: res?.html || '',
      links: res?.links || []
    };
  } catch {
    return { html: '', links: [] };
  }
}

module.exports = {
  searchCompany,
  searchCompanyLeadership,
  extractUkPostcode,
  isSocialOrDirectory,
  isSocial,
  isDirectory,
  getDomain,
  getSld,
  isBlocked,
  isForeignOrNonCommercialDomain,
  isAdOrTrackingUrl,
  isLikelyCompanyWebsite,
  extractWebsiteContext,
  DIRECTORY_DOMAINS,
  BLOCKED_DOMAINS
};

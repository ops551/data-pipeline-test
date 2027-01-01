const fs = require('node:fs');
const path = require('node:path');
const { parseCSV, writeCSV } = require('./csvParser');
const { isTargetSic, getSicPriority, isDisqualifiedCompany, getLuxurySortRank } = require('./sic');

const AGENT_ADDRESS_THRESHOLD = 20;

function getDaysOld(creationDateStr) {
  if (!creationDateStr) return -1;
  const created = new Date(creationDateStr);
  const now = new Date();
  if (Number.isNaN(created.getTime()) || created > now) return -1;
  const diffTime = now - created;
  return Math.floor(diffTime / (1000 * 60 * 60 * 24));
}

function filterCandidates(
  companiesFile,
  enrichedFile,
  candidatesFile,
  optionsOrLeadsFile = {},
  maybeSentLeadsFile = null
) {
  const options = typeof optionsOrLeadsFile === 'string'
    ? { leadsFile: optionsOrLeadsFile, sentLeadsFile: maybeSentLeadsFile }
    : (optionsOrLeadsFile || {});

  const allCompanies = parseCSV(companiesFile);
  const enriched = fs.existsSync(enrichedFile) ? parseCSV(enrichedFile) : [];
  
  const excludedNumbers = new Set(
    enriched
      .map(r => String(r.company_number || '').trim())
      .filter(Boolean)
  );

  const leadsFile = options.leadsFile || null;
  if (leadsFile && fs.existsSync(leadsFile)) {
    const leads = parseCSV(leadsFile);
    for (const r of leads) {
      if (r.company_number) excludedNumbers.add(String(r.company_number).trim());
    }
  }

  const sentLeadsFile = options.sentLeadsFile || null;
  if (sentLeadsFile && fs.existsSync(sentLeadsFile)) {
    const sentLeads = parseCSV(sentLeadsFile);
    for (const r of sentLeads) {
      if (r.company_number) excludedNumbers.add(String(r.company_number).trim());
    }
  }

  // Count addresses to detect formation agents
  const addressCounts = {};
  for (const company of allCompanies) {
    const address = company.registered_office_address;
    if (address) {
      addressCounts[address] = (addressCounts[address] || 0) + 1;
    }
  }

  const envMin = process.env.MIN_DAYS_OLD ?? process.env.DAYS_BACK_MIN;
  const envMax = process.env.MAX_DAYS_OLD ?? process.env.DAYS_BACK_MAX;

  const rawMin = options.minDaysOld !== undefined && options.minDaysOld !== null && options.minDaysOld !== ''
    ? Number(options.minDaysOld)
    : (envMin !== undefined && envMin !== '' ? Number(envMin) : 30);
  const minDaysOld = Number.isFinite(rawMin) && rawMin >= 0 ? rawMin : 30;

  const rawMax = options.maxDaysOld !== undefined && options.maxDaysOld !== null && options.maxDaysOld !== ''
    ? Number(options.maxDaysOld)
    : (envMax !== undefined && envMax !== '' ? Number(envMax) : 180);
  const maxDaysOld = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 180;

  if (minDaysOld > maxDaysOld) {
    throw new Error(`minDaysOld (${minDaysOld}) cannot be greater than maxDaysOld (${maxDaysOld}).`);
  }

  const candidates = [];

  for (const company of allCompanies) {
    const compNum = String(company.company_number || '').trim();
    if (!compNum || excludedNumbers.has(compNum)) continue;

    const status = String(company.company_status || '').trim().toLowerCase();
    if (status && status !== 'active') continue;

    const daysOld = getDaysOld(company.date_of_creation);
    if (daysOld < 0 || daysOld < minDaysOld || daysOld > maxDaysOld) continue;

    if (!isTargetSic(company.sic_codes)) continue;
    if (isDisqualifiedCompany(company)) continue;

    const address = company.registered_office_address;
    const isAgent = addressCounts[address] >= AGENT_ADDRESS_THRESHOLD;
    
    candidates.push({
      ...company,
      _daysOld: daysOld,
      agent_address: isAgent ? 'yes' : 'no'
    });
  }

  const columns = [
    'company_number',
    'company_name',
    'date_of_creation',
    'company_status',
    'company_type',
    'sic_codes',
    'registered_office_address',
    'agent_address'
  ];

  // Prioritize Tier 1 (100) ahead of Tier 2 (60), then recent active companies (<= 540 days old)
  // ahead of stale >18m leftovers, then prime luxury physical product niches (Rank 2 > Rank 1 > Rank 0),
  // deprioritizing catch-all 96090-only Tier 2 entries behind specific Tier 2 SICs, then freshest dates.
  const isCatchAll96090 = (sicStr) => {
    const codes = String(sicStr || '')
      .split(/[;,]/)
      .map(c => c.trim())
      .filter(Boolean);
    return codes.length > 0 && codes.every(c => c === '96090');
  };
  const FRESH_CUTOFF_DAYS = 540;
  candidates.sort((a, b) => {
    const scoreA = getSicPriority(a.sic_codes);
    const scoreB = getSicPriority(b.sic_codes);
    if (scoreB !== scoreA) {
      return scoreB - scoreA;
    }
    const freshA = (typeof a._daysOld === 'number' && a._daysOld <= FRESH_CUTOFF_DAYS) ? 1 : 0;
    const freshB = (typeof b._daysOld === 'number' && b._daysOld <= FRESH_CUTOFF_DAYS) ? 1 : 0;
    if (freshB !== freshA) {
      return freshB - freshA;
    }
    const luxA = getLuxurySortRank(a.sic_codes);
    const luxB = getLuxurySortRank(b.sic_codes);
    if (luxB !== luxA) {
      return luxB - luxA;
    }
    const catchA = isCatchAll96090(a.sic_codes) ? 1 : 0;
    const catchB = isCatchAll96090(b.sic_codes) ? 1 : 0;
    if (catchA !== catchB) {
      return catchA - catchB;
    }
    const dateA = a.date_of_creation || '';
    const dateB = b.date_of_creation || '';
    return dateB.localeCompare(dateA);
  });

  writeCSV(candidatesFile, candidates, columns);
  return candidates.length;
}

if (require.main === module) {
  const baseDir = path.join(__dirname, '..', '..');
  const companies = path.join(baseDir, 'companies.csv');
  const enriched = path.join(baseDir, 'enriched.csv');
  const candidates = path.join(baseDir, 'candidates.csv');
  
  if (!fs.existsSync(enriched)) fs.writeFileSync(enriched, '');
  
  const count = filterCandidates(companies, enriched, candidates);
  console.log(`Filtered ${count} candidates to candidates.csv`);
}

module.exports = { filterCandidates, getDaysOld };

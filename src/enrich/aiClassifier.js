const { GoogleGenerativeAI } = require('@google/generative-ai');

const DEFAULT_QUALIFIER_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_QUALIFIER_MODELS = [
  'gemini-flash-latest',
  'gemini-3.8-flash',
  'gemini-flash-lite-latest',
  'gemini-3.5-flash'
];

const TARGET_LUXURY_PRODUCTS = Object.freeze([
  'Luxury Cars',
  'Supercars',
  'Sports Cars',
  'Classic Cars',
  'Motorcycles',
  'Superbikes',
  'Luxury Bikes (including premium e-bikes, luxury electric motorcycles)',
  'Yachts',
  'Boats',
  'Luxury Watches',
  'Jewellery',
  'Diamonds',
  'Luxury Handbags',
  'Designer Shoes',
  'Luxury Fashion',
  'Perfumes',
  'Luxury Furniture',
  'Premium Bicycles',
  'Motorhomes',
  'Private Jets',
  'Luxury RVs',
  'Art & Antiques',
  'Premium Audio Systems',
  'Luxury Home Decor',
  'Musical Instruments',
  'Luxury Pens',
  'Gold & Silver Bullion'
]);

const LUXURY_DISQUALIFY_PATTERNS = Object.freeze([
  // Kitchens, cabinetry, joinery, cabinet makers, kitchen renovations (strictly excluded per Phase 5 scope)
  /\b(?:kitchen|kitchens|joinery|cabinetry|cabinet\s*maker|cabinet\s*making|fitted\s*kitchens?|kitchen\s*units?|kitchen\s*design(?:er|ers)?|kitchen\s*renovation)\b/i,
  // Solo interior styling, conceptual design, moodboards, decorating consultants without physical showroom (e.g. Katherine Malouf)
  /\b(?:interior\s*styling|styling\s*consultant|spatial\s*concept|moodboards?|design\s*concept|interior\s*concept|decorating\s*consultant)\b/i,
  // Financial services, investment funds, family offices, asset management (e.g. SevenHills)
  /\b(?:investment\s*fund|family\s*office|fund\s*manager|aifm|wealth\s*management|asset\s*management|institutional\s*investor)\b/i,
  // Restaurants, cafes, food, takeaways, dining, pubs, catering
  /\b(?:restaurant|restaurants|dining|cafe|cafes|takeaway|takeaways|bistro|food\s*menu|a\s*la\s*carte|starters?\s*and\s*desserts?|dishes|curry|pizza|kebab|noodle|burger|fast food|fish and chips|shawarma|fried chicken|peri peri|dessert shop|sandwich bar|sandwich shop|catering equipment)\b/i,
  // Non-UK foreign-language storefronts (e.g. Brazilian Portuguese scooter/retail sites)
  /\b(?:n[aã]o\s*exige\s*cnh|triciclo\s*el[eé]trico|moto\s*scooter\s*el[eé]trica|bicicleta\s*el[eé]trica|rastreie\s*seu\s*pedido|parcelamento\s*sem\s*juros|frete\s*gr[aá]tis\s*para\s*todo\s*o\s*brasil|central\s*de\s*atendimento|whatsapp\s*de\s*atendimento)\b/i
]);

function isDisqualifiedLuxuryWebsite(text = '') {
  if (!text || typeof text !== 'string') return false;
  return LUXURY_DISQUALIFY_PATTERNS.some(pattern => pattern.test(text));
}

function resolveQualifierApiKey(options = {}) {
  const rawKey = options.apiKey ||
    process.env.GEMINI_API_KEY_2 ||
    process.env.GEMINI_API_KEY ||
    '';
  return String(rawKey).trim().replace(/^['"]|['"]$/g, '');
}

function resolveQualifierApiKeys(options = {}) {
  const keys = [];
  if (options.apiKey) keys.push(options.apiKey);
  if (process.env.GEMINI_API_KEY_2) keys.push(process.env.GEMINI_API_KEY_2);
  if (process.env.GEMINI_API_KEY) keys.push(process.env.GEMINI_API_KEY);

  const cleaned = [];
  const seen = new Set();
  for (const raw of keys) {
    if (!raw) continue;
    const parts = String(raw).split(/[,\n;]+/);
    for (const p of parts) {
      const k = p.trim().replace(/^['"]|['"]$/g, '');
      if (k && !seen.has(k) && !/your_gemini|placeholder/i.test(k)) {
        seen.add(k);
        cleaned.push(k);
      }
    }
  }
  return cleaned;
}

function buildLuxuryQualificationPrompt(company = {}, websiteContext = '') {
  const companyName = (company && (company.company_name || company.name)) || 'Unknown Company';
  const sic = (company && (company.sic_codes || company.sic_code)) || '';
  const cleanContext = String(websiteContext || '')
    .slice(0, 2000)
    .replace(/\s+/g, ' ')
    .trim();

  return `You are a commercial UK B2C / showroom & retail lead qualifier for DevCenter (a custom web & enquiry-automation agency). Qualify active, legitimate businesses with real websites that sell physical products, vehicles, luxury goods, retail inventory, property/lettings, fitness memberships, or hospitality bookings—including:
1. Cars, Supercars, Commercial Vans, Car Dealerships & Vehicle Sourcing/Buying Services
2. Motorcycles, Superbikes, Bicycles & E-Bikes
3. Yachts, Boats, Motorhomes, RVs & Private Aviation
4. Watches, Jewellery, Diamonds, Bullion & Auctions
5. Fashion, Clothing, Footwear, Handbags, Perfumes, Cosmetics & Sports/Golf Retail
6. Furniture, Lighting, Homeware, Home Decor, Art & Antiques
7. Premium Audio Systems & Musical Instruments
8. Estate Agencies, Lettings, Hotels, Hospitality Venues & Fitness/Pilates Studios

STRICTLY DISQUALIFY (return qualified: false):
- Kitchens, kitchen fitting, cabinetry, joinery workshops, kitchen renovations (EXCLUDED)
- Solo interior design consultants without physical inventory, graphic/branding/digital marketing agencies, SEO agencies
- Takeaways, fast food, kebab/pizza/burger shops, curries, pubs without accommodation
- Financial services, investment funds, wealth management, asset managers, family offices, crypto, accounting, recruitment agencies
- Software, SaaS, IT platforms, cloud consulting
- Construction trades (roofing, plumbing, electricians, builders, plasterers, scaffolding)
- Medical clinics, dentists, cosmetic surgery, botox, aesthetic salons, therapists
- Weddings, events, travel agencies, barbers, hair salons, nail bars
- General scrap, salvage, car hire, van rental, vehicle transport
- Non-UK / foreign-language or non-GBP websites (e.g. Brazilian Portuguese, German/French/Spanish-only pages, BRL R$, PHP ₱, USD-only without UK delivery/GBP £)
- Dead, parked, holding pages, or empty websites

Evaluate this company:
Company: "${companyName}"
SIC: "${sic}"
Website Context: "${cleanContext}"

Respond in strictly valid JSON format:
{"qualified": true|false, "category": "string", "reason": "brief 1-sentence explanation"}`;
}

function parseQualificationResponse(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return { qualified: false, category: 'None', reason: 'Empty response from model' };
  }

  try {
    const cleaned = rawText
      .replace(/```json/gi, '')
      .replace(/```/g, '')
      .trim();
    const jsonStart = cleaned.indexOf('{');
    const jsonEnd = cleaned.lastIndexOf('}');
    if (jsonStart !== -1 && jsonEnd !== -1 && jsonEnd > jsonStart) {
      const parsed = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1));
      return {
        qualified: Boolean(parsed.qualified),
        category: String(parsed.category || 'None').trim(),
        reason: String(parsed.reason || '').trim()
      };
    }
  } catch (err) {
    // JSON parsing fallback
  }

  // Fallback pattern matching if JSON formatting broke
  const isQualified = /"qualified"\s*:\s*true/i.test(rawText);
  const reasonMatch = rawText.match(/"reason"\s*:\s*"([^"]+)"/i);
  const categoryMatch = rawText.match(/"category"\s*:\s*"([^"]+)"/i);

  return {
    qualified: isQualified,
    category: categoryMatch ? categoryMatch[1].trim() : (isQualified ? 'Luxury Products' : 'None'),
    reason: reasonMatch ? reasonMatch[1].trim() : 'Parsed from AI response'
  };
}

async function classifyLuxuryWebsiteWithAi(company = {}, websiteContext = '', options = {}) {
  // If mock mode is active
  if (options.mock) {
    if (options.mockResult) return options.mockResult;
    return {
      qualified: options.mockQualified !== undefined ? Boolean(options.mockQualified) : true,
      category: options.mockCategory || 'Luxury Cars',
      reason: options.mockReason || 'Mock qualification result'
    };
  }

  // If website context is empty or too short to demonstrate luxury products
  const cleanContext = String(websiteContext || '').trim();
  if (!cleanContext || cleanContext.length < 30) {
    return {
      qualified: false,
      category: 'None',
      reason: 'No readable website content to verify luxury products'
    };
  }

  // Fast pre-filter for strictly disqualified sectors (kitchens, solo interior designers, funds, restaurants)
  if (isDisqualifiedLuxuryWebsite(cleanContext)) {
    return {
      qualified: false,
      category: 'Disqualified Sector',
      reason: 'Disqualified: matches non-luxury physical product sector (kitchens, interior consultancy, finance, dining)'
    };
  }

  const prompt = buildLuxuryQualificationPrompt(company, cleanContext);
  const apiKeys = resolveQualifierApiKeys(options);

  if (apiKeys.length === 0 && !options.model) {
    // If no Gemini API keys are configured, fallback conservatively
    return {
      qualified: false,
      category: 'None',
      reason: 'No GEMINI_API_KEY or GEMINI_API_KEY_2 available for verification'
    };
  }

  const modelsToTry = [DEFAULT_QUALIFIER_MODEL, ...FALLBACK_QUALIFIER_MODELS];
  let lastError = null;

  for (const apiKey of (apiKeys.length > 0 ? apiKeys : ['dummy'])) {
    let genAI;
    try {
      genAI = new GoogleGenerativeAI(apiKey);
    } catch {
      continue;
    }

    for (const modelName of modelsToTry) {
      try {
        const model = options.model || genAI.getGenerativeModel({
          model: modelName,
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json'
          }
        });

        const res = await Promise.race([
          model.generateContent(prompt),
          new Promise((_, reject) => setTimeout(() => reject(new Error('AI qualification timed out')), 15000))
        ]);

        let rawText = '';
        if (res && res.response) {
          if (typeof res.response.text === 'function') {
            rawText = res.response.text();
          } else if (typeof res.response.text === 'string') {
            rawText = res.response.text;
          }
        }

        const parsed = parseQualificationResponse(rawText);
        return parsed;
      } catch (err) {
        lastError = err;
        // If options.model was provided directly, don't loop models
        if (options.model) break;
      }
    }
  }

  // If all attempts failed transiently after passing static disqualifier, fail-open for substantive sites
  if (apiKeys.length > 0 && cleanContext.length >= 60 && !options.strictFailClosed) {
    return {
      qualified: true,
      category: 'Verified Active Business',
      reason: `Fallback passed static filter after AI API error: ${lastError ? lastError.message : 'Unknown error'}`,
      fallback: true
    };
  }

  return {
    qualified: false,
    category: 'None',
    reason: `AI qualification error: ${lastError ? lastError.message : 'Unknown error'}`
  };
}

const OPTION_A_TARGET_CATEGORIES = Object.freeze([
  'Cars, Supercars, Commercial Vans, Car Dealerships & Vehicle Sourcing/Buying Services',
  'Motorcycles, Superbikes, Bicycles & E-Bikes',
  'Yachts, Boats, Motorhomes, RVs & Private Aviation',
  'Watches, Jewellery, Diamonds, Bullion & Auctions',
  'Fashion, Clothing, Footwear, Handbags, Perfumes, Cosmetics & Sports/Golf Retail',
  'Furniture, Lighting, Homeware, Home Decor, Art & Antiques',
  'Premium Audio Systems & Musical Instruments',
  'Estate Agencies, Lettings, Hotels, Hospitality Venues & Fitness/Pilates Studios',
  'Verified Active Business'
]);

const OPTION_A_TARGET_KEYWORD_PATTERN = /\b(?:cars?|supercars?|sports?\s*cars?|classic\s*cars?|vans?|commercial\s*vehicles?|dealerships?|motors?|automotive|motorcycles?|superbikes?|bicycles?|e-bikes?|bikes?|yachts?|boats?|motorhomes?|rvs?|aviation|private\s*jets?|watches?|jewellery|jewelry|diamonds?|bullion|auctions?|fashion|clothing|apparel|footwear|shoes?|handbags?|perfumes?|cosmetics?|sports?|golf|furniture|lighting|homeware|home\s*decor|art|antiques?|audio|musical\s*instruments?|pens?|estate\s*agenc(?:y|ies)|lettings?|property|real\s*estate|hotels?|hospitality|resorts?|fitness|pilates|gym|retail|luxury|boutique|showroom)\b/i;

const DISQUALIFIED_CATEGORY_PATTERN = /\b(?:none|unknown|kitchen|joinery|cabinetry|interior\s*styling|investment\s*fund|family\s*office|wealth\s*management|asset\s*management|accounting|recruitment|takeaway|fast\s*food|kebab|pizza|burger|curry|saas|software|it\s*consultanc|roofing|plumbing|electrician|scaffolding|dentist|clinic|botox|aesthetic|salon|barber|nail\s*bar|scrap|salvage|car\s*hire|van\s*rental|holding\s*page)\b/i;

/**
 * Check whether an AI qualifier category label matches approved Option A targets
 * and does not match any excluded sector.
 */
function isQualifiedTargetCategory(category = '') {
  const clean = String(category || '').trim();
  if (!clean) return false;
  if (DISQUALIFIED_CATEGORY_PATTERN.test(clean) || isDisqualifiedLuxuryWebsite(clean)) {
    return false;
  }
  if (
    TARGET_LUXURY_PRODUCTS.includes(clean) ||
    OPTION_A_TARGET_CATEGORIES.includes(clean)
  ) {
    return true;
  }
  return OPTION_A_TARGET_KEYWORD_PATTERN.test(clean);
}

module.exports = {
  TARGET_LUXURY_PRODUCTS,
  OPTION_A_TARGET_CATEGORIES,
  LUXURY_DISQUALIFY_PATTERNS,
  isDisqualifiedLuxuryWebsite,
  isQualifiedTargetCategory,
  buildLuxuryQualificationPrompt,
  parseQualificationResponse,
  resolveQualifierApiKey,
  resolveQualifierApiKeys,
  classifyLuxuryWebsiteWithAi
};

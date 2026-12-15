'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  isBlocked,
  isForeignOrNonCommercialDomain,
  isAdOrTrackingUrl,
  isLikelyCompanyWebsite,
  searchCompany
} = require('./search');
const { isDisqualifiedCompany } = require('./sic');

test('Unit 5.93: rejects foreign ccTLDs and non-commercial UK TLDs while preserving valid UK/brand TLDs', () => {
  assert.equal(isForeignOrNonCommercialDomain('tokyowheels.jp'), true);
  assert.equal(isForeignOrNonCommercialDomain('mototech.ch'), true);
  assert.equal(isForeignOrNonCommercialDomain('desilang.dk'), true);
  assert.equal(isForeignOrNonCommercialDomain('goldenstar.org.uk'), true);
  assert.equal(isForeignOrNonCommercialDomain('ox.ac.uk'), true);

  assert.equal(isBlocked('tokyowheels.jp'), true);
  assert.equal(isBlocked('mototech.ch'), true);
  assert.equal(isBlocked('goldenstar.org.uk'), true);
  assert.equal(isBlocked('truecar.com'), true);

  assert.equal(isLikelyCompanyWebsite('tokyowheels.jp', 'TOKYO WHEELS LIMITED'), false);
  assert.equal(isLikelyCompanyWebsite('goldenstar.org.uk', 'GOLDEN STAR INTERNATIONAL LTD'), false);
  assert.equal(isLikelyCompanyWebsite('truecar.com', 'TRUE NORTH CAR SALES LTD'), false);
  // Real non-blocked matching UK domain works cleanly
  assert.equal(isLikelyCompanyWebsite('truenorthcarsales.co.uk', 'TRUE NORTH CAR SALES LTD'), true);
  assert.equal(isLikelyCompanyWebsite('loxleymotorgroup.co.uk', 'LOXLEY MOTOR GROUP LTD'), true);
  assert.equal(isLikelyCompanyWebsite('squareandcompass.uk', 'SQUARE & COMPASS AUCTIONEERS LTD'), true);
  assert.equal(isLikelyCompanyWebsite('jbjewellerylondon.com', 'JB JEWELLERY LONDON LIMITED'), true);
});

test('Unit 5.93: blocks generic marketplace partial word overlap even on unblocked domains', () => {
  // Missing 'north' distinctive word while matching 'true' + 'car'
  assert.equal(isLikelyCompanyWebsite('truecarhub.com', 'TRUE NORTH CAR SALES LTD'), false);
});

test('Unit 5.93: detects and skips Bing/Google paid ad CPC tracking URLs in searchCompany', async () => {
  assert.equal(
    isAdOrTrackingUrl('https://www.truecar.com/used-cars-for-sale/listings/?utm_source=bing&utm_medium=cpc&msclkid=6732c'),
    true
  );
  assert.equal(isAdOrTrackingUrl('https://truenorthcarsales.co.uk/'), false);

  const mockScraper = {
    search: async () => ({
      html: '',
      links: [
        'https://www.truenorthcarsales.co.uk/inventory?utm_source=bing&utm_medium=cpc&msclkid=abc',
        'https://www.truecar.com/used-cars-for-sale/?msclkid=xyz',
        'https://truenorthcarsales.co.uk/'
      ]
    })
  };

  const res = await searchCompany(mockScraper, {
    company_name: 'TRUE NORTH CAR SALES LTD',
    registered_office_address: 'N1 7GU'
  });

  assert.equal(res.has_website, true);
  assert.equal(res.websiteUrl, 'https://truenorthcarsales.co.uk/');
});

test('Unit 5.93: searchCompany prefers UK root URL over /en-us/ locale route and .co.uk over .com', async () => {
  const mockScraper = {
    search: async () => ({
      html: '',
      links: [
        'https://blackbirdjewellery.com/en-us/pages/contact',
        'https://blackbirdjewellery.co.uk/'
      ]
    })
  };

  const res = await searchCompany(mockScraper, {
    company_name: 'BLACKBIRD JEWELLERY LTD',
    registered_office_address: 'EC1N 8DA'
  });

  assert.equal(res.has_website, true);
  assert.equal(res.websiteUrl, 'https://blackbirdjewellery.co.uk/');
});

test('Unit 5.93: disqualifies auto hire, vehicle hire, and plant hire companies', () => {
  assert.equal(isDisqualifiedCompany({ company_name: 'PRIME AUTO HIRE LTD' }), true);
  assert.equal(isDisqualifiedCompany({ company_name: 'APEX VEHICLE HIRE LIMITED' }), true);
  assert.equal(isDisqualifiedCompany({ company_name: 'BRADFORD PRESTIGE CARS LTD', website_context: 'Supercar & luxury car showroom' }), false);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  TARGET_LUXURY_PRODUCTS,
  OPTION_A_TARGET_CATEGORIES,
  isQualifiedTargetCategory
} = require('./aiClassifier');

test('Unit 5.98 - Option A qualified category helper accepts legacy, live Gemini labels, and fail-open fallback', () => {
  for (const legacy of TARGET_LUXURY_PRODUCTS) {
    assert.equal(isQualifiedTargetCategory(legacy), true, `Expected legacy type accepted: ${legacy}`);
  }
  for (const cat of OPTION_A_TARGET_CATEGORIES) {
    assert.equal(isQualifiedTargetCategory(cat), true, `Expected Option A category accepted: ${cat}`);
  }

  // Exact labels produced by Gemini in live run 49570320506
  assert.equal(
    isQualifiedTargetCategory('Fashion, Clothing, Footwear, Handbags, Perfumes, Cosmetics & Sports/Golf Retail'),
    true
  );
  assert.equal(isQualifiedTargetCategory('Fashion, Clothing & Jewellery Retail'), true);
  assert.equal(isQualifiedTargetCategory('Luxury Cars & Commercial Vans Dealership'), true);
  assert.equal(isQualifiedTargetCategory('Estate Agency & Lettings'), true);
});

test('Unit 5.98 - Option A qualified category helper rejects disqualified sectors and empty/none values', () => {
  const rejected = [
    '',
    null,
    undefined,
    'None',
    'unknown',
    'Fitted Kitchens & Cabinetry',
    'Investment Fund & Wealth Management',
    'Takeaway & Kebab Shop',
    'B2B SaaS Software Platform',
    'Plumbing & Roofing Contractor',
    'Dental Clinic & Botox Salon',
    'Car Hire & Van Rental',
    'Parked Holding Page'
  ];

  for (const bad of rejected) {
    assert.equal(isQualifiedTargetCategory(bad), false, `Expected rejected category: ${bad}`);
  }
});

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SECTOR_CONFIGS,
  FORBIDDEN_SPAM_WORDS,
  buildPrompt,
  getMockEmail,
} = require("./ai");

test("Unit 5.64: All 18 sectors in SECTOR_CONFIGS define DevCenter agency role, problem, exampleSolution, and example CTA", () => {
  const sectors = Object.keys(SECTOR_CONFIGS);
  assert.equal(sectors.length, 18);

  for (const sector of sectors) {
    const cfg = SECTOR_CONFIGS[sector];
    assert.ok(cfg.role.includes("DevCenter"), `Sector ${sector} role must reference DevCenter`);
    assert.ok(cfg.problem && cfg.problem.length > 10, `Sector ${sector} must define problem`);
    assert.ok(cfg.exampleSolution && cfg.exampleSolution.length > 10, `Sector ${sector} must define exampleSolution`);
    assert.ok(/sample|walkthrough/i.test(cfg.cta), `Sector ${sector} CTA must mention sending a sample or walkthrough`);
  }
});

test("Unit 5.64: buildPrompt instructs casual WhatsApp-style DevCenter agency pitch", () => {
  const prompt = buildPrompt({
    company_name: "Chrono Asset Management Ltd",
    sector: "watch_showroom",
    officer_name: "Khalid Rahman",
  });

  assert.ok(prompt.includes("DevCenter, a custom software and AI automation engineering team"));
  assert.ok(prompt.includes("always use we, us, our"));
  assert.ok(prompt.includes("CLEAN ENGLISH PUNCTUATION, ZERO AI SLOP"));
  assert.ok(prompt.includes("60 and 105 words"));
  assert.ok(prompt.includes("NO NUMBERED LISTS OR BULLETS"));
});

test("Unit 5.64: getMockEmail provides concise DevCenter agency example pitch and zero forbidden spam words across all 18 sectors", () => {
  const sectors = Object.keys(SECTOR_CONFIGS);

  for (const sector of sectors) {
    const mock = getMockEmail({
      company_name: "Test Enterprise Ltd",
      sector,
      officer_name: "John Doe",
    });

    assert.ok(mock.body, `Sector ${sector} mock must have body`);
    assert.ok(mock.subject, `Sector ${sector} mock must have subject`);
    assert.ok(mock.body.includes("DevCenter"), `Sector ${sector} must include DevCenter agency context`);
    assert.ok(/sample|walkthrough/i.test(mock.body), `Sector ${sector} must offer a sample or walkthrough`);

    const beforeSig = mock.body.split("\n\nBest regards,")[0];
    const wordCount = beforeSig.trim().split(/\s+/).length;
    assert.ok(wordCount <= 125, `Sector ${sector} body before signature must be <= 125 words, got ${wordCount}`);

    const fullText = `${mock.subject} ${mock.body}`.toLowerCase();
    for (const word of FORBIDDEN_SPAM_WORDS) {
      const regex = new RegExp(`\\b${word}\\b`, "i");
      assert.ok(
        !regex.test(fullText),
        `Sector ${sector} contains forbidden spam word: "${word}"`
      );
    }
  }
});

test("Unit 5.64: Chrono Asset Management email scenario produces concise WhatsApp-style DevCenter outreach", () => {
  const mock = getMockEmail({
    company_name: "Chrono Asset Management",
    sector: "watch_showroom",
    officer_name: "Khalid",
    website: "https://chronoasset.co.uk",
  });

  assert.ok(mock.body.includes("Hey Khalid,"));
  assert.ok(mock.body.includes("Chrono Asset Management"));
  assert.ok(mock.body.includes("DevCenter"));
  assert.ok(mock.body.includes("Want us to take one of your current listings and send over a finished sample video we generate from it, no call needed?"));
});

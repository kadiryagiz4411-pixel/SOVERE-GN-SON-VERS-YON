/**
 * Public pages must share one commercial story: plan names, prices, refunds, and agency capacity.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const PUBLIC_SURFACES = [
  'src/pages/Features.tsx',
  'src/pages/Pricing.tsx',
  'src/pages/Index.tsx',
  'src/pages/EnterpriseLanding.tsx',
  'src/pages/Refund.tsx',
  'src/pages/Terms.tsx',
  'src/prerender/StaticPages.tsx',
  'src/config/pricing.ts',
  'src/components/landing/PricingSection.tsx',
  'src/i18n/translations.ts',
];

describe('public commercial claims stay consistent', () => {
  test('canonical plan names are Standard, Pro, Elite, Enterprise / Agency and Single Pass', () => {
    const pricing = read('src/config/pricing.ts');
    assert.match(pricing, /name: "Standard"/);
    assert.match(pricing, /name: "Pro"/);
    assert.match(pricing, /name: "Elite"/);
    assert.match(pricing, /name: "Enterprise \/ Agency"/);
    assert.match(pricing, /name: "Single Pass"/);
  });

  test('public surfaces do not revive Starter / Professional / Advanced plan names', () => {
    for (const file of PUBLIC_SURFACES) {
      const text = read(file);
      assert.doesNotMatch(text, /\bStarter plan\b|\bProfessional plan\b|\bAdvanced plan\b/, file);
      assert.doesNotMatch(text, /Starter \/ Professional \/ Advanced/, file);
    }
  });

  test('Features and prerender use the canonical pricing configuration', () => {
    assert.match(read('src/pages/Features.tsx'), /PRICING_TIERS/);
    assert.match(read('src/pages/Features.tsx'), /pricingDisplayName/);
    assert.match(read('src/prerender/StaticPages.tsx'), /PRICING_TIERS/);
    assert.match(read('src/pages/Features.tsx'), /does not offer a voluntary worldwide money-back guarantee/);
  });

  test('no public surface offers a voluntary worldwide 14-day guarantee', () => {
    for (const file of PUBLIC_SURFACES) {
      const text = read(file);
      if (/14-day money-back guarantee/.test(text)) {
        assert.match(text, /does not offer a voluntary worldwide 14-day money-back guarantee/, file);
      }
      assert.doesNotMatch(text, /voluntary 14-day money-back guarantee is included/i, file);
    }
  });

  test('the 2,000 figure is described as an upload queue limit', () => {
    const pricing = read('src/config/pricing.ts');
    assert.match(pricing, /The 2,000 figure is an upload queue limit, not a verified full-batch processing result/);
    assert.match(read('src/pages/EnterpriseLanding.tsx'), /upload queue limit, not a verified full-batch processing result/);
    assert.match(read('src/pages/Features.tsx'), /queue limit of \{MAX_BULK_UPLOAD_FILES/);
    for (const file of PUBLIC_SURFACES) {
      assert.doesNotMatch(read(file), /3,000 resumes per month|3000 resumes per month/i, file);
    }
  });

  test('Features copy does not claim Sovereign submits or closes applications', () => {
    assert.doesNotMatch(read('src/pages/Features.tsx'), /Send, track, and close/);
    assert.doesNotMatch(read('src/i18n/translations.ts'), /Send, track, and close from one place/);
  });
});

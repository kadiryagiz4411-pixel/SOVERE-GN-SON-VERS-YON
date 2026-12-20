/** Launch readiness: the public site must not present invented social proof. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

describe('no fabricated testimonials', () => {
  for (const rel of ['src/pages/Reviews.tsx', 'src/components/landing/ReviewsSection.tsx']) {
    test(`${rel} only renders approved database reviews`, () => {
      const src = read(rel);
      assert.doesNotMatch(src, /FALLBACK_REVIEWS/);
      assert.doesNotMatch(src, /Emily Ludwig|Konstantin Weil|Amara Osei|Hana Ishikawa|squeezylemon|Designlab Berlin|Numerik AG/);
      assert.match(src, /is_approved|\.from\('reviews'\)/);
    });
  }
  test('the reviews page shows an honest empty state', () => {
    assert.match(read('src/pages/Reviews.tsx'), /no-reviews/);
  });
});

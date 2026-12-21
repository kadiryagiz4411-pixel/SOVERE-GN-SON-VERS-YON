// Paddle domain review: public pages must be readable without JavaScript, missing files must be real 404s,
// and marketing copy must not contain invented statistics or outcome guarantees.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { applyPage } from '../scripts/prerenderPublicPages.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const pkg = JSON.parse(read('package.json'));
const vercel = JSON.parse(read('vercel.json'));

test('build runs the public-page prerender after vite build', () => {
  assert.match(pkg.scripts.build, /vite build\s*&&\s*node scripts\/prerenderPublicPages\.mjs/);
});

test('applyPage injects title, description, canonical and markup into the root element', () => {
  const template = '<html><head><title>x</title><meta name="description" content="old" /><link rel="canonical" href="https://sovereignapp.pro" /></head><body><div id="root"></div></body></html>';
  const out = applyPage(template, { path: '/terms', title: 'Terms | Sovereign', description: 'A "quoted" <description>', html: '<h1>Terms</h1>' });
  assert.match(out, /<title>Terms \| Sovereign<\/title>/);
  assert.match(out, /<link rel="canonical" href="https:\/\/sovereignapp\.pro\/terms" \/>/);
  assert.match(out, /content="A &quot;quoted&quot; &lt;description&gt;"/);
  assert.match(out, /<div id="root"><h1>Terms<\/h1><\/div>/);
  assert.throws(() => applyPage('<html><head></head><body></body></html>', { path: '/', title: 't', description: 'd', html: 'h' }), /not found/);
});

test('SPA catch-all rewrite does not swallow /.well-known, /assets, /api or static file extensions', () => {
  const rule = vercel.rewrites.find((r) => r.destination === '/' && r.source !== '/');
  assert.ok(rule, 'catch-all rewrite exists');
  // Vercel path-to-regexp sources with a leading lookahead are plain regular expressions.
  const re = new RegExp(`^${rule.source}$`);
  for (const p of ['/pricing', '/terms', '/dashboard', '/acceptance-rate/google/software-engineer', '/auth/callback']) {
    assert.ok(re.test(p), `${p} should reach the SPA`);
  }
  for (const p of ['/.well-known/apple-developer-merchantid-domain-association', '/assets/missing.js', '/missing.png', '/robots.txt', '/api/health', '/sitemap.xml']) {
    assert.ok(!re.test(p), `${p} must not be rewritten to the SPA shell`);
  }
});

test('prerender entry renders the real legal pages and a static pricing summary from configuration', () => {
  const entry = read('src/prerender/entry.tsx');
  for (const page of ['Terms', 'Privacy', 'Refund', 'Contact']) assert.match(entry, new RegExp(`from '@/pages/${page}'`));
  const pages = read('src/prerender/StaticPages.tsx');
  assert.match(pages, /PRICING_TIERS/);
  assert.match(pages, /MERCHANT_OF_RECORD_STATEMENT/);
  assert.doesNotMatch(pages, /\$\s?\d+\.\d\d/, 'static pricing must come from configuration, not hard-coded prices');
});

const BANNED = [
  /\b89% of Sovereign users/i,
  /\b75% of resumes/i,
  /\b90% of applicants/i,
  /filter 70-90%/i,
  /get hired in 10 seconds/i,
  /stop getting filtered out/i,
  /proposals? that get shortlisted/i,
  /full toolkit for interview callbacks/i,
  /thousands of candidates who use Sovereign/i,
  /rejects \$\{100 - Math\.round/,
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|mjs|json)$/.test(name)) out.push(p);
  }
  return out;
}

test('no invented statistics or outcome claims remain in application copy', () => {
  const root = new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const files = walk(decodeURIComponent(root)).concat(existsSync('vite.config.ts') ? ['vite.config.ts'] : []);
  const hits = [];
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const re of BANNED) if (re.test(text)) hits.push(`${f}: ${re}`);
  }
  assert.deepEqual(hits, []);
});

test('company acceptance-rate pages no longer publish invented third-party metrics', () => {
  const t = read('src/components/seo/AcceptanceRateSEOTemplate.tsx');
  assert.doesNotMatch(t, /\$\{company\.hiring_competitiveness\}\/100/);
  assert.doesNotMatch(t, /\$\{company\.ats_strictness_score\}\/100/);
  assert.doesNotMatch(t, /avg_applications_per_role\.toLocaleString/);
  assert.match(t, /not affiliated with/);
});

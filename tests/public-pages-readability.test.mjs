// Paddle domain review: public pages must be readable without JavaScript, missing files must be real 404s,
// and marketing copy must not contain invented statistics or outcome guarantees.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { applyPage, buildAppShell } from '../scripts/prerenderPublicPages.mjs';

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
  const rule = vercel.rewrites.find((r) => r.destination === '/app-shell');
  assert.ok(rule, 'catch-all rewrite exists');
  // Vercel path-to-regexp sources with a leading lookahead are plain regular expressions.
  const re = new RegExp(`^${rule.source}$`);
  for (const p of ['/pricing', '/terms', '/dashboard', '/acceptance-rate/google/software-engineer', '/auth/callback']) {
    assert.ok(re.test(p), `${p} should reach the SPA`);
  }
  for (const p of ['/.well-known/apple-developer-merchantid-domain-association', '/assets/missing.js', '/missing.png', '/robots.txt', '/api/health', '/sitemap.xml', '/app-shell', '/app-shell.html']) {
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

test('public match-checker labels describe a document comparison', () => {
  assert.match(read('src/components/Header.tsx'), /label: 'Match checker'/);
  assert.doesNotMatch(read('src/components/Header.tsx'), /Fit Score/);
  assert.match(read('src/components/growth/FitScorePanicTester.tsx'), /Check document match/);
  assert.doesNotMatch(read('src/components/growth/FitScorePanicTester.tsx'), /Check Fit Score/);
  assert.match(read('src/prerender/entry.tsx'), /path: '\/fit-score'/);
  assert.match(read('src/prerender/StaticPages.tsx'), /not a hiring probability/);
  assert.doesNotMatch(read('src/components/seo/SEOPageTemplate.tsx'), /62%|Get My Free Score|Top Companies Hiring/);
  assert.match(read('src/components/seo/SEOPageTemplate.tsx'), /noindex=\{type === 'get-hired' \|\| type === 'how-to-get'\}/);
});

test('company acceptance-rate pages no longer publish invented third-party metrics', () => {
  const t = read('src/components/seo/AcceptanceRateSEOTemplate.tsx');
  assert.doesNotMatch(t, /demoScore|Demo Score|companyCompetitiveness/);
  assert.doesNotMatch(t, /\$\{company\.hiring_competitiveness\}\/100/);
  assert.doesNotMatch(t, /\$\{company\.ats_strictness_score\}\/100/);
  assert.doesNotMatch(t, /avg_applications_per_role\.toLocaleString/);
  assert.match(t, /not affiliated with/);
});

// ---- application shell (regression: React routes must never receive the home page HTML) -------------------

const HOME_ONLY = [/Plans and prices/, /not a recruitment agency/, /\$8\.99/, /Kadir Ya/, /ld\+json/, /rel="canonical"/, /property="og:url"/];

test('vercel.json sends React routes to /app-shell and never back to the prerendered home page "/"', () => {
  const spa = vercel.rewrites.filter((r) => !r.source.startsWith('/api/'));
  assert.equal(spa.length, 1);
  assert.equal(spa[0].destination, '/app-shell');
  assert.equal(vercel.rewrites.some((r) => r.destination === '/'), false);
  const re = new RegExp(`^${spa[0].source}$`);
  // the destination itself is excluded, so the rewrite cannot loop
  assert.equal(re.test('/app-shell'), false);
  // prerendered public pages are static files and win over the rewrite; the rewrite is only the fallback
  for (const p of ['/auth', '/cv-builder', '/reviews', '/install', '/dashboard', '/demo']) assert.ok(re.test(p), p);
});

test('buildAppShell keeps an empty #root and drops every home-page-specific head part and the home noscript summary', () => {
  const source = read('index.html');
  assert.match(source, /rel="canonical"/); // the source still carries them: that is what must not reach the shell
  const shell = buildAppShell(source);
  assert.match(shell, /<div id="root"><\/div>/);
  for (const re of HOME_ONLY) assert.doesNotMatch(shell, re, String(re));
  assert.match(shell, /<script type="module"/);
  assert.match(shell, /<noscript><main[^>]*><p>Sovereign needs JavaScript/);
});

test('buildAppShell refuses an already prerendered file', () => {
  assert.throws(() => buildAppShell('<html><body><div id="root"><h1>x</h1></div></body></html>'), /refusing/);
});

test('the prerender script saves the shell before it writes any page and never overwrites it', () => {
  const s = read('scripts/prerenderPublicPages.mjs');
  const shellAt = s.indexOf('writeFileSync(shellPath, shell)');
  const firstPageAt = s.indexOf('writeFileSync(target, html)');
  assert.ok(shellAt > 0 && firstPageAt > shellAt, 'shell must be written first');
  assert.ok(s.indexOf('buildAppShell(original)') < shellAt, 'shell is built from the untouched index.html only');
  assert.match(s, /page\.path === '\/' \? original : shell/);
});

test('titles: routes without their own SEOHead get one in App.tsx', () => {
  const app = read('src/App.tsx');
  for (const [route, title] of [['/auth', 'Sign in'], ['/install', 'Install'], ['/reviews', 'reviews'], ['/cv-builder', 'CV Builder']]) {
    const line = app.split('\n').find((l) => l.includes(`path="${route}"`));
    assert.ok(line && line.includes('<SEOHead') && line.includes(title) && line.includes(`canonical="https://sovereignapp.pro${route}"`), route);
  }
});

const built = existsSync(new URL('../dist/app-shell.html', import.meta.url));
test('built output (when dist exists): shell is empty, pages keep their own content', { skip: built ? false : 'dist not built' }, () => {
  const shell = read('dist/app-shell.html');
  assert.match(shell, /<div id="root"><\/div>/);
  for (const re of HOME_ONLY) assert.doesNotMatch(shell, re, String(re));
  const expectations = {
    'dist/index.html': [/\$8\.99/, /<link rel="canonical" href="https:\/\/sovereignapp\.pro" \/>/, /<title>Sovereign: AI CV builder/],
    'dist/pricing/index.html': [/\$178\.99/, /<link rel="canonical" href="https:\/\/sovereignapp\.pro\/pricing" \/>/, /<title>Pricing \| Sovereign/],
    'dist/features/index.html': [/Enterprise \/ Agency/, /canonical" href="https:\/\/sovereignapp\.pro\/features"/],
    'dist/terms/index.html': [/Merchant of Record/, /canonical" href="https:\/\/sovereignapp\.pro\/terms"/, /Seller legal name/],
    'dist/privacy/index.html': [/canonical" href="https:\/\/sovereignapp\.pro\/privacy"/, /Privacy/],
    'dist/refund/index.html': [/canonical" href="https:\/\/sovereignapp\.pro\/refund"/, /statutory withdrawal/i],
    'dist/contact/index.html': [/canonical" href="https:\/\/sovereignapp\.pro\/contact"/, /Contact/],
  };
  for (const [file, res] of Object.entries(expectations)) {
    const html = read(file);
    assert.doesNotMatch(html, /<div id="root"><\/div>/, file);
    for (const re of res) assert.match(html, re, `${file} ${re}`);
  }
  // the non-home pages do not carry the home summary either
  assert.doesNotMatch(read('dist/terms/index.html'), /Plans and prices \(USD/);
});

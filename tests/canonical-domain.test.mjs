/**
 * One canonical production origin: https://sovereignapp.pro.
 *
 * www redirects to it, every application-owned URL uses it, the Paddle webhook
 * is the apex path, and no old Vercel/Lovable/preview URL is baked into a
 * production flow. The Supabase OAuth callback is deliberately a Supabase URL
 * and is not rewritten to the application domain.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const CANONICAL = 'https://sovereignapp.pro';
const WWW = 'https://www.sovereignapp.pro';

process.env.SUPABASE_URL = 'https://sandbox.supabase.test';
const checkout = await import('../server/billing/checkout.ts');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!['node_modules', 'dist', '.git'].includes(entry.name)) walk(full, out); } else out.push(full);
  }
  return out;
}

describe('www redirects to the apex', () => {
  const cfg = JSON.parse(read('vercel.json'));
  test('vercel.json permanently redirects www and retired Production Vercel hosts to the apex while leaving the mutable checkout alias directly reachable', () => {
    const rules = cfg.redirects.filter((r) => r.has?.some((h) => h.type === 'host'));
    const hosts = rules.map((rule) => rule.has[0].value);
    assert.deepEqual(hosts, [
      'www.sovereignapp.pro',
      'sovere-gn-son-vers-yon-git-main-kadiryagiz4411-2809s-projects.vercel.app',
      'sovere-gn-son-vers-chml46895-kadiryagiz4411-2809s-projects.vercel.app',
    ]);
    assert.equal(
      hosts.includes('sovere-gn-son-vers-yon-kadiryagiz4411-2809s-projects.vercel.app'),
      false,
      'stable project alias must stay reachable without a 308 redirect so Paddle checkout and compliance pages can be served on it',
    );
    for (const rule of rules) {
      assert.equal(rule.destination, `${CANONICAL}/$1`);
      assert.equal(rule.source, '/(.*)');
      assert.equal(rule.permanent, true);
      assert.equal(rule.destination.includes('?'), false, 'destination must not replace the incoming query string');
    }
    assert.ok(!hosts.some((host) => host.includes('*') || host.endsWith('.vercel.app') && host.startsWith('*.')), 'preview hosts must not be matched by a wildcard');
    assert.ok(!hosts.some((host) => host.includes('git-') && !host.includes('git-main')), 'preview git hosts must stay off the production redirect list');
  });

  test('the in-browser guard serves the apex and previews, and sends Production Vercel hosts and www to the apex', () => {
    const html = read('index.html');
    const script = html.slice(html.indexOf('<script>') + 8, html.indexOf('</script>'));
    assert.ok(!script.includes("host === 'www.sovereignapp.pro'"), 'www must not be treated as a served host');
    assert.match(script, /productionDeploy/);
    assert.match(script, /host\.endsWith\('\.vercel\.app'\) && !productionDeploy/);
    assert.match(script, /location\.replace\('https:\/\/sovereignapp\.pro' \+ location\.pathname \+ location\.search \+ location\.hash\)/);
    assert.ok(!script.includes('location.replace(\'https://www.'));
    assert.match(html, /<link rel="canonical" href="https:\/\/sovereignapp\.pro" \/>/);
    const main = read('src/main.tsx');
    assert.match(main, /deployEnv === 'production' && host\.endsWith\('\.vercel\.app'\)/);
    assert.match(main, /https:\/\/sovereignapp\.pro' \+ window\.location\.pathname \+ window\.location\.search \+ window\.location\.hash/);
    const vite = read('vite.config.ts');
    assert.match(vite, /transformIndexHtml/);
    assert.match(vite, /%VITE_VERCEL_ENV%/);
    assert.match(vite, /VERCEL_ENV/);
    assert.match(vite, /VERCEL_TARGET_ENV/);
  });
});

describe('application-owned URLs', () => {
  const files = [
    'src/lib/plans.ts', 'src/lib/checkout.ts', 'src/lib/monsterScore.ts',
    'src/components/profile/UserStatsCard.tsx', 'src/components/dashboard/SuccessSnapshot.tsx',
    'supabase/functions/manage-subscription/index.ts', 'server/billing/checkout.ts',
    'public/extension/config.js', 'public/extension/sidepanel.js', 'public/extension/sidepanel.html',
    'public/robots.txt', 'public/sitemap.xml', 'server/affiliate/me.ts',
  ];

  test('none of them points at www', () => {
    for (const rel of files) {
      const src = read(rel);
      // The www host may only appear where it is mapped TO the apex.
      const stripped = src.replace(/hostname === 'www\.sovereignapp\.pro'/g, '').replace(/host === 'www\.sovereignapp\.pro'/g, '');
      assert.ok(!stripped.includes('www.sovereignapp.pro'), `${rel} still references www.sovereignapp.pro`);
    }
  });

  test('no source file hard-codes a Vercel deployment, Lovable or preview URL', () => {
    const offenders = [];
    for (const dir of ['src', 'server', 'api', 'public/extension', 'supabase/functions']) {
      for (const file of walk(path.join(root, dir))) {
        if (!/\.(ts|tsx|js|mjs|html|json)$/.test(file)) continue;
        const text = fs.readFileSync(file, 'utf8');
        if (/[a-z0-9-]+\.vercel\.app|lovable\.app|lovableproject\.com|sovere-gn-son/i.test(text)) offenders.push(path.relative(root, file));
      }
    }
    assert.deepEqual(offenders, []);
  });

  test('the extension talks to the apex only', () => {
    const cfgSrc = read('public/extension/config.js');
    assert.match(cfgSrc, /const API_BASE_URL = 'https:\/\/sovereignapp\.pro';/);
    assert.match(cfgSrc, /hostname === 'www\.sovereignapp\.pro'\) url\.hostname = 'sovereignapp\.pro'/);
  });

  test('the production env check accepts only the apex as VITE_APP_URL', () => {
    assert.match(read('scripts/checkProductionEnv.mjs'), /CANONICAL_ORIGINS = \['https:\/\/sovereignapp\.pro'\]/);
  });
});

describe('server-issued origin', () => {
  const saved = process.env.PADDLE_ENV;
  afterEach(() => { if (saved === undefined) delete process.env.PADDLE_ENV; else process.env.PADDLE_ENV = saved; });
  const req = (host) => new Request('https://x.test/api/billing/checkout', { headers: { host } });

  test('in production it is always the canonical origin, whatever the Host header says', () => {
    process.env.PADDLE_ENV = 'production';
    for (const host of ['www.sovereignapp.pro', 'sovereignapp.pro', 'sovere-gn-son-vers-2y9apxhko-team.vercel.app', 'evil.example']) {
      assert.equal(checkout.originFrom(req(host)), CANONICAL, host);
    }
  });

  test('outside production the apex and www map to the apex and previews keep their own host', () => {
    delete process.env.PADDLE_ENV;
    assert.equal(checkout.originFrom(req('www.sovereignapp.pro')), CANONICAL);
    assert.equal(checkout.originFrom(req('sovereignapp.pro')), CANONICAL);
    assert.equal(checkout.originFrom(req('preview-abc.vercel.app')), 'https://preview-abc.vercel.app');
    assert.equal(checkout.originFrom(req('localhost:3000')), 'http://localhost:3000');
  });

  test('live checkout is refused on preview hosts and allowed only on the sales hosts', () => {
    process.env.PADDLE_ENV = 'production';
    assert.equal(checkout.liveCheckoutHostAllowed(req('sovereignapp.pro')), true);
    assert.equal(checkout.liveCheckoutHostAllowed(req('www.sovereignapp.pro')), true);
    assert.equal(checkout.liveCheckoutHostAllowed(req('preview-abc.vercel.app')), false);
    assert.equal(checkout.liveCheckoutHostAllowed(req('evil.example')), false);
    delete process.env.PADDLE_ENV;
    assert.equal(checkout.liveCheckoutHostAllowed(req('preview-abc.vercel.app')), true);
    assert.match(read('src/lib/paddleClient.ts'), /host === 'sovereignapp\.pro' \|\| host === 'www\.sovereignapp\.pro'/);
  });
});

describe('Paddle and OAuth', () => {
  test('checkout and portal send no hard-coded return URL: the dashboard default payment link decides', () => {
    for (const rel of ['server/billing/checkout.ts', 'server/_lib/paddle.ts', 'server/billing/portal.ts']) {
      assert.doesNotMatch(read(rel), /success_?url|return_?url|cancel_?url/i, rel);
    }
    assert.match(read('src/lib/paddleClient.ts'), /window\.location\.assign\(`\/welcome\?payment=success/);
  });

  test('the release guide names the apex webhook and Default payment link', () => {
    const doc = read('docs/PRODUCTION_RELEASE.md');
    assert.ok(doc.includes(`${CANONICAL}/api/billing/webhook`));
    assert.ok(doc.includes(`Default payment link: \`${CANONICAL}/pricing\``));
    assert.ok(!doc.includes(`${WWW}/api/billing/webhook`));
  });

  test('Google OAuth returns to the visitor origin and the callback stays the Supabase URL', () => {
    const oauth = read('src/lib/oauth.ts');
    assert.match(oauth, /redirectTo: oauthRedirectUrl\(\)/);
    assert.match(read('src/lib/guestMode.ts'), /return `\$\{window\.location\.origin\}\/auth`;/);
    const doc = read('docs/PRODUCTION_RELEASE.md');
    assert.match(doc, /https:\/\/tgexkepjmxydhmahhcnd\.supabase\.co\/auth\/v1\/callback/);
    assert.doesNotMatch(doc, /Authorized redirect URI\*\*: `https:\/\/(www\.)?sovereignapp\.pro/);
  });
});

describe('SPA fallback is a neutral application shell', () => {
  test('the catch-all rewrite targets /app-shell, not the prerendered home page', () => {
    const rewrites = JSON.parse(read('vercel.json')).rewrites;
    const spa = rewrites.find((r) => !r.source.startsWith('/api/'));
    assert.equal(spa.destination, '/app-shell');
    assert.equal(rewrites.some((r) => r.destination === '/'), false);
  });
});

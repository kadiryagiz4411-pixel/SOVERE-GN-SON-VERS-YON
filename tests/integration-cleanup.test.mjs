import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const authErrors = await import('../src/lib/authErrors.ts');
const guest = await import('../src/lib/guestMode.ts');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', '.vercel', '.temp'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

test('no live code, config or dependency refers to Lemon Squeezy', () => {
  const targets = ['src', 'server', 'api', 'public', 'supabase/functions'].map((d) => path.join(root, d));
  const files = targets.filter((d) => fs.existsSync(d)).flatMap((d) => walk(d));
  for (const rel of ['package.json', 'vercel.json', 'vite.config.ts', '.env.example']) files.push(path.join(root, rel));
  const pattern = /lemon\s?squeez|lemonsqueezy|lmsqzy|LEMON_|\bls_(subscription|invoice|customer)_id\b/i;
  const offenders = files
    .filter((f) => fs.existsSync(f) && !/\.(png|jpe?g|webp|ico|svg|woff2?)$/i.test(f))
    // The generated Database type mirrors historical columns that still exist in the table.
    .filter((f) => !f.endsWith(path.join('integrations', 'supabase', 'types.ts')))
    .filter((f) => pattern.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(root, f));
  assert.deepEqual(offenders, []);
});

test('the stale copies of the old app are gone', () => {
  assert.equal(fs.existsSync(path.join(root, 'supabase', 'scripts', 'public')), false);
  assert.equal(fs.existsSync(path.join(root, 'supabase', 'functions', 'app.js')), false);
});

test('server and edge code never read a browser-exposed OpenAI key', () => {
  const files = ['server', 'supabase/functions'].flatMap((d) => walk(path.join(root, d)))
    .filter((f) => /\.(ts|js|mjs)$/.test(f));
  const offenders = files
    .filter((f) => /(VITE|NEXT_PUBLIC)_OPENAI/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(root, f));
  assert.deepEqual(offenders, []);
});

test('OAuth and reset return to the origin the visitor is on, with no www rewrite', () => {
  const previous = globalThis.window;
  try {
    for (const origin of ['https://sovereignapp.pro', 'https://www.sovereignapp.pro', 'http://localhost:5173']) {
      globalThis.window = { location: { origin } };
      assert.equal(guest.oauthRedirectUrl(), `${origin}/auth`);
    }
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test('auth errors are explained without hiding that they are failures', () => {
  const { describeAuthError } = authErrors;
  assert.match(describeAuthError({ message: 'captcha verification process failed', code: 'captcha_failed' }), /CAPTCHA/);
  assert.match(describeAuthError({ message: 'Unsupported provider: provider is not enabled' }), /not enabled/);
  assert.match(describeAuthError({ message: 'Failed to fetch' }), /Could not reach/);
  assert.equal(describeAuthError({ message: 'Invalid login credentials' }), 'Invalid email or password.');
  assert.equal(describeAuthError(null), 'Sign-in failed. Please try again.');
});

test('a failed OAuth callback is read from the query or the hash and can be stripped', () => {
  const { readAuthCallbackError, stripAuthCallbackError } = authErrors;
  assert.equal(readAuthCallbackError('', ''), null);
  const fromQuery = readAuthCallbackError('?error=server_error&error_code=unexpected_failure&error_description=Unable+to+exchange+external+code', '');
  assert.match(fromQuery.message, /Unable to exchange external code/);
  const fromHash = readAuthCallbackError('', '#error=access_denied&error_code=captcha_failed&error_description=captcha+failed');
  assert.match(fromHash.message, /CAPTCHA/);
  const url = new URL('https://x.test/auth?error=server_error&error_description=a&keep=1#error=access_denied&error_code=x');
  assert.equal(stripAuthCallbackError(url), '/auth?keep=1');
});

test('the billing portal names missing server configuration instead of a misleading 401 or 409', async () => {
  const names = ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
  const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  for (const n of names) delete process.env[n];
  try {
    const portal = (await import('../server/billing/portal.ts')).POST;
    const res = await portal(new Request('https://x.test/api/billing/portal', { method: 'POST' }));
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'server_not_configured');
    assert.deepEqual(body.missing, ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']);
  } finally {
    for (const n of names) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
  }
});

// ───────────────────────── AppSumo is discontinued ─────────────────────────

const planRank = await import('../src/lib/planRank.ts');
const displayTier = await import('../src/lib/displayTier.ts');
const plansLib = await import('../src/lib/plans.ts');
const paywall = await import('../src/lib/paywall.ts');

const LEGACY_LABELS = ['appsumo_tier1', 'appsumo_tier2', 'appsumo_tier3', 'appsumo_b2b', 'appsumo_lifetime'];

test('legacy AppSumo plan labels grant no feature rank, paid plan or display tier', () => {
  for (const label of LEGACY_LABELS) {
    assert.equal(planRank.planFeatureRank({ plan_type: label }), 0, label);
    assert.equal(planRank.planFeatureRank({ subscription_tier: label }), 0, label);
    assert.equal(plansLib.isPaidPlan(label), false, label);
    const shown = displayTier.resolveDisplayTier({ planType: label });
    assert.equal(shown.isPaid, false, label);
    assert.equal(shown.id, 'free', label);
  }
  // 'appsumo_b2b' contains "b2b": it must not read as Enterprise B2B.
  assert.equal(displayTier.resolveDisplayTier({ subscriptionTier: 'appsumo_b2b' }).label, 'Free');
});

test('real paid plans still resolve, and a free account is labelled Free (not "Standart")', () => {
  assert.equal(planRank.planFeatureRank({ plan_type: 'standard' }), 1);
  assert.equal(planRank.planFeatureRank({ plan_type: 'pro' }), 2);
  assert.equal(planRank.planFeatureRank({ plan_type: 'elite' }), 3);
  assert.equal(planRank.planFeatureRank({ plan_type: 'B2B_ENTERPRISE' }), 3);
  assert.equal(displayTier.resolveDisplayTier({}).label, 'Free');
  assert.equal(displayTier.resolveDisplayTier({ planType: 'standard' }).label, 'Standard');
});

test('the paywall has no lifetime-deal exemption', () => {
  const lapsed = { planType: 'appsumo_tier3', subscriptionTier: 'appsumo_tier3', subscriptionStatus: 'canceled', remainingCredits: 50 };
  assert.equal(paywall.resolvePaywall(lapsed).kind, 'saas_renew');
  assert.equal(paywall.resolvePaywall({ planType: 'appsumo_tier1', remainingCredits: 0 }).kind, 'saas_upgrade');
});

test('no active AppSumo entitlement, redemption or extension code remains', () => {
  const roots = ['src', 'server', 'api', 'supabase/functions', 'public/extension'].map((d) => path.join(root, d));
  const files = roots.filter((d) => fs.existsSync(d)).flatMap((d) => walk(d))
    .filter((f) => /\.(ts|tsx|js|mjs|html)$/.test(f))
    .filter((f) => !f.endsWith(path.join('integrations', 'supabase', 'types.ts')));
  const pattern = /appsumo_tier|appsumo_plan|appsumo_codes|is_appsumo|isAppsumo|appsumoTier|appsumoPlan|appsumoLicens|readAppsumo|redeem_appsumo|APPSUMO_|appsumo_license/;
  const offenders = [];
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      const trimmed = line.trim();
      if (/^(\/\/|\*|\/\*)/.test(trimmed)) return; // comments may explain the removal
      if (pattern.test(line)) offenders.push(`${path.relative(root, f)}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
  assert.equal(fs.existsSync(path.join(root, 'scripts', 'generateSovLicenseCodes.mjs')), false);
  assert.equal(fs.existsSync(path.join(root, 'src', 'config', 'appsumo.ts')), false);
});

test('the extension offers Google sign-in only (no LinkedIn login)', () => {
  const html = fs.readFileSync(path.join(root, 'public', 'extension', 'sidepanel.html'), 'utf8');
  assert.equal(/provider=linkedin/i.test(html), false);
  assert.equal(/guestLinkedin/.test(html), false);
});

test('the AppSumo migration closes new redemption and preserves legitimate holders (no revocation)', () => {
  const sql = fs.readFileSync(path.join(root, 'supabase', 'migration-drafts', '20261221010000_appsumo_close_redemption_preserve_holders.sql'), 'utf8');
  const code = sql.replace(/--.*$/gm, '');
  for (const fn of ['redeem_appsumo_code', 'generate_appsumo_codes', 'refresh_appsumo_monthly_credits', 'redeem_stacking_code']) {
    assert.ok(sql.includes(`'${fn}'`), fn);
  }
  assert.match(code, /REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated/);
  assert.match(code, /APPSUMO_REDEMPTION_CLOSED/);
  // The predicate answers from the trusted column, never "always false".
  assert.match(code, /is_appsumo_lifetime_profile\(p_row public\.profiles\)[\s\S]*COALESCE\(p_row\.legacy_lifetime_tier, 0\) >= 1/);
  assert.equal(/SELECT false\s*\n\$\$/.test(code), false);
  // Seeded only from a redeemed code, never from a profile flag.
  assert.match(code, /COALESCE\(j->>'is_redeemed', 'false'\)::boolean OR lower\(COALESCE\(j->>'status', ''\)\) = 'redeemed'/);
  assert.equal(/DROP (TABLE|COLUMN)|DELETE FROM|TRUNCATE/i.test(code), false, 'nothing is dropped or deleted');
});
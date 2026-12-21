#!/usr/bin/env node
/**
 * Production environment preflight. Read-only: it never calls Paddle, Supabase or any network.
 * It validates the SHAPE of the values and that nothing from Sandbox leaked into Production.
 * Values are never printed - only variable names and PASS / FAIL.
 *
 *   node scripts/checkProductionEnv.mjs --file .env.production.pulled
 *   (vercel env pull .env.production.pulled --environment=production)
 *
 * Without --file the current process environment is checked.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const PRODUCTION_SUPABASE_REF = 'tgexkepjmxydhmahhcnd';
export const SANDBOX_SUPABASE_REF = 'wnhbcljjbsmdjyyrhljd';
// The apex is the single canonical production origin; www redirects to it.
export const CANONICAL_ORIGINS = ['https://sovereignapp.pro'];

const PRICE_SLOTS = [
  ['PADDLE_PRICE_STARTER_MONTHLY', 'PADDLE_PRICE_STANDARD_MONTHLY'],
  ['PADDLE_PRICE_STARTER_ANNUAL', 'PADDLE_PRICE_STANDARD_ANNUAL'],
  ['PADDLE_PRICE_PRO_MONTHLY'],
  ['PADDLE_PRICE_PRO_ANNUAL'],
  ['PADDLE_PRICE_ELITE_MONTHLY'],
  ['PADDLE_PRICE_ELITE_ANNUAL'],
  ['PADDLE_PRICE_AGENCY_MONTHLY', 'PADDLE_PRICE_ENTERPRISE_MONTHLY'],
  ['PADDLE_PRICE_AGENCY_ANNUAL', 'PADDLE_PRICE_ENTERPRISE_ANNUAL'],
  ['PADDLE_PRICE_SINGLE_PASS', 'PADDLE_PRICE_PASS'],
];

export function parseEnvFile(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

function jwtRef(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.ref === 'string' ? payload.ref : null;
  } catch {
    return null;
  }
}

function hostRef(url) {
  try {
    const host = new URL(url).hostname;
    const m = /^([a-z0-9]{20})\.supabase\.co$/.exec(host);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/** Returns [{ name, ok, level, note }]. level is 'error' (blocks release) or 'warn'. */
export function checkProductionEnv(env, { expectRef = PRODUCTION_SUPABASE_REF } = {}) {
  const results = [];
  const check = (name, ok, note, level = 'error') => results.push({ name, ok: Boolean(ok), level, note });
  const get = (name) => String(env[name] ?? '').trim();
  const first = (names) => names.map(get).find(Boolean) || '';

  // Paddle environment
  check('PADDLE_ENV', get('PADDLE_ENV') === 'production', 'must be exactly "production"');
  check('VITE_PADDLE_ENV', get('VITE_PADDLE_ENV') === 'production', 'must be exactly "production" (needs a rebuild when changed)');
  const token = get('VITE_PADDLE_CLIENT_TOKEN');
  check('VITE_PADDLE_CLIENT_TOKEN', /^live_[A-Za-z0-9]+$/.test(token), 'must be a Paddle LIVE client token (live_...), never test_');
  const apiKey = get('PADDLE_API_KEY');
  check('PADDLE_API_KEY', /^pdl_live_/.test(apiKey), 'must be a Paddle LIVE API key (pdl_live_...), never pdl_sdbx_');
  check('PADDLE_WEBHOOK_SECRET', /^pdl_ntfset_/.test(get('PADDLE_WEBHOOK_SECRET')),
    'must be the notification destination secret of the LIVE destination (pdl_ntfset_...)');

  // Price IDs
  const seen = new Map();
  for (const slot of PRICE_SLOTS) {
    const value = first(slot);
    check(slot[0], /^pri_[a-z0-9]{20,}$/i.test(value), 'must be a Paddle Price ID (pri_...), not a Product ID (pro_...)');
    if (value) seen.set(value, [...(seen.get(value) || []), slot[0]]);
  }
  const dupes = [...seen.values()].filter((names) => names.length > 1);
  check('PADDLE_PRICE_* uniqueness', dupes.length === 0, `each plan/cycle needs its own price; shared: ${dupes.map((d) => d.join('=')).join('; ')}`);

  // Supabase
  const url = get('SUPABASE_URL');
  const viteUrl = get('VITE_SUPABASE_URL');
  check('SUPABASE_URL', hostRef(url) === expectRef, `must be the Production project (${expectRef}.supabase.co)`);
  check('VITE_SUPABASE_URL', viteUrl === url && hostRef(viteUrl) === expectRef, 'must equal SUPABASE_URL (Production project)');
  check('SANDBOX project not referenced',
    ![url, viteUrl].some((u) => u.includes(SANDBOX_SUPABASE_REF)) &&
      ![get('SUPABASE_ANON_KEY'), get('VITE_SUPABASE_ANON_KEY'), get('SUPABASE_SERVICE_ROLE_KEY')].some((k) => jwtRef(k) === SANDBOX_SUPABASE_REF),
    'a Sandbox Supabase URL or key is present');
  const anon = get('SUPABASE_ANON_KEY');
  const viteAnon = first(['VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY']);
  check('SUPABASE_ANON_KEY', anon && jwtRef(anon) === expectRef, 'must be the Production anon key');
  check('VITE_SUPABASE_ANON_KEY', viteAnon && viteAnon === anon, 'must equal SUPABASE_ANON_KEY');
  const service = get('SUPABASE_SERVICE_ROLE_KEY');
  check('SUPABASE_SERVICE_ROLE_KEY', service && jwtRef(service) === expectRef && service !== anon, 'must be the Production service-role key');
  check('No service-role key in a VITE_ variable', !Object.entries(env).some(([k, v]) => k.startsWith('VITE_') && v && v === service && service), 'would ship to every visitor');

  // AI + guest quota + owner
  check('OPENAI_API_KEY', get('OPENAI_API_KEY').length > 20, 'server-side OpenAI key is required for AI features');
  check('No public OpenAI key', !Object.keys(env).some((k) => /^(VITE|NEXT_PUBLIC)_.*OPEN_?AI/i.test(k) && get(k)), 'a VITE_/NEXT_PUBLIC_ OpenAI key would ship to the browser');
  const guestSecret = get('GUEST_QUOTA_SECRET');
  const reused = ['SUPABASE_SERVICE_ROLE_KEY', 'OPENAI_API_KEY', 'PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET'].some((n) => get(n) && get(n) === guestSecret);
  check('GUEST_QUOTA_SECRET', guestSecret.length >= 32 && !reused, 'at least 32 characters and not reused from another secret');
  check('OWNER_EMAILS', /@/.test(get('OWNER_EMAILS')), 'comma-separated confirmed owner emails (server-side)');

  // Domain
  const appUrl = get('VITE_APP_URL').replace(/\/+$/, '');
  check('VITE_APP_URL', CANONICAL_ORIGINS.includes(appUrl), `must be one of ${CANONICAL_ORIGINS.join(' or ')}`, 'warn');
  check('No localhost / preview origin baked in', ![appUrl, viteUrl].some((v) => /localhost|127\.0\.0\.1|\.vercel\.app/.test(v)), 'a non-production origin is configured');

  return results;
}

function main() {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf('--file');
  const refIdx = args.indexOf('--expect-ref');
  const env = fileIdx >= 0 ? parseEnvFile(readFileSync(args[fileIdx + 1], 'utf8')) : process.env;
  const results = checkProductionEnv(env, refIdx >= 0 ? { expectRef: args[refIdx + 1] } : undefined);
  let errors = 0;
  for (const r of results) {
    const tag = r.ok ? 'PASS' : r.level === 'warn' ? 'WARN' : 'FAIL';
    if (!r.ok && r.level !== 'warn') errors += 1;
    console.log(`${tag}  ${r.name}${r.ok ? '' : `  - ${r.note}`}`);
  }
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed, ${errors} blocking failure(s).`);
  process.exit(errors ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();

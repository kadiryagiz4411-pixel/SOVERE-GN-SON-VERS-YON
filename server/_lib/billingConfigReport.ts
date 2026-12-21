/**
 * Billing configuration report. It answers "what is wrong with the deployment's billing configuration"
 * with variable NAMES, booleans and fixed phrases only. A value is never returned or logged.
 */
import { firstEnv } from './env.js';
import { checkPaddleEnvironment, looksMalformed } from './paddleEnv.js';
import { isPaddlePriceId, paddleApiKey, paddleWebhookSecret } from './paddle.js';

export interface ConfigItem {
  name: string;
  required: boolean;
  present: boolean;
  status: 'ok' | 'missing' | 'invalid';
  note?: string;
}

/** Plan -> cycle -> the variable names the checkout accepts, in lookup order (server/_lib/paddle.ts priceKeys). */
export const PRICE_VARIABLES: Record<string, Record<string, string[]>> = {
  standard: {
    monthly: ['PADDLE_PRICE_STARTER_MONTHLY', 'PADDLE_PRICE_STANDARD_MONTHLY'],
    yearly: ['PADDLE_PRICE_STARTER_ANNUAL', 'PADDLE_PRICE_STANDARD_ANNUAL'],
  },
  pro: { monthly: ['PADDLE_PRICE_PRO_MONTHLY'], yearly: ['PADDLE_PRICE_PRO_ANNUAL'] },
  elite: { monthly: ['PADDLE_PRICE_ELITE_MONTHLY'], yearly: ['PADDLE_PRICE_ELITE_ANNUAL'] },
  enterprise: {
    monthly: ['PADDLE_PRICE_AGENCY_MONTHLY', 'PADDLE_PRICE_ENTERPRISE_MONTHLY'],
    yearly: ['PADDLE_PRICE_AGENCY_ANNUAL', 'PADDLE_PRICE_ENTERPRISE_ANNUAL'],
  },
  single_pass: { once: ['PADDLE_PRICE_SINGLE_PASS', 'PADDLE_PRICE_PASS'] },
};

function item(name: string, required: boolean, value: string, check?: (v: string) => string | null): ConfigItem {
  if (!value) return { name, required, present: false, status: required ? 'missing' : 'ok' };
  const problem = check ? check(value) : null;
  return problem
    ? { name, required, present: true, status: 'invalid', note: problem }
    : { name, required, present: true, status: 'ok' };
}

function supabaseHost(raw: string): string | null {
  if (!raw || looksMalformed(raw)) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.hostname : null;
  } catch {
    return null;
  }
}

export interface BillingConfigReport {
  checkoutReady: boolean;
  deployment: string;
  paddleEnvironment: string;
  items: ConfigItem[];
  plans: Record<string, Record<string, { configured: boolean; variable: string | null; status: 'ok' | 'missing' | 'invalid' }>>;
}

export function buildBillingConfigReport(): BillingConfigReport {
  const env = checkPaddleEnvironment();
  const items: ConfigItem[] = [];

  for (const name of ['PADDLE_ENV', 'VITE_PADDLE_ENV']) {
    items.push(item(name, true, firstEnv(name), (v) => {
      const value = v.toLowerCase();
      if (value === 'sandbox' || value === 'production') return null;
      return looksMalformed(v) ? 'contains quotes, spaces, "=" or pasted text' : 'must be "sandbox" or "production"';
    }));
  }
  items.push({
    name: 'Paddle environment (all declared values agree, key prefix matches)',
    required: true,
    present: env.ok || Boolean(firstEnv('PADDLE_ENV')),
    status: env.ok ? 'ok' : 'invalid',
    ...(env.ok ? {} : { note: env.reason }),
  });

  const key = paddleApiKey();
  items.push(item('PADDLE_API_KEY', true, key, (v) => {
    if (looksMalformed(v)) return 'contains quotes, spaces, "=" or pasted text';
    return null;
  }));
  if (key) {
    const kind = key.startsWith('pdl_live_') ? 'live' : key.startsWith('pdl_sdbx_') ? 'sandbox' : 'unrecognised prefix';
    items[items.length - 1].note = `key type: ${kind}`;
  }

  const token = firstEnv('VITE_PADDLE_CLIENT_TOKEN');
  items.push(item('VITE_PADDLE_CLIENT_TOKEN', true, token, (v) => {
    if (looksMalformed(v)) return 'contains quotes, spaces, "=" or pasted text';
    const want = env.ok ? (env.env === 'production' ? 'live_' : 'test_') : '';
    if (want && !v.startsWith(want)) return `must start with ${want} for the ${env.ok ? env.env : ''} environment`;
    return null;
  }));

  items.push(item('PADDLE_WEBHOOK_SECRET', true, paddleWebhookSecret(), (v) => (looksMalformed(v) ? 'contains quotes, spaces, "=" or pasted text' : null)));

  const plans: BillingConfigReport['plans'] = {};
  for (const [plan, cycles] of Object.entries(PRICE_VARIABLES)) {
    plans[plan] = {};
    for (const [cycle, names] of Object.entries(cycles)) {
      const present = names.find((n) => firstEnv(n));
      if (!present) {
        plans[plan][cycle] = { configured: false, variable: null, status: 'missing' };
        items.push({ name: names[0], required: true, present: false, status: 'missing', note: names.length > 1 ? `alias accepted: ${names[1]}` : undefined });
        continue;
      }
      const valid = isPaddlePriceId(firstEnv(present));
      plans[plan][cycle] = { configured: valid, variable: present, status: valid ? 'ok' : 'invalid' };
      items.push({
        name: present,
        required: true,
        present: true,
        status: valid ? 'ok' : 'invalid',
        ...(valid ? {} : { note: 'must be a Paddle Price ID (pri_...), not a Product ID (pro_...) or pasted text' }),
      });
    }
  }

  // Server-side Supabase access: a malformed URL breaks sign-in verification, the webhook and the portal.
  const serverUrl = firstEnv('SUPABASE_URL');
  const publicUrl = firstEnv('VITE_SUPABASE_URL');
  const serverHost = supabaseHost(serverUrl || publicUrl);
  items.push(item('SUPABASE_URL', true, serverUrl || publicUrl, () => (serverHost && serverHost.endsWith('.supabase.co') ? null : 'is not a clean https://<ref>.supabase.co URL (quotes, spaces or pasted text?)')));
  if (serverUrl && publicUrl) {
    const same = supabaseHost(serverUrl) === supabaseHost(publicUrl);
    items.push({ name: 'SUPABASE_URL matches VITE_SUPABASE_URL', required: true, present: true, status: same ? 'ok' : 'invalid', ...(same ? {} : { note: 'the server and the browser point at different Supabase projects' }) });
  }
  items.push(item('SUPABASE_SERVICE_ROLE_KEY', true, firstEnv('SUPABASE_SERVICE_ROLE_KEY'), (v) => (looksMalformed(v) ? 'contains quotes, spaces, "=" or pasted text' : null)));
  items.push(item('SUPABASE_ANON_KEY', true, firstEnv('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_PUBLISHABLE_KEY'), (v) => (looksMalformed(v) ? 'contains quotes, spaces, "=" or pasted text' : null)));

  const pricesOk = Object.values(plans).every((cycles) => Object.values(cycles).every((c) => c.configured));
  // Mirrors paddleConfigured() (API key + valid environment) plus a valid Price ID for every plan.
  const checkoutReady = env.ok && Boolean(key) && pricesOk;

  return {
    checkoutReady,
    deployment: firstEnv('VERCEL_ENV') || 'unknown',
    paddleEnvironment: env.ok ? (env.env as string) : 'invalid',
    items,
    plans,
  };
}

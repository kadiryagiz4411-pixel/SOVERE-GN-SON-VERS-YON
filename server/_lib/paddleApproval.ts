/**
 * Live checkout stays closed until Paddle has approved both the seller onboarding
 * and the sovereignapp.pro checkout domain. Sandbox checkout is not gated here.
 * The check is read-only. A failed or unreadable Paddle response keeps checkout closed.
 * Nothing in this module returns a secret or treats a pending review as approved.
 */
import { checkPaddleEnvironment } from './paddleEnv.js';
import { paddleApiBase, paddleApiKey, paddleConfigured } from './paddle.js';

export const CHECKOUT_APPROVAL_PROBLEM = 'seller onboarding or checkout domain is not approved';

type JsonRecord = Record<string, unknown>;

function asRows(body: JsonRecord, key: string): JsonRecord[] {
  const data = body.data;
  if (Array.isArray(data)) return data.filter((row) => row && typeof row === 'object') as JsonRecord[];
  const named = body[key];
  if (Array.isArray(named)) return named.filter((row) => row && typeof row === 'object') as JsonRecord[];
  return [];
}

async function paddleGet(path: string): Promise<JsonRecord | null> {
  if (!paddleConfigured()) return null;
  try {
    const res = await fetch(`${paddleApiBase()}${path}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${paddleApiKey()}`, Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    return body && typeof body === 'object' && !Array.isArray(body) ? body as JsonRecord : null;
  } catch {
    return null;
  }
}

function latestOnboarding(rows: JsonRecord[]): JsonRecord | null {
  const onboarding = rows.filter((row) => String(row.verification_type || '') === 'onboarding');
  onboarding.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
  return onboarding[0] || null;
}

function approvedSalesDomain(rows: JsonRecord[]): boolean {
  return rows.some((row) => {
    const domain = String(row.domain || '').trim().toLowerCase();
    const status = String(row.status || '').trim().toLowerCase();
    return (domain === 'sovereignapp.pro' || domain === 'www.sovereignapp.pro') && status === 'approved';
  });
}

/** True only when live Paddle reports an approved sales domain and approved seller onboarding. */
export async function liveSellerCheckoutApproved(): Promise<boolean> {
  const env = checkPaddleEnvironment();
  if (!env.ok) return false;
  if (env.env !== 'production') return true;
  const [domainsBody, verificationsBody] = await Promise.all([
    paddleGet('/checkout-domains?per_page=50'),
    paddleGet('/verifications?per_page=50'),
  ]);
  if (!domainsBody || !verificationsBody) return false;
  const onboarding = latestOnboarding(asRows(verificationsBody, 'verifications'));
  const sellerApproved = String(onboarding?.status || '').trim().toLowerCase() === 'approved';
  return sellerApproved && approvedSalesDomain(asRows(domainsBody, 'checkout-domains'));
}

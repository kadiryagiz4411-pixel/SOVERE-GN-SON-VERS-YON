// Paddle onboarding items 02-05: static invariants that the audit in docs/PADDLE_ONBOARDING_AUDIT.md relies on.
// These tests read source files only. They say nothing about Paddle's dashboard or approval state.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

describe('02 pricing page and checkout', () => {
  const NOTE = 'Depending on your location, applicable taxes are either included in the price or added at checkout.';

  test('the tax and currency disclosure is on the pricing page and in the crawler-visible summary', () => {
    assert.ok(read('src/config/pricing.ts').includes(`export const TAX_NOTE`));
    assert.ok(read('src/config/pricing.ts').includes(NOTE));
    assert.match(read('src/components/pricing/PricingTable.tsx'), /\{TAX_NOTE\}/);
    assert.ok(read('index.html').includes(NOTE));
  });

  test('the browser only opens a transaction the server created and never grants access itself', () => {
    const client = read('src/lib/paddleClient.ts');
    // The overlay is opened with the server-created transaction id (plus display settings and a prefill e-mail only).
    assert.match(client, /paddle\.Checkout\.open\(checkoutOptions\(transactionId/);
    assert.match(client, /transactionId,\s*\n\s*settings:/);
    // Paddle.PricePreview() (display only) is the single place that names a price id; the checkout never does.
    const withoutPreview = client.replace(/\/\*\*\s*\r?\n \* Paddle\.PricePreview\(\)[\s\S]*?\r?\n}\r?\n/, '');
    assert.notEqual(withoutPreview, client, 'the PricePreview helper is expected in the client');
    assert.ok(!/priceId|items:/.test(withoutPreview), 'the checkout must not send price ids or items');
    assert.match(client, /paddle\.PricePreview\(/);
    assert.doesNotMatch(client, /Checkout\.open\(\{[^}]*items/);
    assert.ok(!/supabase|\.rpc\(|credits|entitle/i.test(client), 'checkout.completed must only redirect');
  });

  test('the client environment fails closed instead of defaulting', () => {
    const cfg = read('src/lib/paddleClientConfig.ts');
    assert.match(cfg, /VITE_PADDLE_ENV must be "sandbox" or "production"/);
    assert.match(cfg, /startsWith\('test_'\)/);
  });

  test('the documented default payment link is the pricing page on the apex domain', () => {
    assert.ok(read('docs/PRODUCTION_RELEASE.md').includes('Default payment link: `https://sovereignapp.pro/pricing`'));
    assert.match(read('src/App.tsx'), /searchParams\.get\('_ptxn'\)/);
  });
});

describe('03 fulfillment and webhooks', () => {
  const webhook = read('server/billing/webhook.ts');

  test('the signature is verified with the SDK over the raw body before anything is processed', () => {
    assert.match(webhook, /unmarshalPaddleWebhook\(rawBody, secret, signature\)/);
    assert.ok(webhook.indexOf('await unmarshalPaddleWebhook(rawBody') < webhook.indexOf('await processEvent(type'));
    assert.match(webhook, /json\(\{ error: 'Unauthorized' \}, 401\)/);
  });

  test('every event family named by the go-live checklist is handled', () => {
    assert.match(webhook, /type\.startsWith\('subscription\.'\)/);
    assert.match(webhook, /'transaction\.completed'/);
    assert.match(webhook, /'customer\.created' \|\| type === 'customer\.updated'/);
  });

  test('the portal resolves the customer from the session, not from the request', () => {
    const portal = read('server/billing/portal.ts');
    assert.match(portal, /Authorization/);
    assert.match(portal, /paddle_customer_id/);
    assert.ok(!/body\.customer|customerId\s*=\s*String\(body/i.test(portal));
  });
});

describe('04 and 05 are not claimed by code', () => {
  const audit = read('docs/PADDLE_ONBOARDING_AUDIT.md');

  test('the audit keeps technical completion apart from Paddle approval', () => {
    assert.match(audit, /Technical completion/i);
    assert.match(audit, /Paddle's external approval/i);
    assert.match(audit, /NOT VERIFIED/);
  });

  test('the audit never states that the live account or live payments are verified', () => {
    assert.ok(!/LIVE AND VERIFIED/.test(audit));
    assert.ok(!/(account|domain|payment|checkout) (has been|was|is now) (approved|verified|completed)/i.test(audit));
    assert.ok(!/status `(approved|completed)` for `sovereignapp\.pro`/i.test(audit));
    assert.match(audit, /Live payment: NOT VERIFIED/);
  });
});

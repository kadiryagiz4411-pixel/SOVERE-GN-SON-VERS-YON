import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const PUBLIC_CHECKOUT_FILES = [
  'src/components/checkout/CheckoutButton.tsx',
  'src/components/checkout/CheckoutAvailabilityNotice.tsx',
  'src/components/landing/PricingSection.tsx',
  'src/lib/billing/paymentFallback.ts',
  'src/lib/billing/startCheckout.ts',
  'src/pages/Pricing.tsx',
  'src/pages/Billing.tsx',
  'src/components/Footer.tsx',
  'src/pages/Contact.tsx',
  'src/pages/Privacy.tsx',
  'src/pages/Terms.tsx',
  'src/pages/Refund.tsx',
  'src/components/legal/LegalPage.tsx',
  'src/prerender/StaticPages.tsx',
  'src/components/SupportChatbot.tsx',
  'src/components/landing/FaqSection.tsx',
  'src/components/OutOfCreditsModal.tsx',
  'src/components/dashboard/CVOptimizerModal.tsx',
  'server/billing/checkout.ts',
  'server/billing/portal.ts',
  'server/_lib/support.ts',
  'src/config/supportChannel.ts',
];

test('public checkout and support UI do not expose the personal Gmail address', () => {
  for (const file of PUBLIC_CHECKOUT_FILES) {
    assert.equal(read(file).includes('kadiryagiz4411@gmail.com'), false, file);
  }
});

test('checkout unavailable copy is professional and does not promise a date or manual payment', () => {
  const channel = read('src/config/supportChannel.ts');
  const server = read('server/_lib/support.ts');
  const checkout = read('server/billing/checkout.ts');
  for (const source of [channel, server]) {
    assert.match(source, /Card payments are temporarily unavailable\./);
    assert.match(source, /Sovereign is completing its payment provider approval process/);
    assert.match(source, /Online card payments will become available once approval is complete/);
    assert.doesNotMatch(source, /manual invoice|bank transfer/i);
  }
  assert.match(checkout, /checkout_pending_approval/);
  assert.match(checkout, /liveSellerCheckoutApproved/);
  assert.match(checkout, /CHECKOUT_UNAVAILABLE_MESSAGE/);
  assert.doesNotMatch(checkout, /manual invoice|bankTransfer:\s*true|bank transfer/i);
  assert.match(checkout, /validateCheckoutRequest\(body\)/);
  assert.match(read('src/components/checkout/CheckoutButton.tsx'), /setConsentOpen\(true\)/);
});

test('support CTA destinations use the owner-confirmed support mailbox', async () => {
  const { SUPPORT_CONTACT_PATH, publicSupportEmail, supportContactHref } = await import('../src/config/supportChannel.ts');
  assert.equal(SUPPORT_CONTACT_PATH, '/contact');
  assert.equal(publicSupportEmail(), 'supportsovereignapp@gmail.com');
  assert.equal(supportContactHref(), 'mailto:supportsovereignapp@gmail.com');
  assert.match(read('src/components/checkout/CheckoutButton.tsx'), /Contact support/);
  assert.match(read('src/components/checkout/CheckoutAvailabilityNotice.tsx'), /SUPPORT_CONTACT_PATH/);
  assert.equal(fs.existsSync(path.join(root, 'src/pages/Contact.tsx')), true);
});

test('pending approval still blocks checkout initialization', () => {
  const checkout = read('server/billing/checkout.ts');
  const configured = checkout.indexOf('if (!paddleConfigured())');
  const pending = checkout.indexOf("code: 'checkout_pending_approval'");
  const create = checkout.indexOf('await createPaddleCheckout');
  assert.ok(configured >= 0 && pending > configured && create > pending);
  assert.match(read('src/lib/paddleClient.ts'), /checkoutReady === true/);
});

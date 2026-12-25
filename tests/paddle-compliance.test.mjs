/**
 * Paddle domain-review compliance checks (static source scan).
 * No network, no database, no payments.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const MOR =
  'Our order process is conducted by our online reseller Paddle.com. Paddle.com is the Merchant of Record for all our orders. Paddle provides all customer service inquiries and handles returns.';

const PUBLIC_MARKETING_FILES = [
  'src/components/landing/HeroSection.tsx',
  'src/components/landing/ValueBarSection.tsx',
  'src/components/landing/TrustStripSection.tsx',
  'src/components/landing/StatsCounterSection.tsx',
  'src/components/landing/FreelancePlatformSection.tsx',
  'src/components/landing/BeforeAfterSection.tsx',
  'src/components/landing/CVOptimizerSection.tsx',
  'src/components/landing/AcceptancePredictorSection.tsx',
  'src/components/landing/PlanShowcaseSection.tsx',
  'src/components/landing/FaqSection.tsx',
  'src/components/landing/PricingSection.tsx',
  'src/components/pricing/PricingCard.tsx',
  'src/components/pricing/PricingTable.tsx',
  'src/config/pricing.ts',
  'src/pages/Terms.tsx',
  'src/pages/Privacy.tsx',
  'src/pages/Refund.tsx',
  'src/pages/Contact.tsx',
  'index.html',
];

describe('homepage and pricing claims', () => {
  const banned = [
    /get hired in 10 seconds/i,
    /gives you the interview/i,
    /try once, get hired/i,
    /Sovereign bringt dir das Interview/i,
    /\b12K\+/,
    /\b10K\+/,
    /12,?500/,
    /4,?800/,
    /\b67%/,
    /\b87%/,
    /landing roles at/i,
    /aggregateRating/,
    /unlimited (smart )?(resume|proposals|automated|optimizations|cover)/i,
    /pause subscription guarantee/i,
    /unused credits rollover to the next month/i,
    /Math\.random\(\)/,
  ];

  for (const file of PUBLIC_MARKETING_FILES) {
    test(`no unsupported claims in ${file}`, () => {
      const source = read(file);
      for (const pattern of banned) {
        assert.equal(pattern.test(source), false, `${file} still matches ${pattern}`);
      }
    });
  }

  test('trust strip no longer names employer brands', () => {
    const source = read('src/components/landing/TrustStripSection.tsx');
    for (const name of ['Google', 'Amazon', 'Deloitte', 'McKinsey', 'Microsoft']) {
      assert.equal(source.includes(`'${name}'`), false, `${name} logo text still present`);
    }
  });

  test('homepage does not render invented testimonials', () => {
    assert.equal(read('src/pages/Index.tsx').includes('ReviewsSection'), false);
  });

  test('credit allowances in pricing config match server plan credits', () => {
    const pricing = read('src/config/pricing.ts');
    const server = read('server/_lib/planCredits.ts');
    for (const [tier, serverKey, value] of [
      ['standard', 'standard', 500],
      ['pro', 'pro', 2500],
      ['elite', 'elite', 5000],
      ['enterprise', 'B2B_ENTERPRISE', 10000],
    ]) {
      assert.match(pricing, new RegExp(`${tier}: ${value},`));
      assert.match(server, new RegExp(`${serverKey}: ${value},`));
    }
    assert.match(pricing, /COST_PER_ACTION/);
  });

  test('annual price display is the annual total, monthly shows monthly with correct suffixes', () => {
    const pricing = read('src/config/pricing.ts');
    assert.match(pricing, /isAnnual && tier && !tier\.isOneTime\) return formatUsd\(Number\(tier\.annualTotal/);
    assert.match(pricing, /isAnnual \? "\/year" : "\/month"/);
    assert.match(pricing, /isAnnual \? "Billed annually" : "Billed monthly"/);
    const card = read('src/components/pricing/PricingCard.tsx');
    assert.equal(card.includes('"/mo"'), false);
  });

  test('prices and price ids are unchanged', () => {
    const money = read('src/config/money.ts');
    assert.match(money, /single_pass: \{ oneTime: 199 \}/);
    assert.match(money, /standard: \{ monthly: 899, annual: 8291 \}/);
    assert.match(money, /pro: \{ monthly: 1699, annual: 15291 \}/);
    assert.match(money, /elite: \{ monthly: 4399, annual: 39591 \}/);
    assert.match(money, /enterprise: \{ monthly: 17899, annual: 161091 \}/);
  });
});

describe('legal pages', () => {
  test('exact Merchant of Record statement is configured and rendered', () => {
    assert.ok(read('src/config/legal.ts').includes(MOR));
    assert.match(read('src/pages/Terms.tsx'), /MERCHANT_OF_RECORD_STATEMENT/);
    assert.match(read('src/pages/Refund.tsx'), /MERCHANT_OF_RECORD_STATEMENT/);
  });

  test('seller identity uses owner-confirmed values and placeholders for unconfirmed data', () => {
    const legal = read('src/config/legal.ts');
    assert.match(legal, /legalName: 'Kadir Yağız'/);
    assert.match(legal, /businessAddress: ''/);
    assert.match(legal, /supportPhone: '05510632744'/);
    assert.match(legal, /contactEmail: 'supportsovereignapp@gmail\.com'/);
    assert.match(read('src/pages/Terms.tsx'), /SellerIdentityBlock/);
    assert.match(read('src/pages/Contact.tsx'), /SellerIdentityBlock/);
    assert.match(read('src/pages/Privacy.tsx'), /SellerIdentityBlock/);
    assert.match(read('src/pages/Refund.tsx'), /SellerIdentityBlock/);
    for (const file of ['src/pages/Terms.tsx', 'src/pages/Privacy.tsx', 'src/pages/Contact.tsx', 'src/pages/Refund.tsx']) {
      assert.match(read(file), /trading as \{SELLER_PROFILE\.brandName\}/);
      assert.doesNotMatch(read(file), /Comstar/i);
    }
  });

  test('individual seller configuration keeps Sovereign as brand and never invents identity', () => {
    const legal = read('src/config/legal.ts');
    assert.match(legal, /brandName: 'Sovereign'/);
    assert.match(legal, /sellerType: 'individual'/);
    assert.match(legal, /legalName: 'Kadir Yağız'/);
    assert.match(legal, /businessAddress: ''/);
    // The individual seller must not be presented as a registered company.
    assert.equal(/\b(Ltd|LLC|Inc\.?|GmbH|A\.Ş\.|Limited)\b/.test(legal), false);
    assert.equal(/Comstar/i.test(legal), false);
    for (const key of ['accountData', 'uploadedDocuments', 'applicationData', 'billingRecords']) {
      assert.match(legal, new RegExp(`${key}: ''`));
    }
    const page = read('src/components/legal/LegalPage.tsx');
    assert.match(page, /Individual seller/);
    assert.match(page, /trading as \{SELLER_PROFILE\.brandName\}/);
    assert.doesNotMatch(page, /Comstar/i);
  });

  test('BYOK copy does not claim browser-only storage or that the key never reaches the server', () => {
    for (const file of ['src/pages/ProfileSettings.tsx', 'src/pages/Privacy.tsx']) {
      const source = read(file);
      assert.equal(/stored only in your browser/i.test(source), false, file);
      assert.equal(/never sent to our servers/i.test(source), false, file);
      assert.equal(/not on our servers/i.test(source), false, file);
    }
    assert.match(read('src/pages/ProfileSettings.tsx'), /Supabase database/);
    assert.match(read('src/pages/Privacy.tsx'), /Supabase database/);
  });

  test('legal pages use the confirmed contact email from config and no unverified retention numbers', () => {
    for (const file of ['src/pages/Terms.tsx', 'src/pages/Privacy.tsx', 'src/pages/Refund.tsx', 'src/pages/Contact.tsx']) {
      assert.equal(/@sovereignapp\.pro/.test(read(file)), false, file);
    }
    const privacy = read('src/pages/Privacy.tsx');
    assert.equal(/\b\d+\s*(days?|months?|years?)\b/i.test(privacy.split('9. Data Retention')[1].split('10. International')[0]), false);
    assert.match(privacy, /not an automatic or scheduled process/);
    const legal = read('src/config/legal.ts');
    for (const key of ['accountData', 'uploadedDocuments', 'applicationData', 'billingRecords']) {
      assert.match(legal, new RegExp(`${key}: ''`));
    }
  });

  test('refund policy follows statutory rights and does not promise a worldwide guarantee', () => {
    const refund = read('src/pages/Refund.tsx');
    assert.match(refund, /does not offer a voluntary worldwide 14-day money-back guarantee/);
    assert.match(refund, /Turkey and Israel/);
    assert.match(refund, /unused credits are not refundable in every situation/);
    assert.match(refund, /does not override a mandatory consumer right/);
    assert.match(refund, /Paddle.net/);
    assert.match(refund, /takes effect at the end of the billing period/);
    assert.equal(/90[- ]day/i.test(refund), false);
    assert.match(refund, /\/contact/);
    const terms = read('src/pages/Terms.tsx');
    assert.match(terms, /does not offer a voluntary worldwide 14-day money-back guarantee/);
    assert.match(terms, /Mandatory consumer rights that cannot be waived still apply/);
    assert.match(terms, /Paddle, as Merchant of Record, reviews refund and withdrawal requests/);
    assert.match(read('src/components/landing/PricingSection.tsx'), /does not offer a voluntary worldwide money-back guarantee/);
  });

  test('contact, legal and privacy mailboxes come from the confirmed seller config', () => {
    const legal = read('src/config/legal.ts');
    assert.match(legal, /legalEmail: 'supportsovereignapp@gmail\.com'/);
    assert.match(legal, /privacyEmail: 'supportsovereignapp@gmail\.com'/);
    assert.match(read('src/pages/Privacy.tsx'), /\/contact/);
  });

  test('privacy names only the providers actually used', () => {
    const privacy = read('src/pages/Privacy.tsx');
    for (const name of ['OpenAI', 'Supabase', 'Vercel', 'Paddle.com', 'Google Tag Manager']) {
      assert.ok(privacy.includes(name), `${name} should be disclosed`);
    }
    for (const name of ['Anthropic', 'Gemini', 'Stripe', 'Lemon']) {
      assert.equal(privacy.includes(name), false, `${name} must not be claimed`);
    }
    assert.equal(/We do not use advertising cookies/i.test(privacy), false);
    assert.equal(/never sent to our servers/i.test(privacy), false);
  });

  test('footer links every legal page', () => {
    const footer = read('src/components/Footer.tsx');
    for (const path of ['/terms', '/privacy', '/refund', '/contact']) {
      assert.ok(footer.includes(`'${path}'`), `${path} missing from footer`);
    }
    const app = read('src/App.tsx');
    for (const path of ['/terms', '/privacy', '/refund', '/contact']) {
      assert.ok(app.includes(`"${path}"`) || app.includes(`'${path}'`), `${path} route missing`);
    }
  });
});

describe('checkout acceptance gate', () => {
  const dialog = read('src/components/checkout/CheckoutConsentDialog.tsx');
  const button = read('src/components/checkout/CheckoutButton.tsx');

  test('both checkboxes start unchecked and reset on open', () => {
    assert.match(dialog, /const \[acceptTerms, setAcceptTerms\] = React\.useState\(false\)/);
    assert.match(dialog, /const \[acceptRefund, setAcceptRefund\] = React\.useState\(false\)/);
    assert.match(dialog, /setAcceptTerms\(false\);\s*setAcceptRefund\(false\)/);
    assert.equal(/defaultChecked|checked=\{true\}/.test(dialog), false);
  });

  test('confirm button is disabled until both policies are accepted', () => {
    assert.match(dialog, /const accepted = acceptTerms && acceptRefund/);
    assert.match(dialog, /disabled=\{!accepted \|\| busy\}/);
    assert.match(dialog, /if \(accepted && !busy\) onConfirm\(\)/);
  });

  test('dialog links to /terms, /refund and /privacy', () => {
    assert.match(dialog, /href="\/terms"/);
    assert.match(dialog, /href="\/refund"/);
    assert.match(dialog, /href="\/privacy"/);
  });

  test('checkout session is only requested after acceptance', () => {
    const handleStart = button.indexOf('const handleClick');
    const acceptedStart = button.indexOf('const startAcceptedCheckout');
    const request = button.indexOf('requestCheckoutSession({');
    assert.ok(handleStart >= 0 && acceptedStart > handleStart && request > acceptedStart);
    const handleBody = button.slice(handleStart, acceptedStart);
    assert.equal(handleBody.includes('requestCheckoutSession'), false);
    assert.equal(handleBody.includes('openPaddleCheckout'), false);
    assert.match(handleBody, /setConsentOpen\(true\)/);
    assert.match(button, /onConfirm=\{startAcceptedCheckout\}/);
  });

  test('existing checkout plumbing is preserved', () => {
    assert.match(button, /requestCheckoutSession/);
    assert.match(button, /openPaddleCheckout\(\{/);
    assert.match(button, /transactionId: checkout\.transactionId/);
    assert.match(button, /CHECKOUT_SUPPORT_HINT/);
    assert.match(button, /checkoutSupportHref/);
  });

  test('server checkout validates consent itself; webhook stays free of consent logic', () => {
    assert.ok(existsSync(join(ROOT, 'server/billing/checkout.ts')));
    // The server never imports or depends on the UI dialog component.
    assert.equal(read('server/billing/checkout.ts').includes('CheckoutConsent'), false);
    assert.match(read('server/billing/checkout.ts'), /validateCheckoutRequest\(body\)/);
    assert.equal(read('server/billing/webhook.ts').includes('CheckoutConsent'), false);
  });
});

describe('credit wording, contact consistency and key safety', () => {
  const unlimitedPhrases = [
    /unlimited (applications|proposals|CVs?|cover letters|downloads|rewrites|workspaces|CV optimizations)/i,
    /unlimited for/i,
    /Unlimited access/i,
    /sınırsız (CV|başvuru|teklif|erişim)/i,
    /unbegrenzte[nr]? (Bewerbungen|Angebote|Zugriff)/i,
    /(candidatures|propositions) illimitées/i,
    /accès illimité/i,
    /UNLIMITED \(BYOK/,
    /Monthly plan = unlimited/i,
  ];
  const files = [
    'src/i18n/translations.ts',
    'src/components/dashboard/UpgradeBanner.tsx',
    'src/lib/entitlements.ts',
    'src/pages/CVBuilder.tsx',
    'src/components/dashboard/CVOptimizerModal.tsx',
    'src/components/SupportChatbot.tsx',
    'src/pages/ProposalsHistory.tsx',
    'src/components/auth/TierGate.tsx',
    'src/components/credits/CreditBadge.tsx',
    'src/components/CreditCounterWidget.tsx',
    'src/components/settings/AccountEnginePanel.tsx',
    'src/pages/Dashboard.tsx',
  ];
  for (const file of files) {
    test(`no misleading unlimited claims in ${file}`, () => {
      const source = read(file);
      for (const pattern of unlimitedPhrases) {
        assert.equal(pattern.test(source), false, `${file} still matches ${pattern}`);
      }
    });
  }

  test('no hard-coded support@sovereignapp.pro remains in app source', () => {
    const walk = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return walk(rel);
      return /\.(ts|tsx)$/.test(entry.name) ? [rel] : [];
    });
    for (const file of [...walk('src'), ...walk('server')]) {
      assert.equal(/support@sovereignapp\.pro/.test(read(file)), false, file);
    }
  });

  test('checkout support destination stays on the Contact page and does not publish a mailbox', () => {
    const server = read('server/_lib/support.ts');
    const client = read('src/config/supportChannel.ts');
    assert.match(server, /SUPPORT_CONTACT_PATH = '\/contact'/);
    assert.match(client, /SUPPORT_CONTACT_PATH = '\/contact'/);
    assert.doesNotMatch(server, /@gmail\.com/);
    assert.match(client, /PUBLIC_SUPPORT_EMAIL = 'supportsovereignapp@gmail\.com'/);
  });

  test('B2B screens and exports do not claim an unenforced 365-day retention', () => {
    for (const file of ['src/utils/b2bExport.ts', 'src/components/b2b/DocumentReportList.tsx', 'src/components/b2b/EvidenceReportView.tsx']) {
      const source = read(file);
      assert.equal(/365 days|Retained for 365|data_retention_days: 365/i.test(source), false, file);
    }
  });

  test('production build refuses to embed an OpenAI key under a public env name', () => {
    const config = read('vite.config.ts');
    assert.match(config, /assertNoBrowserOpenAIKey\(mode\)/);
    assert.match(config, /\(VITE\|NEXT_PUBLIC\)/);
    assert.equal(/JSON\.stringify\(process\.env\.[A-Z_]*OPENAI/.test(config), false);
  });
});

describe('checkout consent cannot be bypassed', () => {
  const walk = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return walk(rel);
    return /\.(ts|tsx)$/.test(entry.name) ? [rel] : [];
  });
  const sourceFiles = walk('src');
  const functionBody = (source, startMarker) => {
    const start = source.indexOf(startMarker);
    assert.ok(start >= 0, `${startMarker} not found`);
    const end = source.indexOf('\n    };', start);
    return source.slice(start, end);
  };

  test('CVBuilder no longer creates checkout sessions itself', () => {
    const cv = read('src/pages/CVBuilder.tsx');
    for (const forbidden of ['createHostedCheckout', 'requestCheckoutSession', 'openHostedCheckout', 'openPaddleCheckout', 'startAndOpenCheckout']) {
      assert.equal(cv.includes(forbidden), false, `CVBuilder still references ${forbidden}`);
    }
  });

  test('CVBuilder upgrade hint goes through CheckoutButton with the same plan and interval', () => {
    const cv = read('src/pages/CVBuilder.tsx');
    const block = cv.slice(cv.indexOf('{!isPro && ('), cv.indexOf('{cv.upgradeHint}'));
    assert.match(block, /<CheckoutButton/);
    assert.match(block, /planId="pro"/);
    assert.match(block, /billingCycle="monthly"/);
    assert.match(block, /href="\/pricing\?plan=pro&cycle=monthly"/);
  });

  test('CheckoutButton opens the dialog on click and creates nothing before acceptance', () => {
    const source = read('src/components/checkout/CheckoutButton.tsx');
    const click = functionBody(source, 'const handleClick');
    assert.match(click, /event\.preventDefault\(\)/);
    assert.match(click, /setConsentOpen\(true\)/);
    assert.equal(/requestCheckoutSession|openPaddleCheckout|openHostedCheckout/.test(click), false);
    assert.equal((source.match(/requestCheckoutSession\(/g) || []).length, 1);
    const accepted = functionBody(source, 'const startAcceptedCheckout');
    assert.match(accepted, /requestCheckoutSession\(/);
    assert.equal((source.match(/startAcceptedCheckout/g) || []).length, 2);
    assert.match(source, /onConfirm=\{startAcceptedCheckout\}/);
  });

  test('both consent boxes start unchecked and confirm requires both', () => {
    const dialog = read('src/components/checkout/CheckoutConsentDialog.tsx');
    assert.match(dialog, /const \[acceptTerms, setAcceptTerms\] = React\.useState\(false\)/);
    assert.match(dialog, /const \[acceptRefund, setAcceptRefund\] = React\.useState\(false\)/);
    assert.match(dialog, /if \(open\) \{\s*setAcceptTerms\(false\);\s*setAcceptRefund\(false\);/);
    assert.match(dialog, /const accepted = acceptTerms && acceptRefund/);
    assert.match(dialog, /disabled=\{!accepted \|\| busy\}/);
    assert.match(dialog, /if \(accepted && !busy\) onConfirm\(\)/);
    assert.equal((dialog.match(/onConfirm\(\)/g) || []).length, 1);
  });

  test('checkout session keeps plan, interval, identity and metadata inputs', () => {
    const source = read('src/components/checkout/CheckoutButton.tsx');
    const accepted = functionBody(source, 'const startAcceptedCheckout');
    for (const field of ['userId: user?.id', 'email: user?.email', 'planId: resolvedPlanId', 'billingCycle: resolvedCycle', 'accessToken: session?.access_token', 'guestId: user ? undefined : getGuestState().id']) {
      assert.ok(accepted.includes(field), `missing ${field}`);
    }
    assert.match(source, /resolvedPlanId === 'single_pass'\s*\?\s*'once'/);
    assert.match(source, /const resolvedPlanId = planId \|\| inferred\.planId \|\| 'standard'/);
  });

  test('only the consent-gated button and the checkout plumbing touch checkout creation', () => {
    const allowed = new Set([
      'src/components/checkout/CheckoutButton.tsx',
      'src/lib/billing/startCheckout.ts',
      'src/services/billing.ts',
      'src/lib/paddleClient.ts',
    ]);
    for (const file of sourceFiles) {
      if (allowed.has(file)) continue;
      const source = read(file);
      for (const forbidden of ['createHostedCheckout', 'requestCheckoutSession', 'startAndOpenCheckout']) {
        assert.equal(source.includes(forbidden), false, `${file} references ${forbidden}`);
      }
      assert.equal(/fetch\([^)]*api\/billing\/checkout/.test(source), false, `${file} calls the checkout API directly`);
      assert.equal(/openPaddleCheckout\(/.test(source), false, `${file} calls openPaddleCheckout directly`);
    }
  });

  test('nothing imports the unused startCheckout helpers from the billing service', () => {
    for (const file of sourceFiles) {
      if (file === 'src/services/billing.ts') continue;
      const source = read(file);
      const imports = [...source.matchAll(/import\s+([^;]+?)\s+from\s+['"]@\/services\/billing['"]/g)].map((m) => m[1]);
      for (const spec of imports) {
        assert.equal(/startCheckout|startAndOpenCheckout/.test(spec), false, `${file} imports ${spec}`);
        assert.equal(/^[A-Za-z_$]/.test(spec.trim()), false, `${file} default-imports the billing service`);
      }
    }
  });

  test('UpgradeModal only opens an internal pricing URL and never creates a transaction', () => {
    const modal = read('src/components/entitlements/UpgradeModal.tsx');
    assert.equal(/requestCheckoutSession|createHostedCheckout|openPaddleCheckout/.test(modal), false);
    assert.match(modal, /createCheckout\(planId, 'monthly'\)/);
    const checkout = read('src/lib/checkout.ts');
    assert.match(checkout, /BILLING_FALLBACK\}\?\$\{params\.toString\(\)\}/);
  });

  test('prices and entitlements are not touched by this fix', () => {
    const money = read('src/config/money.ts');
    assert.match(money, /standard: \{ monthly: 899, annual: 8291 \}/);
    assert.equal(read('server/billing/checkout.ts').includes('CheckoutConsent'), false);
  });
});

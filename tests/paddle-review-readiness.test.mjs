/**
 * Paddle domain / account review readiness (static source scan; no network, no database, no payments).
 * Sources: Paddle Domain Review help page, Paddle MSA clauses 9.2 and 11.1(xix), Paddle seller handbook.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const money = read('src/config/money.ts');
const html = read('index.html');

describe('crawler-visible product summary (index.html noscript)', () => {
  const noscript = html.slice(html.indexOf('<noscript>\r\n      <main') >= 0 ? html.indexOf('<noscript>\r\n      <main') : html.indexOf('<noscript>\n      <main'));

  test('describes the product, lists every plan price and links the legal pages', () => {
    assert.ok(noscript.includes('Sovereign is software'));
    for (const text of ['$8.99', '$82.91', '$16.99', '$152.91', '$43.99', '$395.91', '$178.99', '$1,610.91', '$1.99']) {
      assert.ok(noscript.includes(text), `${text} missing from the noscript summary`);
    }
    for (const href of ['/pricing', '/terms', '/privacy', '/refund', '/contact']) {
      assert.ok(noscript.includes(`href="${href}"`), `${href} link missing`);
    }
    assert.ok(noscript.includes('Paddle.com, the Merchant of Record'));
    assert.ok(noscript.includes('Kadir Yağız'));
  });

  test('noscript prices equal the configured prices (cents in money.ts)', () => {
    const cents = (re) => Number(new RegExp(re).exec(money)?.[1]);
    const usd = (c) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const expected = [
      usd(cents('single_pass: \\{ oneTime: (\\d+)')),
      usd(cents('standard: \\{ monthly: (\\d+)')), usd(cents('standard: \\{ monthly: \\d+, annual: (\\d+)')),
      usd(cents('pro: \\{ monthly: (\\d+)')), usd(cents('pro: \\{ monthly: \\d+, annual: (\\d+)')),
      usd(cents('elite: \\{ monthly: (\\d+)')), usd(cents('elite: \\{ monthly: \\d+, annual: (\\d+)')),
      usd(cents('enterprise: \\{ monthly: (\\d+)')), usd(cents('enterprise: \\{ monthly: \\d+, annual: (\\d+)')),
    ];
    for (const price of expected) assert.ok(noscript.includes(price), `${price} not in noscript summary`);
  });

  test('structured data names the individual seller and never an invented company', () => {
    const ld = html.slice(html.indexOf('application/ld+json'));
    assert.match(ld, /"@type": "Person"/);
    assert.match(ld, /"name": "Kadir Yağız"/);
    assert.equal(/Sovereign AI/.test(ld), false);
  });
});

describe('consent for Google tags', () => {
  test('Consent Mode defaults to denied before any tag configuration runs', () => {
    const consentAt = html.indexOf("gtag('consent', 'default'");
    const configAt = html.indexOf("gtag('config', 'AW-");
    assert.ok(consentAt > 0 && configAt > consentAt);
    for (const key of ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization']) {
      assert.match(html.slice(consentAt, configAt), new RegExp(`${key}: 'denied'`));
    }
  });

  test('stored choice key is identical in index.html and the app', () => {
    const lib = read('src/lib/cookieConsent.ts');
    const key = /CONSENT_STORAGE_KEY = '([^']+)'/.exec(lib)[1];
    assert.ok(html.includes(`localStorage.getItem('${key}') === 'granted'`));
  });

  test('banner is mounted, offers Accept and Reject, and the footer can reopen it', () => {
    assert.match(read('src/App.tsx'), /<CookieConsent \/>/);
    const banner = read('src/components/CookieConsent.tsx');
    assert.match(banner, /choose\('granted'\)/);
    assert.match(banner, /choose\('denied'\)/);
    assert.match(banner, /to="\/terms"/);
    assert.match(banner, /to="\/privacy"/);
    assert.match(banner, /to="\/refund"/);
    assert.match(read('src/components/Footer.tsx'), /openCookieSettings/);
  });
});

describe('usage-allowance disclosures (Paddle MSA 9.2 and 11.1(xix))', () => {
  const pricing = read('src/config/pricing.ts');
  const terms = read('src/pages/Terms.tsx');

  test('credits are described as having no cash value and being non-transferable, on the pricing page and in the Terms', () => {
    assert.match(pricing, /CREDIT_TERMS_NOTE =\s*"Credits are a usage allowance for Sovereign only: they have no cash value/);
    assert.match(read('src/components/pricing/PricingTable.tsx'), /CREDIT_TERMS_NOTE/);
    assert.match(terms, /no cash value/);
    assert.match(terms, /cannot be transferred/);
    assert.match(terms, /When your credits are used up/);
    assert.match(terms, /never charged for usage beyond/);
  });

  test('credits are never given a monetary value on public pages', () => {
    for (const file of ['src/config/pricing.ts', 'src/pages/Terms.tsx', 'src/pages/Refund.tsx', 'index.html']) {
      assert.equal(/\$\s?\d+(\.\d+)?\s*(per|\/|a)\s*credit/i.test(read(file)), false, file);
      assert.equal(/credits? (is|are) worth/i.test(read(file)), false, file);
    }
  });

  test('Terms keep Paddle as reseller without claiming Paddle takes over the seller\'s obligations', () => {
    assert.match(terms, /MERCHANT_OF_RECORD_STATEMENT/);
    assert.match(terms, /remains responsible for the software/);
    assert.equal(/Paddle (assumes|takes over|is responsible for) (all|every)/i.test(terms), false);
  });
});

describe('pre-checkout disclosure', () => {
  test('the consent dialog states renewal and the one-time Single Pass before the Paddle step', () => {
    const dialog = read('src/components/checkout/CheckoutConsentDialog.tsx');
    assert.match(dialog, /Subscriptions renew automatically until you cancel/);
    assert.match(dialog, /Single Pass is a one-time payment/);
    assert.match(dialog, /plan, price, currency and billing period/);
  });
});

describe('employer-facing outputs are disclosed as advisory (Paddle AUP: automated decision-making about people)', () => {
  test('Terms describe the document report and say Sovereign does not score, rank, categorize or decide', () => {
    const terms = read('src/pages/Terms.tsx');
    assert.match(terms, /Employer and agency tools/);
    assert.match(terms, /document report for each file/);
    assert.match(terms, /does not score, rank, categorize or recommend people/);
    assert.match(terms, /does not hire, reject, shortlist or screen anyone/);
    assert.match(terms, /no mention is not a finding that the person lacks that skill/);
    assert.match(read('src/pages/Privacy.tsx'), /Sovereign does not make decisions about you/);
  });

  test('the described behavior is the real behavior: the evaluation function extracts evidence and keeps no verdict', () => {
    const fn = read('supabase/functions/b2b-evaluate-cv/index.ts');
    assert.match(fn, /document_evidence_extraction_v1/);
    assert.match(fn, /validateAiExtraction/);
    assert.equal(/hiring_verdict|risk_assessment|fraud_analysis/.test(fn.replace(/\/\*[\s\S]*?\*\//g, '')), false);
    assert.equal(/hire recommendation labels|authenticity-risk indicators/.test(read('src/pages/Terms.tsx')), false);
  });
});

describe('retention wording states verified behavior and invents no period', () => {
  const legal = read('src/config/legal.ts');
  const privacy = read('src/pages/Privacy.tsx');

  test('RETENTION_PROFILE stays empty (owner decision) while RETENTION_BEHAVIOR carries no numeric period', () => {
    for (const key of ['accountData', 'uploadedDocuments', 'applicationData', 'billingRecords']) {
      assert.match(legal, new RegExp(`${key}: ''`));
    }
    const behavior = legal.slice(legal.indexOf('export const RETENTION_BEHAVIOR'), legal.indexOf('export const OWNER_INPUT_PREFIX'));
    assert.equal(/\b\d+\s*(days?|months?|years?)\b/i.test(behavior), false);
    assert.match(behavior, /No automatic deletion schedule is configured/);
  });

  test('the privacy page no longer renders an owner-input placeholder for retention', () => {
    assert.equal(/retention period for/.test(privacy), false);
    assert.match(read('src/components/legal/LegalPage.tsx'), /RETENTION_BEHAVIOR\[field\]/);
  });

  test('businessAddress is the owner-supplied address and is not an invented placeholder', () => {
    assert.match(legal, /businessAddress: 'Paşalanı Mahallesi, 185\. Sokak, No: 2, Karesi, Balıkesir, Türkiye'/);
    assert.doesNotMatch(legal, /businessAddress: ''/);
    assert.match(read('scripts/checkLegalReadiness.mjs'), /businessAddress/);
  });
});

describe('discoverability', () => {
  test('the live header keeps Terms, Privacy and Refund visible after JavaScript replaces the prerender', () => {
    const header = read('src/components/Header.tsx');
    assert.match(header, /aria-label="Legal"/);
    for (const [path, label] of [['/terms', 'Terms of Service'], ['/privacy', 'Privacy Policy'], ['/refund', 'Refund Policy']]) {
      assert.ok(header.includes(`path: '${path}'`), `${path} missing from header`);
      assert.ok(header.includes(`label: '${label}'`), `${label} missing from header`);
    }
    assert.match(header, /legalLinks\.map/);
    assert.match(header, /hidden xl:flex/);
    assert.match(header, /xl:hidden/);
    assert.doesNotMatch(header, /hidden md:flex/);
    const legalIndex = header.indexOf('aria-label="Legal"');
    const compactMenuIndex = header.indexOf('{mobileMenuOpen &&');
    assert.ok(legalIndex > 0 && compactMenuIndex > legalIndex, 'legal links must stay above the compact menu');
  });

  test('footer policy links stay readable and are not reduced to 11px uppercase', () => {
    const footer = read('src/components/Footer.tsx');
    assert.match(footer, /text-sm font-medium text-zinc-200/);
    assert.doesNotMatch(footer, /text-\[11px\].*uppercase/);
    for (const path of ['/terms', '/privacy', '/refund']) {
      assert.ok(footer.includes(`'${path}'`), `${path} missing from footer`);
    }
  });

  test('pricing, cookies, checkout and the 404 page link all three policies', () => {
    const pricing = read('src/components/landing/PricingSection.tsx');
    const table = read('src/components/pricing/PricingTable.tsx');
    const cookies = read('src/components/CookieConsent.tsx');
    const dialog = read('src/components/checkout/CheckoutConsentDialog.tsx');
    const missing = read('src/pages/NotFound.tsx');
    for (const source of [pricing, table, cookies, missing]) {
      for (const path of ['/terms', '/privacy', '/refund']) {
        assert.ok(source.includes(path), `${path} missing`);
      }
    }
    assert.match(dialog, /href="\/privacy"/);
    assert.match(dialog, /href="\/terms"/);
    assert.match(dialog, /href="\/refund"/);
  });

  test('capitalized and long policy URLs redirect to the canonical production paths', () => {
    const cfg = JSON.parse(read('vercel.json'));
    const expected = {
      '/Terms': '/terms',
      '/Privacy': '/privacy',
      '/Refund': '/refund',
      '/terms-of-service': '/terms',
      '/privacy-policy': '/privacy',
      '/refund-policy': '/refund',
    };
    for (const [source, destination] of Object.entries(expected)) {
      const rule = cfg.redirects.find((item) => item.source === source);
      assert.ok(rule, `${source} redirect missing`);
      assert.equal(rule.destination, destination);
      assert.equal(rule.permanent, true);
    }
    const app = read('src/App.tsx');
    for (const source of Object.keys(expected)) {
      assert.ok(app.includes(`path="${source}"`), `${source} client redirect missing`);
    }
  });

  test('public marketing pages set their own title and canonical production URL', () => {
    const pages = {
      'src/pages/Index.tsx': 'https://sovereignapp.pro',
      'src/pages/Pricing.tsx': 'https://sovereignapp.pro/pricing',
      'src/pages/Features.tsx': 'https://sovereignapp.pro/features',
      'src/pages/DemoPage.tsx': 'https://sovereignapp.pro/demo',
      'src/pages/ToolsDirectory.tsx': 'https://sovereignapp.pro/tools',
      'src/pages/EnterpriseLanding.tsx': 'https://sovereignapp.pro/enterprise',
      'src/pages/FitScoreChecker.tsx': '/fit-score',
    };
    for (const [file, canonical] of Object.entries(pages)) {
      const source = read(file);
      assert.match(source, /SEOHead/, `${file} missing SEOHead`);
      assert.ok(source.includes(canonical), `${file} missing canonical ${canonical}`);
    }
  });

  test('legal pages set their own title and canonical production URL', () => {
    const legal = read('src/components/legal/LegalPage.tsx');
    assert.match(legal, /canonical=\{`https:\/\/sovereignapp\.pro\$\{path\}`\}/);
    assert.match(legal, /path: '\/terms'/);
    assert.match(legal, /path: '\/privacy'/);
    assert.match(legal, /path: '\/refund'/);
  });

  test('legal pages keep the prerendered meta descriptions after JavaScript mounts', () => {
    const legal = read('src/components/legal/LegalPage.tsx');
    const prerender = read('src/prerender/entry.tsx');
    const descriptions = [
      'Terms of Service for Sovereign: seller identity, Merchant of Record, subscriptions, credits, acceptable use and liability.',
      'How Sovereign processes personal data: categories, AI processing, processors, retention, your rights and contact.',
      'Sovereign refund and cancellation policy: 14-day money-back guarantee on subscriptions, Single Pass, and how to request a refund.',
    ];
    for (const description of descriptions) {
      assert.ok(legal.includes(description), `LegalPage missing: ${description}`);
      assert.ok(prerender.includes(description), `prerender missing: ${description}`);
    }
    assert.doesNotMatch(legal, /operated by the seller named on this page/);
  });

  test('sitemap lists the contact page', () => {
    assert.match(read('public/sitemap.xml'), /https:\/\/sovereignapp\.pro\/contact/);
  });

  test('sitemap does not advertise hiring-outcome or acceptance-rate URLs', () => {
    const sitemap = read('public/sitemap.xml');
    assert.doesNotMatch(sitemap, /get-hired-at|how-to-get-job-at|acceptance-rate/);
    assert.match(sitemap, /https:\/\/sovereignapp\.pro\/fit-score/);
  });

  test('footer shows the seller identity and the Merchant of Record line', () => {
    const footer = read('src/components/Footer.tsx');
    assert.match(footer, /operated and sold by \{SELLER_PROFILE\.legalName\}, trading as \{SELLER_PROFILE\.brandName\}/);
    assert.match(footer, /Paddle\.com, our Merchant of Record/);
  });
});

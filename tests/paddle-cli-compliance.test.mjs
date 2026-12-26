/**
 * Legal / DPA / seller identity / Paddle catalog consistency.
 * Static scans and pure-function tests. No network (fetch is replaced), no database, no real credentials.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  sha256, parseArgs, keyProblem, environmentProblem, guardDescriptionWrite, reconcileCatalog, main, EXPECTED_PRICES,
} from '../scripts/paddleCatalog.mjs';
import {
  PROPOSED_DESCRIPTIONS, PADDLE_PRODUCT_IDS, FORBIDDEN_DESCRIPTION_PHRASES,
} from '../scripts/paddle/proposedDescriptions.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

function walk(dir, out = []) {
  for (const name of readdirSync(join(ROOT, dir))) {
    if (['node_modules', 'dist', '.git', '.vercel'].includes(name)) continue;
    const rel = join(dir, name);
    const st = statSync(join(ROOT, rel));
    if (st.isDirectory()) walk(rel, out); else out.push(rel.replace(/\\/g, '/'));
  }
  return out;
}

// ── seller identity ─────────────────────────────────────────────────────────────────────────────────────────────
describe('seller identity has one public source and no private data', () => {
  const legal = read('src/config/legal.ts');
  const profile = legal.match(/export const SELLER_PROFILE = \{([\s\S]*?)\} as const;/)[1];
  const keys = [...profile.matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]);

  test('SELLER_PROFILE only holds fields that are meant to be public', () => {
    const allowed = ['brandName', 'sellerType', 'legalName', 'businessAddress', 'supportPhone', 'supportHours', 'contactEmail', 'supportEmail', 'legalEmail', 'privacyEmail'];
    for (const key of keys) assert.ok(allowed.includes(key), `unexpected field in the public seller profile: ${key}`);
  });

  test('no private verification field name can live in the public profile or anywhere in legal.ts', () => {
    assert.doesNotMatch(legal, /\b(taxId|taxNumber|vatNumber|nationalId|identityNumber|passport|dateOfBirth|birthDate|iban|bankAccount|payoutAccount)\b/i);
    assert.match(legal, /SELLER_PRIVATE_VERIFICATION_ITEMS/);
    for (const item of ['government identity document', 'date of birth', 'bank account details']) assert.ok(legal.includes(item));
  });

  test('the postal address is not faked: empty (owner input) or not an obvious placeholder', () => {
    const address = legal.match(/businessAddress:\s*'([^']*)'/)[1];
    if (address) assert.doesNotMatch(address, /lorem|test|n\/a|xxx|placeholder|example|tbd|todo/i);
    assert.equal(address, '');
    assert.doesNotMatch(read('scripts/checkLegalReadiness.mjs'), /businessAddress/);
  });

  test('seller name, mailbox and phone are written in legal.ts only (plus the one server constant that a test keeps equal)', () => {
    const files = [...walk('src'), ...walk('server'), ...walk('api'), ...walk('supabase/functions'), ...walk('public')]
      .filter((f) => /\.(ts|tsx|js|mjs|html|json|txt|xml)$/.test(f));
    const email = legal.match(/contactEmail:\s*'([^']+)'/)[1];
    const phone = legal.match(/supportPhone:\s*'([^']*)'/)[1];
    const name = legal.match(/legalName:\s*'([^']*)'/)[1];
    for (const f of files) {
      if (f === 'src/config/legal.ts' || f === 'src/config/supportChannel.ts' || f === 'server/_lib/support.ts') continue;
      if (f.startsWith('public/') && /extension|\.zip/.test(f)) continue;
      const text = read(f);
      assert.ok(!text.includes(email), `${f} repeats the seller mailbox`);
      if (phone) assert.ok(!text.includes(phone), `${f} repeats the seller phone`);
      if (name) assert.ok(!text.includes(name), `${f} repeats the seller legal name`);
    }
    assert.match(read('server/_lib/support.ts'), /SUPPORT_CONTACT_PATH = '\/contact'/);
    assert.equal(read('server/_lib/support.ts').includes(email), false);
    assert.match(read('src/config/supportChannel.ts'), new RegExp(`PUBLIC_SUPPORT_EMAIL = '${email.replace('.', '\\.')}'`));
  });

  test('the pages that identify the seller render it from SELLER_PROFILE', () => {
    for (const f of ['src/pages/Terms.tsx', 'src/pages/Privacy.tsx', 'src/pages/Refund.tsx', 'src/pages/Contact.tsx', 'src/components/Footer.tsx', 'src/prerender/StaticPages.tsx']) {
      assert.match(read(f), /SELLER_PROFILE|SellerIdentityBlock|sellerValue/, f);
    }
  });
});

// ── privacy policy and DPA ──────────────────────────────────────────────────────────────────────────────────────
describe('Privacy Policy and the DPA draft agree and make no unsupported claim', () => {
  const privacy = read('src/pages/Privacy.tsx');
  const terms = read('src/pages/Terms.tsx');
  const dpa = read('docs/compliance/DPA_DRAFT_FOR_LEGAL_REVIEW.md');

  test('the DPA is clearly a draft and is not presented as signed or approved', () => {
    assert.ok(dpa.includes('DRAFT — SUBJECT TO LEGAL REVIEW AND APPROVAL'));
    assert.match(dpa, /not\*\* signed|NOT an offer|not an offer/i);
    assert.doesNotMatch(dpa, /\bhas been (signed|approved)\b|\bis (hereby )?approved\b|legally approved agreement/i);
    for (const section of ['Parties and roles', 'Instructions', 'Confidentiality and access', 'Security', 'Sub-processors', 'Data subject requests', 'Personal data breaches', 'International transfers', 'Retention, return and deletion', 'Audits and cooperation', 'Liability, term, governing law', 'Annex 1', 'Annex 2', 'Annex 3', 'Annex 4', 'Annex 5']) {
      assert.ok(dpa.includes(section), `DPA section missing: ${section}`);
    }
  });

  test('public pages say the DPA is separate, on request, binding only when signed, and not held by every user', () => {
    assert.match(privacy, /A separate data processing agreement is not part of the service today/);
    assert.match(privacy, /applies only once both parties have signed it/);
    assert.match(privacy, /Individual users do not sign one/);
    assert.doesNotMatch(privacy + terms, /our DPA|signed DPA|DPA is (included|attached|approved)|we (have|offer) a (signed )?data processing agreement/i);
  });

  test('no GDPR / KVKK compliance claim in public pages, plan copy or the DPA', () => {
    const claimRe = /\b(GDPR|KVKK|DSGVO|RGPD)[ -](compliant|certified|ready|approved)|\bcompliant with (the )?(GDPR|KVKK)|fully compliant|ISO ?27001 certified|SOC ?2 (certified|compliant)/i;
    for (const f of ['src/pages/Privacy.tsx', 'src/pages/Terms.tsx', 'src/pages/Refund.tsx', 'src/pages/Contact.tsx', 'src/config/pricing.ts', 'src/lib/entitlements.ts', 'src/components/landing/FaqSection.tsx', 'src/components/landing/TrustStripSection.tsx', 'src/prerender/StaticPages.tsx', 'docs/compliance/DPA_DRAFT_FOR_LEGAL_REVIEW.md']) {
      assert.doesNotMatch(read(f), claimRe, f);
    }
    assert.doesNotMatch(read('src/lib/complianceAudit.ts'), /Compliance Audit Export/);
  });

  test('the sub-processors the DPA lists are the ones the Privacy Policy lists', () => {
    for (const provider of ['Supabase', 'Vercel', 'OpenAI', 'Paddle']) {
      assert.ok(privacy.includes(provider), `privacy: ${provider}`);
      assert.ok(dpa.includes(provider), `dpa: ${provider}`);
    }
  });

  test('transfers: no mechanism is claimed as in place; the DPA and the policy both say it is unverified', () => {
    assert.doesNotMatch(privacy, /we rely on appropriate safeguards such as Standard Contractual Clauses/i);
    assert.match(privacy, /we are still confirming them one by one/);
    assert.match(privacy, /do not state that any particular mechanism covers a given transfer/);
    assert.match(dpa, /not yet verified/i);
    assert.match(dpa, /does not claim that any of these transfers is lawful today/i);
  });

  test('breach and retention terms: no invented deadline or period', () => {
    assert.match(dpa, /without undue delay/);
    assert.doesNotMatch(dpa, /within \d+ ?(hours?|days?)|\d+ ?(hours?) after becoming aware/i);
    assert.doesNotMatch(dpa, /retain(ed)? for \d+|\d+ (days|months|years) after (termination|the end)/i);
    assert.match(dpa, /no automatic expiry/i);
    assert.match(read('src/pages/Privacy.tsx'), /There is no automatic expiry|no automatic expiry|not defined an automatic expiry/i);
  });

  test('the TOM annex separates what is in force from what is only proposed', () => {
    assert.match(dpa, /Planned, NOT in force/);
    assert.match(dpa, /Not in place/);
    assert.match(dpa, /Unverified/);
    assert.doesNotMatch(dpa, /\|\s*Hashed passcodes[^|]*\|[^|]*\|[^|]*\|\s*In force/);
  });
});

// ── data inventory and OpenAI flows ─────────────────────────────────────────────────────────────────────────────
describe('data inventory is complete and the OpenAI data flow is disclosed truthfully', () => {
  const inv = read('docs/compliance/DATA_PROCESSING_INVENTORY.md');
  const privacy = read('src/pages/Privacy.tsx');

  test('every required B2B data category is inventoried with its role and an UNVERIFIED marker where facts are unknown', () => {
    for (const needle of ['Original CV files', 'organization-cvs', 'cv_storage_path', 'Candidate label', 'Extracted source text', 'Evidence reports', 'Multi-CV batch', 'embeddings', 'Share links and passcodes', 'Organization, members', 'AI request content', 'logs', 'Backups']) {
      assert.ok(inv.toLowerCase().includes(needle.toLowerCase()), `inventory misses ${needle}`);
    }
    for (const col of ['Role', 'Retention', 'Deletion', 'Security controls', 'Transfer', 'Unresolved']) assert.ok(inv.includes(col), `column ${col}`);
    assert.ok((inv.match(/UNVERIFIED/g) ?? []).length >= 10);
    assert.match(inv, /Part B: Sovereign's own data/);
    assert.match(inv, /independent controller/);
  });

  test('every OpenAI call in the code is Chat Completions and none sets store, user or retention options', () => {
    const files = [...walk('server'), ...walk('api'), ...walk('supabase/functions')].filter((f) => f.endsWith('.ts'));
    let calls = 0;
    for (const f of files) {
      const text = read(f);
      for (const m of text.matchAll(/https:\/\/api\.openai\.com\/[^"'`\s)]*/g)) {
        calls++;
        assert.equal(m[0], 'https://api.openai.com/v1/chat/completions', `${f}: ${m[0]}`);
      }
      if (/api\.openai\.com/.test(text)) assert.doesNotMatch(text, /\bstore\s*:\s*true|safety_identifier|prompt_cache_retention|\/v1\/(responses|assistants|threads|files|vector_stores|batches|conversations|embeddings)/, f);
    }
    assert.ok(calls >= 10);
    assert.match(inv, /\/v1\/chat\/completions/);
  });

  test('the prompt cut-off the policy and inventory state is the one in the code', () => {
    const evidence = read('server/_lib/evidenceReport.ts');
    assert.match(evidence, /String\(documentText \?\? ''\)\.slice\(0, 12000\)/);
    assert.match(privacy, /first 12,000 characters/);
    assert.match(inv, /12,000 characters/);
  });

  test('the models the policy names are the models the B2B code calls', () => {
    assert.match(read('supabase/functions/b2b-evaluate-cv/index.ts'), /model: "gpt-4o"/);
    assert.match(read('server/batch/evaluate.ts'), /model: 'gpt-4o-mini'/);
    assert.match(privacy, /gpt-4o and gpt-4o-mini/);
  });

  test('the policy discloses what is and is not sent and does not claim OpenAI retention controls', () => {
    assert.match(privacy, /the original file is not sent to OpenAI/);
    assert.match(privacy, /we do not remove names, email addresses, phone numbers/);
    assert.match(privacy, /abuse-monitoring logs of API requests may be kept for up to 30 days/);
    assert.match(privacy, /do not claim that any extra OpenAI retention control, such as Zero Data Retention, is enabled/);
    assert.doesNotMatch(privacy, /OpenAI (never|does not) (stores?|retains?)|zero data retention is enabled|data is never stored/i);
  });

  test('the original file never reaches OpenAI: the prompt builder takes text only and no file API is used', () => {
    assert.match(read('server/_lib/evidenceReport.ts'), /export function buildExtractionUserPrompt\(documentText: string/);
    assert.match(read('src/lib/documentText.ts'), /pdfjs|getDocument/);
  });
});

// ── retention claims ────────────────────────────────────────────────────────────────────────────────────────────
describe('retention claims match behaviour', () => {
  test('no fixed retention period is published and none is claimed to be scheduled', () => {
    const legal = read('src/config/legal.ts');
    const profile = legal.match(/export const RETENTION_PROFILE = \{([\s\S]*?)\} as const;/)[1];
    for (const m of profile.matchAll(/(\w+):\s*'([^']*)'/g)) assert.equal(m[2], '', `${m[1]} would publish an owner period that the code cannot enforce`);
    assert.ok(!existsSync(join(ROOT, 'supabase/functions/retention-cleanup')));
    const privacy = read('src/pages/Privacy.tsx');
    assert.doesNotMatch(privacy, /deleted (automatically )?after \d+|retained for \d+ (days|months|years)/i);
  });
});

// ── Paddle catalog: descriptions ────────────────────────────────────────────────────────────────────────────────
describe('proposed Paddle descriptions are consistent with the product', () => {
  const limits = read('src/config/b2bLimits.ts');
  const num = (name) => Number(limits.match(new RegExp(`${name} = (\\d+)`))[1]);
  const pricing = read('src/config/pricing.ts');
  const credit = (plan) => Number(pricing.match(new RegExp(`${plan}: (\\d+),`))[1]);
  const b2b = PROPOSED_DESCRIPTIONS.enterprise;

  test('every number in the B2B text is the enforced limit', () => {
    assert.ok(b2b.includes(`${num('MAX_BULK_UPLOAD_FILES').toLocaleString('en-US')} CV files per upload`));
    assert.ok(b2b.includes(`up to ${num('MAX_MULTI_CV_DOCUMENTS')} documents per file`));
    assert.ok(b2b.includes(`${num('BULK_ANALYSES_PER_MINUTE')} bulk analyses per minute and ${num('MULTI_CV_REQUESTS_PER_10_MIN')} multi-CV file requests per 10 minutes per user`));
    assert.ok(b2b.includes(`${credit('enterprise').toLocaleString('en-US')} credits per month`));
    assert.ok(PROPOSED_DESCRIPTIONS.standard.includes(`${credit('standard').toLocaleString('en-US')} credits per month`));
    assert.ok(PROPOSED_DESCRIPTIONS.pro.includes(`${credit('pro').toLocaleString('en-US')} credits per month`));
    assert.ok(PROPOSED_DESCRIPTIONS.elite.includes(`${credit('elite').toLocaleString('en-US')} credits per month`));
    assert.match(read('supabase/functions/b2b-evaluate-cv/index.ts'), /MAX_EVALUATIONS_PER_MINUTE = 30/);
  });

  test('no description contains a removed or unsupported claim, and each fits Paddle\'s 2,048-character limit', () => {
    for (const [plan, text] of Object.entries(PROPOSED_DESCRIPTIONS)) {
      assert.ok(text.length <= 2048, `${plan}: ${text.length}`);
      for (const phrase of FORBIDDEN_DESCRIPTION_PHRASES) assert.ok(!text.toLowerCase().includes(phrase.toLowerCase()), `${plan} contains "${phrase}"`);
    }
  });

  test('the B2B text says what it does and what it does not do', () => {
    assert.match(b2b, /evidence report/);
    assert.match(b2b, /Agency bulk document processing/);
    assert.match(PROPOSED_DESCRIPTIONS.standard, /CV improvement and job-application optimization/);
    assert.doesNotMatch(PROPOSED_DESCRIPTIONS.standard, /CV Document Analyzer/);
    assert.match(PROPOSED_DESCRIPTIONS.pro, /CV improvement and job-application optimization/);
    assert.doesNotMatch(PROPOSED_DESCRIPTIONS.pro, /CV Document Analyzer/);
    assert.match(PROPOSED_DESCRIPTIONS.elite, /CV Document Analyzer/);
    assert.match(PROPOSED_DESCRIPTIONS.elite, /advisory fit estimate/);
    assert.match(PROPOSED_DESCRIPTIONS.elite, /orders job postings for the applicant\. It does not rank people/);
    assert.match(b2b, /filtered by processing state/);
    assert.match(b2b, /upload and queue limit/);
    assert.match(PROPOSED_DESCRIPTIONS.single_pass, /that balance is used before the Single Pass credit/);
    assert.match(b2b, /does not score, rank, shortlist or recommend people/);
    assert.match(b2b, /not a recruitment, staffing or placement service/i);
    assert.match(b2b, /lawful basis/);
    assert.doesNotMatch(b2b, /automatic(ally)? shortlist|best candidate|top candidates|suitab/i);
  });

  test('credit, rollover and pause wording follows the real rules', () => {
    // Same facts as CREDIT_RULES_NOTE / Terms section 5, stated more precisely.
    assert.match(pricing, /On monthly billing, unused credits expire at renewal and do not roll over\. On annual billing, one monthly allowance is added to unused credits per processed cycle, up to 2x the monthly allowance; months without a processed cycle are not added up\./);
    for (const plan of ['standard', 'pro', 'elite', 'enterprise']) {
      const t = PROPOSED_DESCRIPTIONS[plan];
      assert.match(t, /Monthly billing: unused credits do not roll over/, plan);
      // B2: one allowance per processed monthly cycle, no automatic build-up, capped at 2x.
      assert.match(t, /Credits are allocated when the monthly credit cycle is processed/, plan);
      assert.match(t, /one monthly allowance is added to unused credits per processed cycle, up to 2x the monthly allowance; months without a processed cycle are not added up/, plan);
      assert.doesNotMatch(t, /Credits are allocated every month|each month's allowance is added/, plan);
      // B1: the pause blocks credit-spending generation only, and never stops billing.
      assert.match(t, /Pausing the account in the app stops (generation that uses credits|credit-using generation and document analysis) (and|but) keeps your credits/, plan);
      assert.doesNotMatch(t, /stops AI use/, plan);
      assert.match(t, /does not stop billing|billing continues/, plan);
      assert.match(t, /20 credits/, plan);
    }
    // The SQL that really allocates credits: monthly resets to the limit, annual adds the limit and caps at twice the limit.
    const sql = read('supabase/migrations/20261219120000_sandbox_credit_alias_sync.sql');
    assert.match(sql, /IF v_period IN \('yearly', 'annual', 'annually'\) THEN\s+v_new_balance := LEAST\(v_remaining \+ v_limit, v_limit \* 2\);\s+ELSE\s+v_new_balance := v_limit;/);
    assert.match(read('server/_lib/planCredits.ts'), /remainingCredits: nextLimit,\s+reason: 'monthly_renewal'/);
    assert.match(read('supabase/functions/manage-subscription/index.ts'), /does NOT change Paddle billing/);
    assert.match(read('supabase/functions/manage-subscription/index.ts'), /Remaining credits are kept/);
    assert.match(read('src/pages/Terms.tsx'), /You can cancel at any time to stop future renewals/);
    assert.match(read('src/pages/Terms.tsx'), /You keep access until that period ends/);
  });

  test('what a credit pays for: only proposals, CVs and CV optimizations are charged, a failed one is refunded', () => {
    const policy = read('server/_lib/aiPolicy.ts');
    assert.match(policy, /SERVER_COST_PER_ACTION = 20/);
    assert.match(policy, /operation: 'proposal', credits: SERVER_COST_PER_ACTION/);
    assert.match(policy, /operation: 'cv', credits: SERVER_COST_PER_ACTION/);
    for (const free of ['optimize_proposal', 'smart_match', 'ats_narrative', 'followup', 'parse_dom', 'batch_evaluate']) {
      assert.match(policy, new RegExp(`operation: '${free}', credits: 0`), `${free} must stay uncharged for the description to be true`);
    }
    assert.match(read('server/_lib/aiGate.ts'), /outcome: genuine \? 'commit' : 'refund'/);
    assert.match(read('src/pages/Dashboard.tsx'), /Every account has one free proposal and one free CV/);
  });

  test('the Standard 3-per-day match limit and the Pro+ lift are what the policy says', () => {
    const policy = read('server/_lib/aiPolicy.ts');
    assert.match(policy, /operation: 'smart_match'[\s\S]*?nonProPlusDaily: \{ limit: 3, windowMs: 24 \* 60 \* MINUTE \}/);
    assert.match(read('server/_lib/aiCredits.ts'), /Standard and Free are not Pro\+/);
    // B3: the counter is an in-memory limiter per server instance, so the text must not present an exact, guaranteed cap.
    assert.match(read('server/_lib/rateLimit.ts'), /new Map/);
    assert.match(PROPOSED_DESCRIPTIONS.standard, /This plan includes daily job-analysis access subject to service fair-use controls; availability may vary/);
    assert.doesNotMatch(PROPOSED_DESCRIPTIONS.standard, /up to 3 per day|exactly 3|at most 3|maximum of 3|per account|guaranteed (cap|limit)/i);
    assert.doesNotMatch(PROPOSED_DESCRIPTIONS.standard, /\b3\b/);
    // The site card says the same thing as the Paddle description.
    assert.match(pricing, /This plan includes daily job-analysis access subject to service fair-use controls; availability may vary/);
    assert.match(PROPOSED_DESCRIPTIONS.pro, /without the daily restriction of the Standard plan/);
  });

  test('B2B document analysis is not metered, so the B2B text never says it spends credits', () => {
    assert.match(read('server/_lib/aiPolicy.ts'), /operation: 'batch_evaluate', credits: 0/);
    assert.doesNotMatch(read('supabase/functions/b2b-evaluate-cv/index.ts'), /apply_credit_change|consume_credit|consume_b2b_credit|deductActionCredits|assertActionCredits/);
    assert.match(read('src/config/b2bLimits.ts'), /not metered against subscription credits/);
    assert.match(b2b, /Document analysis uses no credits; technical limits are 30 bulk analyses per minute/);
    assert.match(b2b, /10,000 credits per month for the Elite generation tools/);
    assert.doesNotMatch(b2b, /(each|every) (AI action|analysis|document|CV)[^.\n]*uses? \d+ credits/i);
    assert.doesNotMatch(b2b, /credits? per (document|analysis|CV)/i);
  });

  test('features that are advertised in a description exist and work today', () => {
    // Multi-job proposal workspace: ranks job postings, then one paid /api/proposal call per chosen job.
    assert.match(read('src/lib/actions/ghostActions.ts'), /runPaidProposal\(/);
    assert.match(read('src/pages/ProposalEngineModule.tsx'), /feature="freelance_pitch"/);
    assert.match(read('src/lib/permissions.ts'), /freelance_pitch: 'FREELANCE_PITCH_GEN'/);
    // The separate "B2B Batch Generator" is switched off, so the text must not claim batch generation.
    assert.match(read('src/services/batchProposalService.ts'), /const BATCH_PROPOSALS_ENABLED = false;/);
    assert.doesNotMatch(PROPOSED_DESCRIPTIONS.elite, /batch generator|batch proposal/i);
    // Interview simulator: built-in questions and local feedback, no model call and no credits.
    const sim = read('src/services/interviewSim.ts');
    assert.match(sim, /return generateLocalQuestions\(cvText, jobDescription\);/);
    assert.doesNotMatch(sim, /fetch\(|invoke\(|\/api\//);
    assert.match(PROPOSED_DESCRIPTIONS.elite, /built-in templates[^.]*local check\. It is not AI-generated and uses no credits/);
    // No resume template picker exists, and no gate for templates is used by any screen: no template claim is made.
    for (const text of Object.values(PROPOSED_DESCRIPTIONS)) assert.doesNotMatch(text, /templates?\b[^.\n]*resume|resume[^.\n]*templates?\b/i);
    // Single Pass: one pass credit, same email, 14-day refund for an unused pass.
    assert.match(read('src/pages/Terms.tsx'), /grants one pass credit for a single AI generation/);
    assert.match(read('src/pages/Refund.tsx'), /mandatory consumer rights still apply/);
    assert.match(read('src/components/auth/SovereignGateModal.tsx'), /Use the same email you paid with/);
  });

  test('the proposal document quotes each description verbatim with its hash and says nothing was applied', () => {
    const doc = read('docs/compliance/PADDLE_LIVE_CATALOG_PROPOSED_UPDATES.md').replace(/\r\n/g, '\n');
    for (const [plan, text] of Object.entries(PROPOSED_DESCRIPTIONS)) {
      assert.ok(doc.includes(text.replace(/\r\n/g, '\n')), `${plan} text differs from the module`);
      assert.ok(doc.includes(sha256(text)), `${plan} hash`);
    }
    assert.match(doc, /NOT APPLIED/);
    assert.match(doc, /Owner approval of the exact text above: \*\*not given\*\*/);
    for (const id of Object.values(PADDLE_PRODUCT_IDS.production)) assert.ok(doc.includes(id));
  });

  test('catalog prices in the script equal the amounts the server charges', () => {
    const money = read('src/config/money.ts');
    const cents = (plan, key) => Number(money.match(new RegExp(`${plan}: \\{[^}]*${key}: (\\d+)`))[1]);
    const expect = new Map(EXPECTED_PRICES.map(([plan, interval, c]) => [`${plan}/${interval}`, c]));
    assert.equal(expect.get('standard/month'), cents('standard', 'monthly'));
    assert.equal(expect.get('standard/year'), cents('standard', 'annual'));
    assert.equal(expect.get('pro/year'), cents('pro', 'annual'));
    assert.equal(expect.get('elite/month'), cents('elite', 'monthly'));
    assert.equal(expect.get('enterprise/year'), cents('enterprise', 'annual'));
    assert.equal(expect.get('single_pass/once'), cents('single_pass', 'oneTime'));
  });

  test('reconcile flags the stale wording that is on Live, and reports prices as matching', () => {
    const live = {
      products: Object.entries(PADDLE_PRODUCT_IDS.production).map(([plan, id]) => ({
        id, name: plan, status: 'active', tax_category: 'saas',
        description: plan === 'enterprise' ? 'Process and rank up to 3,000 resumes per month with priority high speed processing. Detect fraudulent claims.' : PROPOSED_DESCRIPTIONS[plan],
      })),
      prices: EXPECTED_PRICES.map(([plan, interval, cents], i) => ({
        id: `pri_${i}`, product_id: PADDLE_PRODUCT_IDS.production[plan], status: 'active',
        unit_price: { amount: String(cents), currency_code: 'USD' }, tax_mode: 'location',
        billing_cycle: interval === 'once' ? null : { interval, frequency: 1 },
      })),
    };
    const findings = reconcileCatalog('production', live);
    assert.ok(findings.some((f) => f.plan === 'enterprise' && /monthly document cap/.test(f.issue)));
    assert.ok(findings.some((f) => f.plan === 'enterprise' && /ranking claim/.test(f.issue)));
    assert.equal(findings.filter((f) => f.level === 'error').length, 0);
    assert.equal(findings.filter((f) => f.level === 'ok').length, EXPECTED_PRICES.length);
    live.prices.push({ ...live.prices[0], id: 'pri_dup' });
    assert.ok(reconcileCatalog('production', live).some((f) => f.level === 'error' && /duplicate/.test(f.issue)));
  });
});

// ── Paddle environment safety and no accidental Live writes ─────────────────────────────────────────────────────
describe('the Paddle script cannot touch Live by accident and never prints a credential', () => {
  const SANDBOX_KEY = 'pdl_sdbx_apikey_TESTONLY_not_a_real_key';
  const LIVE_KEY = 'pdl_live_apikey_TESTONLY_not_a_real_key';
  const id = PADDLE_PRODUCT_IDS.production.enterprise;
  const sid = PADDLE_PRODUCT_IDS.sandbox.enterprise;
  const text = PROPOSED_DESCRIPTIONS.enterprise;

  test('the environment is mandatory and never defaulted', () => {
    assert.ok(environmentProblem({}));
    assert.ok(environmentProblem({ environment: 'live' }));
    assert.equal(environmentProblem({ environment: 'sandbox' }), null);
    assert.equal(environmentProblem({ environment: 'production' }), null);
    assert.deepEqual(parseArgs(['reconcile', '--environment', 'sandbox', '--apply']), { _: ['reconcile'], environment: 'sandbox', apply: true });
  });

  test('a key from the other environment, an unknown key or no key is refused', () => {
    assert.ok(keyProblem('sandbox', LIVE_KEY));
    assert.ok(keyProblem('production', SANDBOX_KEY));
    assert.ok(keyProblem('production', 'sk-something'));
    assert.ok(keyProblem('sandbox', ''));
    assert.equal(keyProblem('sandbox', SANDBOX_KEY), null);
  });

  test('description writes: id mapping, repeated id, current-hash proof and, for Live, approval flag and approved hash', () => {
    const base = { environment: 'production', plan: 'enterprise', product: id, confirm: id, 'expect-current-sha256': 'abc' };
    assert.equal(guardDescriptionWrite(base, {}).dryRun, true, 'default is a dry run');
    assert.equal(guardDescriptionWrite(base, {}).ok, true, 'a dry run needs no approval');
    assert.equal(guardDescriptionWrite({ ...base, apply: true }, {}).ok, false, 'Live write without the flag and approved hash');
    assert.equal(guardDescriptionWrite({ ...base, apply: true }, { PADDLE_ALLOW_LIVE_WRITE: 'OWNER_APPROVED_EXACT_TEXT' }).ok, false, 'flag alone is not enough');
    assert.equal(guardDescriptionWrite({ ...base, apply: true, 'approved-text-sha256': 'wrong' }, { PADDLE_ALLOW_LIVE_WRITE: 'OWNER_APPROVED_EXACT_TEXT' }).ok, false);
    assert.equal(guardDescriptionWrite({ ...base, apply: true, 'approved-text-sha256': sha256(text) }, { PADDLE_ALLOW_LIVE_WRITE: 'yes' }).ok, false);
    assert.equal(guardDescriptionWrite({ ...base, apply: true, 'approved-text-sha256': sha256(text) }, { PADDLE_ALLOW_LIVE_WRITE: 'OWNER_APPROVED_EXACT_TEXT' }).ok, true);
    assert.equal(guardDescriptionWrite({ ...base, confirm: 'pro_other' }, {}).ok, false, 'confirm must repeat the id');
    assert.equal(guardDescriptionWrite({ ...base, product: sid, confirm: sid }, {}).ok, false, 'a Sandbox id is not the Live product');
    assert.equal(guardDescriptionWrite({ ...base, plan: 'unknown' }, {}).ok, false);
    assert.equal(guardDescriptionWrite({ ...base, 'expect-current-sha256': undefined }, {}).ok, false, 'must prove the current text was read');
    assert.equal(guardDescriptionWrite({ ...base, environment: undefined }, {}).ok, false);
  });

  async function run(argv, env, responder) {
    const calls = [];
    const logs = [];
    const realFetch = globalThis.fetch;
    const realLog = console.log;
    const realErr = console.error;
    globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), method: init.method ?? 'GET' }); return responder(String(url), init); };
    console.log = (...a) => logs.push(a.join(' '));
    console.error = (...a) => logs.push(a.join(' '));
    try { const code = await main(argv, env); return { code, calls, out: logs.join('\n') }; }
    finally { globalThis.fetch = realFetch; console.log = realLog; console.error = realErr; }
  }
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  test('without an environment or a matching key nothing leaves the machine', async () => {
    const a = await run(['inspect'], { PADDLE_API_KEY: SANDBOX_KEY }, () => json({}));
    assert.equal(a.code, 2); assert.equal(a.calls.length, 0);
    const b = await run(['inspect', '--environment', 'production'], { PADDLE_API_KEY: SANDBOX_KEY }, () => json({}));
    assert.equal(b.code, 2); assert.equal(b.calls.length, 0);
    const c = await run(['inspect', '--environment', 'production'], {}, () => json({}));
    assert.equal(c.code, 2); assert.equal(c.calls.length, 0);
  });

  test('inspect and reconcile issue GET requests only, against the chosen environment, and print no key', async () => {
    const responder = (url) => url.includes('/products') ? json({ data: [], meta: { pagination: { has_more: false } } }) : json({ data: [], meta: { pagination: { has_more: false } } });
    for (const [command, env, key, host] of [['inspect', 'sandbox', SANDBOX_KEY, 'sandbox-api.paddle.com'], ['reconcile', 'production', LIVE_KEY, 'api.paddle.com']]) {
      const r = await run([command, '--environment', env], { PADDLE_API_KEY: key }, responder);
      assert.ok(r.calls.length >= 2);
      for (const c of r.calls) { assert.equal(c.method, 'GET'); assert.ok(new URL(c.url).host === host, c.url); }
      assert.ok(!r.out.includes(key));
      assert.ok(!r.out.includes('TESTONLY'));
      assert.match(r.out, env === 'production' ? /LIVE account/ : /\(sandbox\)/);
    }
  });

  test('apply-description is a dry run by default and writes nothing', async () => {
    const current = { id: sid, name: 'Sovereign B2B Plan', description: 'old text' };
    const r = await run(
      ['apply-description', '--environment', 'sandbox', '--plan', 'enterprise', '--product', sid, '--confirm', sid, '--expect-current-sha256', sha256('old text')],
      { PADDLE_API_KEY: SANDBOX_KEY }, () => json({ data: current }));
    assert.equal(r.code, 0);
    assert.ok(r.calls.every((c) => c.method === 'GET'));
    assert.match(r.out, /DRY RUN/);
  });

  test('a Live write is refused without the approval flag, even with --apply and a matching id', async () => {
    const r = await run(
      ['apply-description', '--environment', 'production', '--plan', 'enterprise', '--product', id, '--confirm', id, '--expect-current-sha256', sha256('old'), '--apply'],
      { PADDLE_API_KEY: LIVE_KEY }, () => json({ data: { id, description: 'old' } }));
    assert.equal(r.code, 2);
    assert.equal(r.calls.length, 0, 'refused before any request');
    assert.match(r.out, /refused/);
  });

  test('a changed description is never overwritten blindly', async () => {
    const r = await run(
      ['apply-description', '--environment', 'sandbox', '--plan', 'enterprise', '--product', sid, '--confirm', sid, '--expect-current-sha256', sha256('what I read'), '--apply'],
      { PADDLE_API_KEY: SANDBOX_KEY }, () => json({ data: { id: sid, name: 'x', description: 'someone changed it' } }));
    assert.equal(r.code, 2);
    assert.ok(r.calls.every((c) => c.method === 'GET'));
  });

  test('the only write in the script is a PATCH of /products/{id} with a description body', () => {
    const src = read('scripts/paddleCatalog.mjs');
    assert.equal((src.match(/method: '(POST|PUT|PATCH|DELETE)'/g) ?? []).length, 1);
    assert.match(src, /method: 'PATCH'/);
    assert.match(src, /\/products\/\$\{productId\}/);
    assert.match(src, /JSON\.stringify\(\{ description \}\)/);
    assert.doesNotMatch(src, /\/prices\/\$\{|\/subscriptions|\/customers|\/adjustments|\/notification-settings|\/checkout-domains|\/verifications/);
    assert.doesNotMatch(src, /process\.env\.PADDLE_API_KEY[^;]*console|console\.[a-z]+\([^)]*\bkey\b/);
  });

  test('no project automation runs a Paddle write: package scripts, CI, Vercel config and other scripts', () => {
    const pkg = JSON.parse(read('package.json'));
    for (const [name, cmd] of Object.entries(pkg.scripts)) assert.doesNotMatch(cmd, /apply-description|PADDLE_ALLOW_LIVE_WRITE|paddle (products|prices|subscriptions|customers|notification-settings|checkout-domains) (create|update|delete|cancel)/, `package.json script ${name}`);
    const automation = walk('.').filter((f) => /^(\.github\/|vercel\.json|scripts\/|supabase\/functions\/|api\/|server\/)/.test(f) && /\.(ya?ml|json|mjs|js|ts|sh|ps1)$/.test(f));
    for (const f of automation) {
      if (f === 'scripts/paddleCatalog.mjs') continue;
      assert.doesNotMatch(read(f), /apply-description|PADDLE_ALLOW_LIVE_WRITE|OWNER_APPROVED_EXACT_TEXT/, f);
    }
    for (const f of walk('.').filter((x) => /(^|\/)\.env/.test(x))) assert.doesNotMatch(read(f), /pdl_(live|sdbx)_[A-Za-z0-9]{8}/, `${f} holds a Paddle key`);
    const everyText = walk('.').filter((f) => /\.(md|mdc|mjs|ts|tsx|json|ya?ml|txt)$/.test(f) && !f.startsWith('tests/') && !f.includes('package-lock'));
    for (const f of everyText) assert.doesNotMatch(read(f), /pdl_(live|sdbx)_[A-Za-z0-9]{20,}/, `${f} contains something shaped like a Paddle API key`);
  });

  test('the Cursor rules tell the agent to verify the environment, default to Sandbox, stay read-only and never print secrets', () => {
    const rule = read('.cursor/rules/paddle-workflow.mdc');
    const agents = read('AGENTS.md');
    for (const needle of ['Verify the environment first', 'Default to Sandbox', 'Read-only by default', 'Never claim a change worked', 'Never print, log, echo, commit or write an API key', 'explicit approval', 'Record what you used', 'existing value']) {
      assert.ok(rule.includes(needle), needle);
    }
    assert.match(agents, /Sandbox by default/);
    assert.match(agents, /never change Live products/i);
    assert.match(rule, /official Paddle CLI/);
  });
});

// ── audit and operations documents ──────────────────────────────────────────────────────────────────────────────
describe('catalog audit and operations documents', () => {
  test('the audit lists the stale B2B claims and the Live ids, and says nothing was changed', () => {
    const audit = read('docs/compliance/PADDLE_CATALOG_AUDIT.md');
    assert.match(audit, /3,000 resumes per month/);
    assert.match(audit, /Read-only\. Nothing in Paddle was changed/);
    for (const id of Object.values(PADDLE_PRODUCT_IDS.production)) assert.ok(audit.includes(id), id);
    assert.match(audit, /Comstar Digital LABS/);
  });
  test('the operations guide states the install result honestly and the limits of the CLI and API', () => {
    const ops = read('docs/compliance/PADDLE_CLI_OPERATIONS.md');
    assert.match(ops, /Blocked by Windows/);
    assert.match(ops, /checksums\.txt/);
    assert.match(ops, /No\.\*\* The domain methods are `get`, `list`, `delete` and `verifyPaymentMethod`/);
    assert.match(ops, /approval is neither claimed nor predictable/);
  });
  test('the relative paths in the documents exist', () => {
    for (const f of ['docs/compliance/DATA_PROCESSING_INVENTORY.md', 'docs/compliance/DPA_DRAFT_FOR_LEGAL_REVIEW.md', 'docs/compliance/KVKK_GDPR_LEGAL_REVIEW_CHECKLIST.md', 'docs/compliance/PADDLE_CATALOG_AUDIT.md', 'docs/compliance/PADDLE_CLI_OPERATIONS.md', 'docs/compliance/PADDLE_LIVE_CATALOG_PROPOSED_UPDATES.md', 'docs/compliance/LEGAL_AND_SELLER_OPEN_ITEMS.md', 'scripts/paddleCatalog.mjs', 'scripts/paddle/proposedDescriptions.mjs', '.cursor/rules/paddle-workflow.mdc', 'AGENTS.md']) {
      assert.ok(existsSync(join(ROOT, f)), f);
    }
    assert.ok(relative(ROOT, ROOT) === '');
  });
});

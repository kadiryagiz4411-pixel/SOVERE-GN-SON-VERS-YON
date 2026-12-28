import { describe, test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');
process.env.SUPABASE_URL = 'https://sandbox.supabase.test';
process.env.SUPABASE_ANON_KEY = 'anon-test';
await import('../public/extension/page-state.js');
const pageState = globalThis.SovereignPageState;

const jobA = {
  pageUrl: 'https://jobs.example.test/roles/backend-a',
  jobTitle: 'Backend Engineer',
  jobDescription: 'We are hiring a backend engineer. Responsibilities: build APIs. Requirements: Node.js and PostgreSQL. Qualifications: production API experience.',
  pageText: 'We are hiring a backend engineer. Responsibilities: build APIs. Requirements: Node.js and PostgreSQL.',
  requiredSkills: ['Node.js', 'PostgreSQL'],
  hash: 'hash-a',
  discarded: false,
  kind: 'job',
};

const jobB = {
  ...jobA,
  pageUrl: 'https://jobs.example.test/roles/backend-b',
  jobTitle: 'Platform Engineer',
  jobDescription: 'Platform role. Requirements: Kubernetes and Terraform. This description is long enough to analyze as a separate opportunity page.',
  hash: 'hash-b',
};

describe('extension page identity', () => {
  test('a supported job page is extracted only when the text is long enough', () => {
    const support = pageState.supportFromScan(jobA, jobA.pageUrl);
    assert.equal(support.state, 'extracted');
    const hints = pageState.structuredHints(`${jobA.jobDescription}\nCompany: Northwind Labs\nSalary: $90,000\nRequired skills: Node.js, PostgreSQL`);
    assert.match(hints.responsibilities, /build APIs/i);
    assert.match(hints.qualifications, /production API experience/i);
    assert.equal(hints.company, 'Northwind Labs');
    assert.equal(hints.budget, '$90,000');
    assert.deepEqual(hints.skills, ['Node.js', 'PostgreSQL']);
  });

  test('an unsupported page does not keep a previous job result', () => {
    const support = pageState.supportFromScan({
      pageUrl: 'https://www.youtube.com/watch?v=abc',
      discarded: true,
      discardReason: 'non-job',
      pageText: '',
    }, 'https://www.youtube.com/watch?v=abc');
    assert.equal(support.state, 'unsupported');
    assert.equal(pageState.resultBelongsToPage(jobA, 'https://www.youtube.com/watch?v=abc', jobA.hash), false);
  });

  test('job A is not treated as the result for job B', () => {
    assert.equal(pageState.samePage(jobA.pageUrl, jobB.pageUrl), false);
    assert.equal(pageState.resultBelongsToPage({ url: jobA.pageUrl, hash: jobA.hash }, jobB.pageUrl, jobB.hash), false);
    assert.equal(pageState.resultBelongsToPage({ url: jobB.pageUrl, hash: jobB.hash }, jobB.pageUrl, jobB.hash), true);
  });

  test('a dynamic update with a new content hash invalidates the earlier result', () => {
    const updated = { url: jobA.pageUrl, hash: 'hash-a-updated' };
    assert.equal(pageState.resultBelongsToPage({ url: jobA.pageUrl, hash: jobA.hash }, jobA.pageUrl, updated.hash), false);
  });

  test('short page text is insufficient and is not analyzed', () => {
    const support = pageState.supportFromScan({
      pageUrl: jobA.pageUrl,
      jobDescription: 'Apply now',
      pageText: 'Apply now',
      discarded: false,
    }, jobA.pageUrl);
    assert.equal(support.state, 'insufficient');
  });

  test('plan labels follow the server plan and do not invent a higher plan', () => {
    assert.equal(pageState.planLabel('standard', false), 'Standard');
    assert.equal(pageState.planLabel('pro', false), 'Pro');
    assert.equal(pageState.planLabel('elite', false), 'Elite');
    assert.equal(pageState.planLabel('B2B_ENTERPRISE', true), 'Agency');
    assert.equal(pageState.planLabel('free', false), 'Free');
  });
});

describe('extension scan and analysis wiring', () => {
  const manifest = JSON.parse(read('public/extension/manifest.json'));
  const background = read('public/extension/background.js');
  const sidepanel = read('public/extension/sidepanel.js');
  const content = read('public/extension/content.js');
  const html = read('public/extension/sidepanel.html');

  test('the scrape is pinned to the active top frame and stale results are cleared', () => {
    assert.equal(manifest.version, '1.9.0');
    assert.match(background, /frameId: 0/);
    assert.match(background, /frameIds: \[0\]/);
    assert.match(background, /pageMatchesTab/);
    assert.match(content, /if \(!isTopFrame\)/);
    assert.match(sidepanel, /PAGE_IDENTITY_CHANGED/);
    assert.match(sidepanel, /resultBelongsToPage/);
    assert.match(sidepanel, /state\.scan = null/);
    assert.doesNotMatch(html, /Scan an Upwork job/);
    assert.doesNotMatch(sidepanel, /Scan an Upwork job/);
  });

  test('analysis and saving happen only from explicit side-panel actions', () => {
    assert.match(sidepanel, /type: 'PARSE_DOM'/);
    assert.match(sidepanel, /scoreOnly: true/);
    assert.match(sidepanel, /type: 'SMART_MATCH'/);
    assert.match(sidepanel, /type: 'SAVE_OPPORTUNITY'/);
    assert.match(background, /Page text stays local until the user explicitly starts analysis/);
    assert.match(background, /Analysis is started only by an explicit side-panel action/);
    assert.doesNotMatch(content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''), /\bfetch\(/);
  });

  test('the rebuilt panel exposes the working sections and real Sovereign routes', () => {
    for (const label of ['Home', 'Current page', 'Analysis', 'CV and proposal', 'Apply Queue', 'Account', 'Settings']) {
      assert.match(html, new RegExp(label));
    }
    assert.match(html, /https:\/\/sovereignapp\.pro\/b2b/);
    assert.match(html, /https:\/\/sovereignapp\.pro\/apply-queue/);
    assert.match(sidepanel, /\/cv-builder/);
    assert.match(sidepanel, /cover-letter/);
    assert.match(read('src/pages/CVBuilder.tsx'), /requestExtensionHandoff/);
    assert.match(read('src/pages/Dashboard.tsx'), /handoff\.intent === 'cover-letter'/);
  });

  test('agency access is taken from the server flag and organization fields stay server-scoped', () => {
    assert.match(sidepanel, /hasB2BAccess === true/);
    assert.doesNotMatch(sidepanel, /enterprise\|agency\|b2b/);
    const me = read('server/extension/me.ts');
    assert.match(me, /get_my_organization/);
    assert.match(me, /if \(!allowed\) return empty/);
    assert.match(me, /orgId: organization\.orgId/);
  });

  test('the extension does not deduct credits or trust a client plan label', () => {
    assert.doesNotMatch(sidepanel, /remainingCredits\s*[-+]=|deduct|planType\s*=/);
    assert.match(sidepanel, /Plan and access come from Sovereign/);
    assert.match(background, /data\.remainingCredits/);
    assert.doesNotMatch(background, /credits_remaining|credits_balance/);
  });

  test('fit copy stays an estimate and the panel does not rank candidates', () => {
    assert.match(html, /not a hiring probability/);
    assert.doesNotMatch(sidepanel, /High Probability|Shortlist Candidate|hire\/reject/i);
    assert.doesNotMatch(html, /High Probability/);
  });
});

describe('extension account isolation on /api/extension/me', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  test('a personal account does not receive another organization name', async () => {
    const me = (await import('../server/extension/me.ts')).default;
    const calls = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      calls.push(url.pathname);
      if (url.pathname === '/auth/v1/user') {
        return new Response(JSON.stringify({
          id: '11111111-1111-4111-8111-111111111111',
          email: 'person@example.test',
          email_confirmed_at: '2026-01-01T00:00:00Z',
        }), { status: 200 });
      }
      if (url.pathname === '/rest/v1/profiles') {
        return new Response(JSON.stringify([{
          plan_type: 'standard',
          org_id: 'org-other',
          org_role: 'member',
          remaining_credits: 12,
          subscription_status: 'active',
        }]), { status: 200 });
      }
      if (url.pathname.includes('organization') || url.pathname.includes('get_my_organization')) {
        return new Response(JSON.stringify({ id: 'org-other', name: 'Other Agency', role: 'admin' }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    };
    const body = await (await me.GET(new Request('https://app.example.test/api/extension/me', {
      headers: { Authorization: 'Bearer abc.def.ghi' },
    }))).json();
    assert.equal(body.hasB2BAccess, false);
    assert.equal(body.orgName, '');
    assert.equal(body.orgId, '');
    assert.equal(body.planType, 'standard');
    assert.equal(body.remainingCredits, 12);
    assert.equal(calls.some((path) => path.includes('get_my_organization') || path.includes('/organizations')), false);
  });
});

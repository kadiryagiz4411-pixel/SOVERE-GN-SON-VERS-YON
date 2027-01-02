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
  pageType: 'job',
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
      pageUrl: 'chrome://extensions',
      discarded: true,
      discardReason: 'restricted',
      pageText: '',
    }, 'chrome://extensions');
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

  test('read permission is bound to the tab captured before the prompt', () => {
    const intended = { tabId: 7, url: 'https://jobs.example.test/roles/backend' };
    assert.deepEqual(pageState.pageReadOrigins(intended.url), ['https://jobs.example.test/*']);
    assert.deepEqual(pageState.pageReadOrigins('https://sovereignapp.pro/dashboard'), []);
    assert.deepEqual(pageState.pageReadOrigins('not-a-url'), []);
    assert.equal(pageState.decidePageRead({ intended, current: intended, permission: 'granted' }).ok, true);
    assert.match(
      pageState.decidePageRead({ intended, current: intended, permission: 'denied' }).reason,
      /not granted|until you allow it/,
    );
    assert.match(
      pageState.decidePageRead({
        intended,
        current: { tabId: 8, url: 'https://jobs.example.test/roles/other' },
        permission: 'granted',
      }).reason,
      /tab changed/,
    );
    assert.match(
      pageState.decidePageRead({
        intended,
        current: { tabId: 7, url: 'https://jobs.example.test/roles/backend-b' },
        permission: 'granted',
      }).reason,
      /tab changed/,
    );
  });

  test('a CV page with enough text can be used for CV actions', () => {
    const support = pageState.supportFromScan({
      pageUrl: 'https://example.test/cv/alex',
      pageType: 'cv',
      kind: 'cv',
      jobDescription: 'Professional summary. Work experience at Northwind Labs. Education and skills in Node.js and PostgreSQL.',
      pageText: 'Professional summary. Work experience at Northwind Labs. Education and skills in Node.js and PostgreSQL.',
      discarded: false,
    }, 'https://example.test/cv/alex');
    assert.equal(support.state, 'extracted');
    assert.equal(support.pageType, 'cv');
  });

  test('a general webpage with enough text is analyzable and is not treated as a job', () => {
    const support = pageState.supportFromScan({
      pageUrl: 'https://example.test/pasta',
      pageType: 'general',
      jobDescription: 'This cooking article is long enough to pass a length check. It mentions a job, a company, and experience in ordinary language without a posting.',
      pageText: 'This cooking article is long enough to pass a length check. It mentions a job, a company, and experience in ordinary language without a posting.',
      discarded: false,
    }, 'https://example.test/pasta');
    assert.equal(support.state, 'extracted');
    assert.equal(support.pageType, 'general');
    assert.equal(support.reason, '');
  });

  test('a short general webpage stays insufficient and is not treated as a job', () => {
    const support = pageState.supportFromScan({
      pageUrl: 'https://example.test/short',
      pageType: 'general',
      jobDescription: 'Too short to analyze as a readable page.',
      pageText: 'Too short to analyze as a readable page.',
      discarded: false,
    }, 'https://example.test/short');
    assert.equal(support.state, 'insufficient');
    assert.equal(support.pageType, 'general');
    assert.match(support.reason, /not enough readable text/i);
  });

  test('a stale asynchronous result is rejected when the sequence or hash changed', () => {
    assert.equal(pageState.acceptAsyncResult(1, 1, 'hash-a', 'hash-a'), true);
    assert.equal(pageState.acceptAsyncResult(1, 2, 'hash-a', 'hash-a'), false);
    assert.equal(pageState.acceptAsyncResult(2, 2, 'hash-a', 'hash-b'), false);
  });

  test('proposal generation is blocked for incomplete feed previews and allowed for isolated complete listings', () => {
    const incomplete = pageState.generationEligibility({
      action: 'create-proposal',
      cvText: 'Experienced software QA tester with documented Russian-language client work.',
      scan: {
        pageType: 'upwork',
        state: 'incomplete',
        title: 'Word Game Play Testing in Russian',
        description: 'We are seeking a Russian-speaking freelancer to play test our word game. The task involves playing the game, identifying bugs, and providing feedback.',
        listingSource: 'feed-preview',
        listingComplete: false,
      },
    });
    assert.equal(incomplete.ok, false);
    assert.match(incomplete.reason, /feed preview/i);

    const ready = pageState.generationEligibility({
      action: 'create-proposal',
      cvText: 'Experienced software QA tester with documented Russian-language client work.',
      scan: {
        pageType: 'upwork',
        state: 'extracted',
        title: 'Word Game Play Testing in Russian',
        description: 'We are seeking a Russian-speaking freelancer to play test our word game. The task involves playing the game, identifying bugs, and providing feedback on the user experience.',
        listingSource: 'detail',
        listingComplete: true,
      },
    });
    assert.equal(ready.ok, true);

    const cvReady = pageState.generationEligibility({
      action: 'create-cv',
      cvText: 'Experienced software QA tester with documented Russian-language client work.',
      scan: {
        pageType: 'upwork',
        state: 'extracted',
        title: 'Word Game Play Testing in Russian',
        description: 'We are seeking a Russian-speaking freelancer to play test our word game. The task involves playing the game, identifying bugs, and providing feedback on the user experience.',
        listingSource: 'detail',
        listingComplete: true,
      },
    });
    assert.equal(cvReady.ok, true);

    const noCv = pageState.generationEligibility({
      action: 'create-cv',
      cvText: '',
      scan: {
        pageType: 'upwork',
        state: 'extracted',
        title: 'Word Game Play Testing in Russian',
        description: 'We are seeking a Russian-speaking freelancer to play test our word game. The task involves playing the game, identifying bugs, and providing feedback on the user experience.',
        listingSource: 'detail',
        listingComplete: true,
      },
    });
    assert.equal(noCv.ok, false);
    assert.match(noCv.reason, /CV/i);

    const truncated = pageState.generationEligibility({
      action: 'create-proposal',
      cvText: 'Experienced software QA tester with documented Russian-language client work.',
      scan: {
        pageType: 'upwork',
        state: 'extracted',
        title: 'Word Game Play Testing in Russian',
        description: 'We are seeking a Russian-speaking freelancer to play test our word game. The task involves playing the game, identifying bugs, and providing feedback on the user experience...',
        listingSource: 'detail',
        listingComplete: true,
        listingId: 'job-a',
      },
    });
    assert.equal(truncated.ok, false);
    assert.match(truncated.reason, /truncated preview/i);
  });

  test('a stale listing hash cannot be treated as the current listing result', () => {
    assert.equal(pageState.acceptAsyncResult(4, 5, 'listing-a', 'listing-a'), false);
    assert.equal(pageState.acceptAsyncResult(5, 5, 'listing-a', 'listing-b'), false);
    assert.equal(pageState.resultBelongsToPage({ url: jobA.pageUrl, hash: 'listing-a' }, jobA.pageUrl, 'listing-b'), false);
  });

  test('feed-preview scans are marked incomplete while complete isolated listings stay extracted', () => {
    const preview = pageState.supportFromScan({
      pageUrl: 'https://www.upwork.com/nx/find-work/',
      pageType: 'upwork',
      jobDescription: 'We are seeking a Russian-speaking freelancer to play test our word game. Short preview text for the feed card.',
      listingSource: 'feed-preview',
      listingComplete: false,
      discardReason: 'feed-preview',
    }, 'https://www.upwork.com/nx/find-work/');
    assert.equal(preview.state, 'incomplete');

    const detail = pageState.supportFromScan({
      pageUrl: 'https://www.upwork.com/jobs/word-game',
      pageType: 'upwork',
      jobDescription: 'We are seeking a Russian-speaking freelancer to play test our word game. The task involves playing the game, identifying bugs, and providing feedback on the user experience. The ideal candidate should have experience in software QA.',
      listingSource: 'detail',
      listingComplete: true,
    }, 'https://www.upwork.com/jobs/word-game');
    assert.equal(detail.state, 'extracted');
  });

  test('matching requires a signed-in user, a current opportunity, and a CV', () => {
    const opportunity = {
      scan: { pageType: 'job', title: 'Backend Engineer' },
      analysis: { hash: 'hash-a' },
    };
    assert.equal(pageState.matchReadiness({ signedIn: false, opportunity, cvText: 'Node.js and PostgreSQL experience on billing APIs.' }).ok, false);
    assert.match(pageState.matchReadiness({ signedIn: true, opportunity: null, cvText: 'Node.js and PostgreSQL experience on billing APIs.' }).reason, /opportunity/i);
    assert.match(pageState.matchReadiness({ signedIn: true, opportunity, cvText: '' }).reason, /No CV/i);
    assert.match(pageState.matchReadiness({ signedIn: true, sessionExpired: true, opportunity, cvText: 'Node.js and PostgreSQL experience on billing APIs.' }).reason, /Session expired/);
    assert.match(pageState.matchReadiness({ signedIn: true, entitled: false, opportunity, cvText: 'Node.js and PostgreSQL experience on billing APIs.' }).reason, /access/i);
    assert.equal(pageState.matchReadiness({ signedIn: true, opportunity, cvText: 'Node.js and PostgreSQL experience on billing APIs.' }).ok, true);
    const evidence = pageState.evidenceFromCv(['Node.js', 'Kubernetes', 'Terraform'], 'Built Node.js services. Some Terraform notes.', ['Node.js']);
    assert.deepEqual(evidence.partial, ['Terraform']);
    assert.deepEqual(evidence.missing, ['Kubernetes']);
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
    assert.equal(manifest.version, '1.10.0');
    assert.deepEqual(manifest.content_scripts[0].matches, ['https://sovereignapp.pro/*', 'https://www.sovereignapp.pro/*']);
    assert.deepEqual(manifest.host_permissions, ['https://sovereignapp.pro/*', 'https://www.sovereignapp.pro/*']);
    assert.deepEqual(manifest.optional_host_permissions, ['https://*/*', 'http://*/*']);
    assert.match(sidepanel, /permissions\.request/);
    assert.match(sidepanel, /readActiveIdentity/);
    assert.match(sidepanel, /decidePageRead/);
    const readPageSource = sidepanel.slice(sidepanel.indexOf('async function readPage'), sidepanel.indexOf('function useManualText'));
    assert.ok(readPageSource.indexOf('requestPageAccess(clickPage.url)') < readPageSource.indexOf('await readActiveIdentity'));
    assert.match(readPageSource, /The active tab changed before the page could be read/);
    assert.doesNotMatch(sidepanel, /https:\/\/\*\/\*/);
    assert.doesNotMatch(sidepanel, /http:\/\/\*\/\*/);
    assert.equal(manifest.content_scripts[0].all_frames, false);
    assert.match(background, /files: \['extract\.js'\]/);
    assert.match(background, /frameIds: \[0\]/);
    assert.match(background, /pageMatchesTab/);
    assert.match(background, /if \(!tabUrl \|\| !pageUrl\) return false/);
    assert.match(content, /if \(!isTopFrame\)/);
    assert.match(content, /pushState/);
    assert.match(sidepanel, /PAGE_IDENTITY_CHANGED/);
    assert.match(sidepanel, /resultBelongsToPage/);
    assert.match(sidepanel, /state\.scan = null/);
    assert.match(sidepanel, /tabId/);
    assert.match(read('public/extension/extract.js'), /readActivePage/);
    assert.doesNotMatch(html, /Scan an Upwork job/);
    assert.doesNotMatch(sidepanel, /Scan an Upwork job/);
  });

  test('analysis and saving happen only from explicit side-panel actions', () => {
    assert.match(sidepanel, /type: 'PARSE_DOM'/);
    assert.match(sidepanel, /scoreOnly: true/);
    assert.match(sidepanel, /type: 'SMART_MATCH'/);
    assert.match(sidepanel, /type: 'SAVE_OPPORTUNITY'/);
    assert.match(sidepanel, /type: 'ADD_APPLY_QUEUE'/);
    assert.match(sidepanel, /type: 'CHECK_PAGE_IDENTITY'/);
    assert.match(sidepanel, /SET_ACTIVE_LISTING/);
    assert.match(sidepanel, /listing changed|newly selected listing|active listing changed/i);
    assert.match(read('public/extension/background.js'), /SET_ACTIVE_LISTING/);
    assert.match(sidepanel, /Match Against Opportunity|matchOpportunity/);
    assert.match(background, /intent: 'save'/);
    assert.match(background, /intent: 'queue'/);
    assert.match(background, /Page text stays local until the user explicitly starts analysis/);
    assert.match(background, /Analysis is started only by an explicit side-panel action/);
    assert.doesNotMatch(content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''), /\bfetch\(/);
  });

  test('the rebuilt panel exposes the working sections and real Sovereign routes', () => {
    for (const label of ['Page', 'Apply Queue', 'Account', 'Settings', 'Create CV for this job', 'Generated document']) {
      assert.match(`${html}\n${sidepanel}`, new RegExp(label));
    }
    assert.match(html, /https:\/\/sovereignapp\.pro\/b2b/);
    assert.match(html, /https:\/\/sovereignapp\.pro\/apply-queue/);
    assert.match(html, /https:\/\/sovereignapp\.pro\/pipeline/);
    assert.match(html, /Refresh \/ Rescan/);
    assert.match(html, /Analyze CV/);
    assert.match(html, /Match Against Opportunity/);
    assert.match(sidepanel, /\/cv-analyzer/);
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

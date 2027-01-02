import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  process.env.CHROME_PATH || '',
].filter(Boolean);

function chromePath() {
  const found = CHROME_CANDIDATES.find((path) => existsSync(path));
  if (!found) throw new Error('Chrome is required for extension extraction tests.');
  return found;
}

function contentType(file) {
  return ({
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
  })[extname(file)] || 'application/octet-stream';
}

function startServer() {
  const server = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = join(ROOT, rel);
    if (!file.startsWith(ROOT) || !existsSync(file)) {
      res.writeHead(404);
      res.end('missing');
      return;
    }
    res.writeHead(200, { 'content-type': contentType(file) });
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function cdp(ws, method, params = {}) {
  const id = cdp.nextId = (cdp.nextId || 0) + 1;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 20000);
    const onMessage = (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener('message', onMessage);
      if (message.error) reject(new Error(message.error.message || method));
      else resolve(message.result);
    };
    ws.addEventListener('message', onMessage);
  });
}

async function openChrome(port) {
  const profile = mkdtempSync(join(tmpdir(), 'sovereign-ext-'));
  const child = spawn(chromePath(), [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ], { stdio: 'ignore' });
  const started = Date.now();
  let version;
  while (Date.now() - started < 15000) {
    try {
      version = await fetch(`http://127.0.0.1:${port}/json/version`).then((res) => res.json());
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  if (!version?.webSocketDebuggerUrl) {
    child.kill();
    throw new Error('Chrome debugging endpoint did not start.');
  }
  const pageInfo = await fetch(`http://127.0.0.1:${port}/json/list`).then((res) => res.json());
  const page = pageInfo.find((item) => item.type === 'page') || pageInfo[0];
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });
  await cdp(ws, 'Page.enable');
  await cdp(ws, 'Runtime.enable');
  return { child, profile, ws };
}

async function evaluate(ws, expression) {
  const result = await cdp(ws, 'Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'evaluate failed');
  }
  return result.result?.value;
}

describe('extension active page extraction', () => {
  let server;
  let origin;
  let chrome;

  before(async () => {
    server = await startServer();
    origin = `http://127.0.0.1:${server.address().port}`;
    chrome = await openChrome(9223 + Math.floor(Math.random() * 200));
  });

  after(async () => {
    try { chrome?.ws?.close(); } catch { /* closed */ }
    try { chrome?.child?.kill(); } catch { /* closed */ }
    try { if (chrome?.profile) rmSync(chrome.profile, { recursive: true, force: true }); } catch { /* temp profile */ }
    await new Promise((resolve) => server?.close(resolve));
  });

  async function open(path) {
    await cdp(chrome.ws, 'Page.navigate', { url: `${origin}${path}` });
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  async function extract() {
    return evaluate(chrome.ws, `(async () => {
      const src = await (await fetch('/public/extension/extract.js')).text();
      (0, eval)(src);
      return SovereignExtract.readActivePage();
    })()`);
  }

  test('a noisy job page keeps the posting and drops navigation, ads, related jobs, and CV contact lines', async () => {
    await open('/tests/fixtures/extension/job-with-noise.html');
    const page = await extract();
    assert.equal(page.pageType, 'job');
    assert.match(page.jobDescription, /Build APIs/);
    assert.match(page.jobDescription, /Node\.js and PostgreSQL/);
    assert.doesNotMatch(page.jobDescription, /Sign in/);
    assert.doesNotMatch(page.jobDescription, /Advertisement/);
    assert.doesNotMatch(page.jobDescription, /Graphic Designer/);
    assert.doesNotMatch(page.jobDescription, /jane\.doe@example\.com/);
    assert.doesNotMatch(page.jobDescription, /555 0100/);
  });

  test('a standard job page keeps the open posting when a sidebar job is visible', async () => {
    await open('/tests/fixtures/extension/job-with-sidebar.html');
    await evaluate(chrome.ws, 'window.scrollTo(0, 900)');
    const page = await extract();
    assert.equal(page.jobTitle, 'Backend Engineer');
    assert.match(page.jobDescription, /Northwind Labs/);
    assert.doesNotMatch(page.jobDescription, /Graphic Designer/);
    assert.equal(page.pageType, 'job');
    assert.equal(page.discarded, false);
    assert.match(page.structuredJob.company, /Northwind Labs/);
    assert.match(page.budget, /120,000/);
    assert.ok(page.requiredSkills.includes('Node.js'));
    assert.ok(page.requiredSkills.includes('PostgreSQL'));
    assert.equal(page.opportunities.some((item) => item.title === 'Responsibilities'), false);
  });

  test('a delayed job page is read after the content appears', async () => {
    await open('/tests/fixtures/extension/delayed-job.html');
    const page = await extract();
    assert.equal(page.jobTitle, 'Platform Engineer');
    assert.match(page.jobDescription, /Harbor Systems/);
    assert.match(page.jobDescription, /Kubernetes/);
    assert.equal(page.discarded, false);
  });

  test('an SPA job change is extracted as the new page, not the previous job', async () => {
    await open('/tests/fixtures/extension/spa-job.html');
    const first = await extract();
    assert.equal(first.jobTitle, 'Job A Role');
    await evaluate(chrome.ws, "window.showJob('b')");
    const second = await extract();
    assert.equal(second.jobTitle, 'Job B Role');
    assert.match(second.jobDescription, /Kubernetes/);
    assert.doesNotMatch(second.jobDescription, /Job A/);
    assert.notEqual(second.hash, first.hash);
    assert.notEqual(second.pageUrl, first.pageUrl);
  });

  test('a freelance page is classified and keeps the stated budget', async () => {
    await open('/tests/fixtures/extension/freelance-page.html');
    const page = await extract();
    assert.equal(page.pageType, 'freelance');
    assert.match(page.budget, /1,500/);
    assert.match(page.structuredJob.company, /Harbor Studio/);
  });

  test('a CV page is classified as a CV and is not treated as a job', async () => {
    await open('/tests/fixtures/extension/cv-page.html');
    const page = await extract();
    assert.equal(page.pageType, 'cv');
    assert.equal(page.kind, 'cv');
    assert.match(page.jobDescription, /Work experience/);
  });

  test('a short page is insufficient and does not invent a job', async () => {
    await open('/tests/fixtures/extension/short-page.html');
    const page = await extract();
    assert.equal(page.discarded, true);
    assert.equal(page.discardReason, 'insufficient');
    assert.ok(String(page.jobDescription || '').length < 80);
  });

  test('a same-page job change invalidates the earlier fingerprint and reads the new job', async () => {
    await open('/tests/fixtures/extension/same-page-jobs.html');
    const first = await extract();
    const firstUrl = await evaluate(chrome.ws, 'location.href');
    const firstTitle = await evaluate(chrome.ws, 'document.title');
    assert.equal(first.jobTitle, 'Job A Role');
    assert.equal(first.pageType, 'job');
    await evaluate(chrome.ws, "document.getElementById('job-b').click()");
    const fingerprint = await evaluate(chrome.ws, `(async () => {
      const src = await (await fetch('/public/extension/extract.js')).text();
      (0, eval)(src);
      return SovereignExtract.fingerprintPage(document);
    })()`);
    assert.equal(await evaluate(chrome.ws, 'location.href'), firstUrl);
    assert.equal(await evaluate(chrome.ws, 'document.title'), firstTitle);
    assert.notEqual(fingerprint.hash, first.hash);
    const second = await extract();
    assert.equal(second.jobTitle, 'Job B Role');
    assert.match(second.jobDescription, /Kubernetes/);
    assert.doesNotMatch(second.jobDescription, /Job A Role/);
    assert.equal(second.pageUrl, first.pageUrl);
  });

  test('sidebar selection changes the open job without a URL or title change', async () => {
    await open('/tests/fixtures/extension/sidebar-select.html');
    const first = await extract();
    assert.equal(first.jobTitle, 'Backend Engineer');
    await evaluate(chrome.ws, "window.selectSidebarJob('b')");
    const second = await extract();
    assert.equal(second.pageUrl, first.pageUrl);
    assert.equal(await evaluate(chrome.ws, 'document.title'), 'Careers');
    assert.equal(second.jobTitle, 'Platform Engineer');
    assert.match(second.jobDescription, /Kubernetes/);
    assert.doesNotMatch(second.jobDescription, /Backend Engineer/);
    assert.notEqual(second.hash, first.hash);
  });

  test('back navigation restores the previous job instead of the later one', async () => {
    await open('/tests/fixtures/extension/spa-job.html');
    const first = await extract();
    await evaluate(chrome.ws, "window.showJob('b')");
    const second = await extract();
    assert.equal(second.jobTitle, 'Job B Role');
    await evaluate(chrome.ws, 'history.back()');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const restored = await extract();
    assert.equal(restored.jobTitle, 'Job A Role');
    assert.notEqual(restored.hash, second.hash);
    assert.equal(first.jobTitle, restored.jobTitle);
  });

  test('delayed content changes the fingerprint after the job appears', async () => {
    await open('/tests/fixtures/extension/delayed-job.html');
    const early = await evaluate(chrome.ws, `(async () => {
      const src = await (await fetch('/public/extension/extract.js')).text();
      (0, eval)(src);
      return SovereignExtract.fingerprintPage(document);
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 2800));
    const page = await extract();
    assert.equal(page.jobTitle, 'Platform Engineer');
    assert.notEqual(page.hash, early.hash);
  });

  test('a general webpage with job-like words is not classified as an opportunity', async () => {
    await open('/tests/fixtures/extension/general-page.html');
    const page = await extract();
    assert.equal(page.pageType, 'general');
    assert.notEqual(page.contentType, 'JOB_POSTING');
    const weak = await evaluate(chrome.ws, `SovereignExtract.classify('https://example.test/about', 'About', 'Our company offers work and a job with years of experience in the community. This page is long enough to pass a length check without a posting.')`);
    assert.equal(weak.pageType, 'general');
    assert.equal(page.opportunities.length, 0);
  });

  test('an empty page is not treated as usable content', async () => {
    await open('/tests/fixtures/extension/empty-page.html');
    const page = await extract();
    assert.equal(page.discarded, true);
    assert.notEqual(page.pageType, 'job');
    assert.notEqual(page.pageType, 'cv');
  });

  test('a CV document preview is classified as a CV when the preview text is readable', async () => {
    await open('/tests/fixtures/extension/cv-preview.html');
    const page = await extract();
    assert.equal(page.pageType, 'cv');
    assert.match(page.jobDescription, /Alex Rivera/);
    assert.match(page.cvSections.experience, /Northwind Labs/);
  });

  test('content that appears after scrolling is included in the read', async () => {
    await open('/tests/fixtures/extension/scroll-job.html');
    const page = await extract();
    assert.equal(page.pageType, 'job');
    assert.match(page.jobDescription, /warehouse pipelines/);
    assert.ok(page.requiredSkills.includes('SQL'));
  });

  test('a job list selects the topmost card as an incomplete feed preview without mixing cards', async () => {
    await open('/tests/fixtures/extension/job-list.html');
    const page = await extract();
    assert.equal(page.jobTitle, 'Backend Engineer');
    assert.equal(page.listingSource, 'feed-preview');
    assert.equal(page.listingComplete, false);
    assert.equal(page.needsSelection, false);
    assert.ok(page.opportunities.length >= 2);
    assert.match(page.jobDescription, /Northwind Labs/);
    assert.doesNotMatch(page.jobDescription, /Harbor Systems/);
    assert.doesNotMatch(page.jobDescription, /Platform Engineer/);
  });

  test('Upwork find-work feed isolates the first visible listing and never mixes the neighbouring card', async () => {
    await open('/tests/fixtures/extension/upwork-find-work-feed.html');
    const page = await extract();
    assert.equal(page.jobTitle, 'Word Game Play Testing in Russian');
    assert.equal(page.selectedListing?.id, 'word-game-ru');
    assert.match(page.jobDescription, /Russian-speaking freelancer/);
    assert.match(page.jobDescription, /play test our word game/);
    assert.match(page.jobDescription, /identifying bugs/);
    assert.match(page.budget, /10/);
    assert.match(page.budget, /15|hourly|Hourly/i);
    assert.doesNotMatch(page.budget, /Fixed/i);
    assert.match(page.structuredJob.location, /Turkey/);
    assert.doesNotMatch(page.jobDescription, /UGC creator/);
    assert.doesNotMatch(page.jobDescription, /Greece/);
    assert.doesNotMatch(page.structuredJob.location || '', /Greece/);
    assert.doesNotMatch(JSON.stringify(page.structuredJob), /Fixed-price: \$10/);
    assert.ok(page.opportunities.some((item) => item.title === 'UGC creator, Turkish'));
    assert.equal(page.opportunities.find((item) => item.title === 'UGC creator, Turkish')?.location, 'Greece');
    assert.ok((page.languages || page.structuredJob.languages || []).includes('Russian'));
    assert.ok((page.skillTags || []).includes('Software QA') || page.requiredSkills.includes('Software QA'));
    assert.notEqual(page.employmentType || page.structuredJob.employmentType || '', 'Part-time');
    assert.match(page.workload || page.structuredJob.workload || '', /part-time|less than/i);
  });

  test('clicking later Upwork listings replaces the previous listing and can return to the first', async () => {
    await open('/tests/fixtures/extension/upwork-feed-switch.html');
    const first = await extract();
    assert.equal(first.jobTitle, 'Listing A Word Game Russian');
    assert.equal(first.selectedListing?.id, 'job-a');
    assert.equal(first.listingComplete, false);
    assert.doesNotMatch(first.jobDescription, /UGC creator|Shopify/);

    await evaluate(chrome.ws, `document.querySelector('[data-job-id="job-b"]').click()`);
    const second = await extract();
    assert.equal(second.jobTitle, 'Listing B UGC creator Turkish');
    assert.equal(second.selectedListing?.id, 'job-b');
    assert.match(second.jobDescription, /Turkish-speaking UGC creator/);
    assert.match(second.budget, /120/);
    assert.match(second.structuredJob.location, /Greece/);
    assert.doesNotMatch(second.jobDescription, /Word Game|Shopify|Russian-speaking/);
    assert.doesNotMatch(second.structuredJob.location || '', /Turkey|Canada/);
    assert.notEqual(second.hash, first.hash);

    await evaluate(chrome.ws, `window.selectListing('job-c', true)`);
    const third = await extract();
    assert.equal(third.jobTitle, 'Listing C Shopify theme fixes');
    assert.equal(third.selectedListing?.id, 'job-c');
    assert.match(third.jobDescription, /Shopify developer/);
    assert.match(third.budget, /25/);
    assert.match(third.structuredJob.location, /Canada/);
    assert.doesNotMatch(third.jobDescription, /UGC creator|Word Game|Greece|\$120/);
    assert.notEqual(third.hash, second.hash);

    await evaluate(chrome.ws, `window.selectListing('job-a', true)`);
    const restored = await extract();
    assert.equal(restored.jobTitle, 'Listing A Word Game Russian');
    assert.equal(restored.selectedListing?.id, 'job-a');
    assert.match(restored.jobDescription, /ideal candidate/);
    assert.match(restored.structuredJob.location, /Turkey/);
    assert.doesNotMatch(restored.jobDescription, /UGC creator|Shopify/);
    assert.equal(restored.listingComplete, true);
    assert.equal(restored.listingSource, 'detail');
  });

  test('rapid consecutive listing switches keep only the last selected listing', async () => {
    await open('/tests/fixtures/extension/upwork-feed-switch.html');
    await evaluate(chrome.ws, `window.selectListing('job-a', true)`);
    await evaluate(chrome.ws, `window.selectListing('job-b', true)`);
    await evaluate(chrome.ws, `window.selectListing('job-c', true)`);
    const page = await extract();
    assert.equal(page.jobTitle, 'Listing C Shopify theme fixes');
    assert.equal(page.selectedListing?.id, 'job-c');
    assert.match(page.jobDescription, /Shopify developer/);
    assert.doesNotMatch(page.jobDescription, /UGC creator|Word Game|Russian-speaking/);
    assert.equal(page.listingSource, 'detail');
  });

  test('an opened Upwork detail panel takes precedence over truncated feed previews', async () => {
    await open('/tests/fixtures/extension/upwork-feed-with-detail.html');
    const page = await extract();
    assert.equal(page.jobTitle, 'Word Game Play Testing in Russian');
    assert.equal(page.listingSource, 'detail');
    assert.match(page.jobDescription, /Software QA experience/);
    assert.doesNotMatch(page.jobDescription, /UGC creator/);
    assert.doesNotMatch(page.jobDescription, /Greece/);
    assert.equal(page.listingComplete, true);
  });

  test('a long job description keeps responsibilities beyond the first paragraph', async () => {
    await open('/tests/fixtures/extension/long-job.html');
    const page = await extract();
    assert.equal(page.pageType, 'job');
    assert.match(page.jobDescription, /reconciliation/);
    assert.match(page.structuredJob.responsibilities, /audit trail/);
  });

  test('a company page is classified as business and not as a job', async () => {
    await open('/tests/fixtures/extension/business-page.html');
    const page = await extract();
    assert.equal(page.pageType, 'business');
    assert.notEqual(page.contentType, 'JOB_POSTING');
  });

  test('a page with only navigation and advertisements is not treated as a job', async () => {
    await open('/tests/fixtures/extension/nav-ads.html');
    const page = await extract();
    assert.notEqual(page.pageType, 'job');
    assert.equal(page.discarded, true);
  });

  test('Upwork URLs are classified as Upwork projects', async () => {
    await open('/tests/fixtures/extension/freelance-page.html');
    const type = await evaluate(chrome.ws, `(async () => {
      const src = await (await fetch('/public/extension/extract.js')).text();
      (0, eval)(src);
      return SovereignExtract.classify('https://www.upwork.com/jobs/example', 'API project', 'Fixed-price freelance project. Responsibilities: connect the billing API. Requirements: Node.js.');
    })()`);
    assert.equal(type.pageType, 'upwork');
  });
});

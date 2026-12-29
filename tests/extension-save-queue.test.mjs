import { describe, test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.SUPABASE_URL = 'https://sandbox.supabase.test';
process.env.SUPABASE_ANON_KEY = 'anon-test';

const { POST, GET } = await import('../server/opportunities.ts');
const {
  normalizeOpportunityIdentityUrl,
  sanitizeOpportunityDescription,
} = await import('../server/_lib/opportunityIdentity.ts');
const websiteIdentity = await import('../src/lib/opportunities.ts');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const USER = '11111111-1111-4111-8111-111111111111';
const PAGE = {
  pageUrl: 'https://jobs.example.test/roles/backend',
  pageTitle: 'Backend Engineer',
  jobDescription: 'Company: Northwind Labs. Responsibilities: build APIs. Requirements: Node.js.',
  company: 'Northwind Labs',
  budget: '$120,000',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

function pageRows(rows, url) {
  const limit = Number(url.searchParams.get('limit') || rows.length || 0);
  const offset = Number(url.searchParams.get('offset') || 0);
  return rows.slice(offset, offset + (limit || rows.length));
}

describe('extension save and apply queue writes', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  function mockStore(state) {
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      const method = String(init.method || 'GET').toUpperCase();
      state.calls.push({ path: url.pathname, method, search: url.search, body: init.body ? JSON.parse(String(init.body)) : null });
      if (url.pathname === '/auth/v1/user') {
        return json({ id: USER, email_confirmed_at: '2026-01-01T00:00:00Z' });
      }
      if (url.pathname === '/rest/v1/applications' && method === 'GET') return json(pageRows(state.saved, url));
      if (url.pathname === '/rest/v1/apply_queue' && method === 'GET') return json(pageRows(state.queue, url));
      if (url.pathname === '/rest/v1/applications' && method === 'POST') {
        const payload = JSON.parse(String(init.body))[0];
        assert.equal(payload.status, 'saved');
        assert.notEqual(payload.status, 'applied');
        const row = {
          id: `saved-${state.saved.length + 1}`,
          created_at: new Date(Date.now() + state.saved.length).toISOString(),
          ...payload,
        };
        state.saved.push(row);
        return json([row], 201);
      }
      if (url.pathname === '/rest/v1/apply_queue' && method === 'POST') {
        const payload = JSON.parse(String(init.body))[0];
        assert.equal(payload.status, 'pending');
        const row = {
          id: `queue-${state.queue.length + 1}`,
          created_at: new Date(Date.now() + state.queue.length).toISOString(),
          ...payload,
        };
        state.queue.push(row);
        return json([row], 201);
      }
      if ((url.pathname === '/rest/v1/applications' || url.pathname === '/rest/v1/apply_queue') && method === 'DELETE') {
        const id = String(url.searchParams.get('id') || '').replace(/^eq\./, '');
        const bucket = url.pathname.endsWith('applications') ? state.saved : state.queue;
        const index = bucket.findIndex((row) => row.id === id);
        if (index >= 0) bucket.splice(index, 1);
        return json([]);
      }
      return json({ error: 'unexpected' }, 500);
    };
  }

  async function write(intent, body = PAGE) {
    return POST(new Request('https://sovereignapp.pro/api/opportunities', {
      method: 'POST',
      headers: { Authorization: 'Bearer user-token', 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, intent }),
    }));
  }

  test('saving an opportunity writes the website pipeline and does not create an Apply Queue entry', async () => {
    const state = { calls: [], saved: [], queue: [] };
    mockStore(state);
    const res = await write('save');
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.saved, true);
    assert.equal(body.queued, false);
    assert.equal(body.status, 'saved');
    assert.equal(body.reopenPath, '/pipeline');
    assert.match(body.message, /application pipeline/i);
    assert.match(body.message, /not added to the Apply Queue/i);
    assert.doesNotMatch(body.message, /saved opportunities\. This was not added/);
    assert.equal(state.saved.length, 1);
    assert.equal(state.saved[0].status, 'saved');
    assert.equal(state.queue.length, 0);
    assert.equal(state.calls.some((call) => call.path === '/rest/v1/apply_queue' && call.method === 'POST'), false);
  });

  test('adding to the Apply Queue writes apply_queue and does not create a pipeline save', async () => {
    const state = { calls: [], saved: [], queue: [] };
    mockStore(state);
    const res = await write('queue');
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.queued, true);
    assert.equal(body.saved, false);
    assert.equal(body.status, 'pending');
    assert.equal(body.reopenPath, '/apply-queue');
    assert.match(body.message, /Apply Queue/);
    assert.match(body.message, /does not submit|No application was submitted/i);
    assert.equal(state.queue.length, 1);
    assert.equal(state.queue[0].status, 'pending');
    assert.equal(state.saved.length, 0);
    assert.equal(state.calls.some((call) => call.path === '/rest/v1/applications' && call.method === 'POST'), false);
  });

  test('save does not claim the listing is absent from the Apply Queue when it is already there', async () => {
    const state = {
      calls: [],
      saved: [],
      queue: [{ id: 'queue-1', job_url: PAGE.pageUrl, status: 'pending', created_at: '2026-01-01T00:00:00Z' }],
    };
    mockStore(state);
    const body = await (await write('save')).json();
    assert.equal(body.saved, true);
    assert.equal(body.queued, true);
    assert.match(body.message, /already in your Apply Queue/i);
    assert.doesNotMatch(body.message, /not added to the Apply Queue/i);
    assert.equal(state.queue.length, 1);
  });

  test('a duplicate save returns the existing pipeline record', async () => {
    const state = {
      calls: [],
      saved: [{ id: 'saved-1', job_url: PAGE.pageUrl, status: 'saved', created_at: '2026-01-01T00:00:00Z' }],
      queue: [],
    };
    mockStore(state);
    const body = await (await write('save')).json();
    assert.equal(body.duplicate, true);
    assert.equal(body.saved, true);
    assert.equal(state.saved.length, 1);
    assert.equal(state.calls.some((call) => call.method === 'POST' && call.path.startsWith('/rest/v1/')), false);
  });

  test('saved opportunities can be listed for reopen on the pipeline', async () => {
    const state = {
      calls: [],
      saved: [{ id: 'saved-1', job_title: 'Backend Engineer', company: 'Northwind Labs', job_url: PAGE.pageUrl, status: 'saved' }],
      queue: [],
    };
    mockStore(state);
    const res = await GET(new Request('https://sovereignapp.pro/api/opportunities?intent=saved', {
      headers: { Authorization: 'Bearer user-token' },
    }));
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.items[0].url, PAGE.pageUrl);
    assert.equal(body.items[0].title, 'Backend Engineer');
    assert.equal(body.items[0].reopenPath, '/pipeline');
    assert.equal(body.page, '/pipeline');
  });

  test('save and queue reject a signed-out caller', async () => {
    const res = await POST(new Request('https://sovereignapp.pro/api/opportunities', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...PAGE, intent: 'save' }),
    }));
    assert.equal(res.status, 401);
  });

  test('duplicate lookup finds a saved row beyond the first 120 records', async () => {
    const saved = Array.from({ length: 130 }, (_, index) => ({
      id: `saved-${index}`,
      job_url: `https://jobs.example.test/roles/other-${index}`,
      status: 'saved',
      created_at: `2026-01-01T00:00:${String(index % 60).padStart(2, '0')}Z`,
    }));
    saved[125] = { id: 'saved-target', job_url: PAGE.pageUrl, status: 'saved', created_at: '2026-01-02T00:00:00Z' };
    const state = { calls: [], saved, queue: [] };
    mockStore(state);
    const body = await (await write('save')).json();
    assert.equal(body.duplicate, true);
    assert.equal(state.saved.length, 130);
    assert.equal(state.calls.some((call) => call.method === 'POST' && call.path === '/rest/v1/applications'), false);
  });

  test('tracking parameters do not create a second saved row, and distinct query ids stay separate', async () => {
    assert.equal(
      normalizeOpportunityIdentityUrl('https://Jobs.Example.test/roles/backend/?utm_source=mail'),
      normalizeOpportunityIdentityUrl('https://jobs.example.test/roles/backend'),
    );
    assert.notEqual(
      normalizeOpportunityIdentityUrl('https://www.indeed.com/viewjob?jk=aaa'),
      normalizeOpportunityIdentityUrl('https://www.indeed.com/viewjob?jk=bbb'),
    );
    assert.equal(
      websiteIdentity.normalizeOpportunityUrl('https://www.indeed.com/viewjob?jk=aaa'),
      normalizeOpportunityIdentityUrl('https://www.indeed.com/viewjob?jk=aaa'),
    );
    const state = { calls: [], saved: [], queue: [] };
    mockStore(state);
    await write('save', { ...PAGE, pageUrl: 'https://jobs.example.test/roles/backend?utm_campaign=spring' });
    const second = await (await write('save')).json();
    assert.equal(second.duplicate, true);
    assert.equal(state.saved.length, 1);
    await write('queue', { ...PAGE, pageUrl: 'https://www.indeed.com/viewjob?jk=aaa', pageTitle: 'Indeed A' });
    await write('queue', { ...PAGE, pageUrl: 'https://www.indeed.com/viewjob?jk=bbb', pageTitle: 'Indeed B' });
    assert.equal(state.queue.length, 2);
  });

  test('rows with missing or malformed URLs do not block a valid save or match each other', async () => {
    const state = {
      calls: [],
      saved: [
        { id: 'bad-1', job_url: '', status: 'saved' },
        { id: 'bad-2', job_url: 'not-a-url', status: 'saved' },
        { id: 'bad-3', job_url: null, status: 'saved' },
      ],
      queue: [],
    };
    mockStore(state);
    const body = await (await write('save')).json();
    assert.equal(body.duplicate, false);
    assert.equal(state.saved.length, 4);
    const rejected = await write('save', { ...PAGE, pageUrl: 'notaurl' });
    assert.equal(rejected.status, 400);
  });

  test('concurrent duplicate saves keep a single pipeline row', async () => {
    const state = { calls: [], saved: [], queue: [] };
    mockStore(state);
    const [first, second] = await Promise.all([write('save'), write('save')]);
    const bodies = await Promise.all([first.json(), second.json()]);
    assert.equal(state.saved.length, 1);
    assert.equal(bodies.filter((body) => body.saved).length, 2);
    assert.equal(bodies.some((body) => body.duplicate), true);
  });

  test('save and queue store the opportunity description without unrelated page text', async () => {
    const noisy = [
      'Sign in',
      'Advertisement: Buy a unrelated course today.',
      'Backend Engineer',
      'Company: Northwind Labs',
      'Job description',
      'Build APIs and keep the billing service reliable.',
      'Responsibilities',
      'Maintain the payment API.',
      'Requirements',
      'Node.js and PostgreSQL are required for this role.',
      'People also viewed',
      'Graphic Designer role that must not be stored with this posting.',
      'Curriculum vitae',
      'jane.doe@example.com',
      'Phone: +1 555 0100',
    ].join('\n');
    const cleaned = sanitizeOpportunityDescription(noisy);
    assert.match(cleaned, /Build APIs/);
    assert.match(cleaned, /Node\.js and PostgreSQL/);
    assert.doesNotMatch(cleaned, /Advertisement/);
    assert.doesNotMatch(cleaned, /Graphic Designer/);
    assert.doesNotMatch(cleaned, /jane\.doe@example\.com/);
    assert.doesNotMatch(cleaned, /555 0100/);
    assert.doesNotMatch(cleaned, /^Sign in$/m);

    const state = { calls: [], saved: [], queue: [] };
    mockStore(state);
    await write('save', { ...PAGE, jobDescription: noisy, pageText: `${noisy}\nFULL PAGE TEXT SHOULD NOT BE REQUIRED` });
    await write('queue', { ...PAGE, pageUrl: 'https://jobs.example.test/roles/queue-noise', jobDescription: noisy });
    const savedInsert = state.calls.find((call) => call.path === '/rest/v1/applications' && call.method === 'POST');
    const queueInsert = state.calls.find((call) => call.path === '/rest/v1/apply_queue' && call.method === 'POST');
    for (const stored of [savedInsert.body[0].job_description, queueInsert.body[0].job_description]) {
      assert.match(stored, /Build APIs/);
      assert.doesNotMatch(stored, /Advertisement/);
      assert.doesNotMatch(stored, /Graphic Designer/);
      assert.doesNotMatch(stored, /jane\.doe@example\.com/);
      assert.doesNotMatch(stored, /FULL PAGE TEXT SHOULD NOT BE REQUIRED/);
    }
  });

  test('the extension sends job description metadata and points reopen actions at the website pages', () => {
    const sidepanel = readFileSync(join(root, 'public/extension/sidepanel.js'), 'utf8');
    const html = readFileSync(join(root, 'public/extension/sidepanel.html'), 'utf8');
    assert.match(sidepanel, /jobDescription: description/);
    assert.doesNotMatch(sidepanel, /pageText: state\.scan\.description/);
    assert.match(html, /https:\/\/sovereignapp\.pro\/pipeline/);
    assert.match(html, /https:\/\/sovereignapp\.pro\/apply-queue/);
    assert.match(html, /application pipeline with status saved/);
    assert.match(html, /Apply Queue with status pending/);
  });
});

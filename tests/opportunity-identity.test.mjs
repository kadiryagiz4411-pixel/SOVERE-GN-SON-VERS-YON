import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shared = await import('../src/lib/opportunityIdentity.ts');
const website = await import('../src/lib/opportunities.ts');
const pipeline = await import('../src/lib/applicationIdentity.ts');
const server = await import('../server/_lib/opportunityIdentity.ts');

const vectors = JSON.parse(readFileSync(join(root, 'tests/fixtures/opportunity-identity-vectors.json'), 'utf8'));
const fixtures = vectors.pairs;

describe('website and extension opportunity identity', () => {
  for (const fixture of fixtures) {
    test(`website and extension agree on ${fixture.name}`, () => {
      const values = [
        shared.normalizeOpportunityIdentityUrl(fixture.left),
        website.normalizeOpportunityUrl(fixture.left),
        pipeline.canonicalApplicationUrl(fixture.left),
        server.normalizeOpportunityIdentityUrl(fixture.left),
      ];
      const rights = [
        shared.normalizeOpportunityIdentityUrl(fixture.right),
        website.normalizeOpportunityUrl(fixture.right),
        pipeline.canonicalApplicationUrl(fixture.right),
        server.normalizeOpportunityIdentityUrl(fixture.right),
      ];
      assert.equal(new Set(values).size, 1);
      assert.equal(new Set(rights).size, 1);
      assert.equal(values[0] === rights[0], fixture.same);
      assert.notEqual(values[0], '');
    });
  }

  test('website scan persistence finds an existing queue URL beyond the first 120 rows', async () => {
    process.env.SUPABASE_URL = 'https://sandbox.supabase.test';
    process.env.SUPABASE_ANON_KEY = 'anon-test';
    const { POST } = await import('../server/opportunities.ts');
    const userId = '22222222-2222-4222-8222-222222222222';
    const target = 'https://jobs.example.test/roles/backend?utm_source=scan';
    const existing = Array.from({ length: 130 }, (_, index) => ({
      job_url: `https://jobs.example.test/roles/other-${index}`,
    }));
    existing[125] = { job_url: 'https://jobs.example.test/roles/backend' };
    const posts = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      const method = String(init.method || 'GET').toUpperCase();
      if (url.pathname === '/auth/v1/user') {
        return new Response(JSON.stringify({ id: userId, email_confirmed_at: '2026-01-01T00:00:00Z' }), { status: 200 });
      }
      if (url.pathname === '/rest/v1/profiles') {
        return new Response(JSON.stringify([{ plan_type: 'pro', apply_queue_access: true }]), { status: 200 });
      }
      if (url.pathname === '/rest/v1/apply_queue' && method === 'GET') {
        const limit = Number(url.searchParams.get('limit') || existing.length);
        const offset = Number(url.searchParams.get('offset') || 0);
        return new Response(JSON.stringify(existing.slice(offset, offset + limit)), { status: 200 });
      }
      if (url.pathname === '/rest/v1/apply_queue' && method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return new Response('[]', { status: 201 });
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 });
    };
    try {
      const res = await POST(new Request('https://sovereignapp.pro/api/opportunities', {
        method: 'POST',
        headers: { Authorization: 'Bearer user-token', 'content-type': 'application/json' },
        body: JSON.stringify({
          refill: false,
          skills: ['node.js', 'postgresql'],
          profile: { skills: ['node.js', 'postgresql'], profession: 'backend engineer' },
          items: [{
            title: 'Backend Engineer',
            url: target,
            description: 'Responsibilities: build APIs. Requirements: Node.js and PostgreSQL. Full-time role.',
            skills: ['Node.js', 'PostgreSQL'],
            platform: 'LinkedIn',
          }],
        }),
      }));
      assert.equal(res.status, 200);
      assert.equal(posts.length, 0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('JavaScript identity matches the shared canonical vectors', () => {
    for (const vector of vectors.vectors) {
      const values = [
        shared.normalizeOpportunityIdentityUrl(vector.url),
        website.normalizeOpportunityUrl(vector.url),
        pipeline.canonicalApplicationUrl(vector.url),
        server.normalizeOpportunityIdentityUrl(vector.url),
      ];
      assert.equal(new Set(values).size, 1, vector.name);
      assert.equal(values[0], vector.canonical, vector.name);
    }
  });

  test('the pending unique index keeps listing identifiers and fails closed on duplicates', () => {
    const draft = readFileSync(join(root, 'supabase/migration-drafts/pending/20261229054000_apply_queue_canonical_url_unique.sql'), 'utf8');
    assert.match(draft, /canonical_opportunity_url/);
    assert.match(draft, /jk=aaa|listing identifiers/);
    assert.doesNotMatch(draft, /regexp_replace\(regexp_replace\(btrim\(job_url\), '\[\?#\]\.\*\$'/);
    assert.match(draft, /No rows were deleted and no unique index was created/);
    assert.match(draft, /RAISE EXCEPTION/);
    assert.doesNotMatch(draft, /DELETE FROM/i);
    assert.match(draft, /user_id/);
    assert.match(draft, /^BEGIN;/m);
    assert.match(draft, /^COMMIT;/m);
    assert.match(draft, /COLLATE "C"/);
    assert.match(draft, /canonical_opportunity_form_decode/);
    assert.match(draft, /canonical_opportunity_percent_encode/);
  });
});

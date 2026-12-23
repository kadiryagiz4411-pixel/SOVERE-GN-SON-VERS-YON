/**
 * Growth store boundaries: Preview/Production must not fall back to memory,
 * and Supabase event counting must page in a stable order with a hard cap.
 * These checks use isolated mocks. They are not live Preview or Production tests.
 */
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

const ORIGINAL_ENV = { ...process.env };

function restoreEnv() {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) delete process.env[key];
  }
  Object.assign(process.env, ORIGINAL_ENV);
}

afterEach(() => {
  restoreEnv();
});

describe('growth store fail-closed boundaries', () => {
  test('Preview refuses the memory store even when GROWTH_STORE=memory', async () => {
    process.env.GROWTH_STORE = 'memory';
    process.env.VERCEL_ENV = 'preview';
    process.env.NODE_ENV = 'production';
    process.env.GROWTH_SUPABASE_STORE = '0';
    const { memoryStoreAllowed } = await import('../server/growth/_lib/flags.ts');
    const { growthStoreKind } = await import('../server/growth/_lib/store.ts');
    assert.equal(memoryStoreAllowed(), false);
    assert.equal(growthStoreKind(), 'unconfigured');
  });

  test('unavailable durable storage stays unconfigured and does not invent a memory store', async () => {
    process.env.GROWTH_STORE = 'memory';
    process.env.VERCEL_ENV = 'preview';
    process.env.NODE_ENV = 'production';
    process.env.GROWTH_SUPABASE_STORE = '1';
    process.env.GROWTH_ANALYTICS = 'true';
    process.env.SUPABASE_URL = 'https://wnhbcljjbsmdjyyrhljd.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response('missing', { status: 404 });
    try {
      const { growthStoreKind, probeSupabaseGrowthSchema } = await import('../server/growth/_lib/store.ts');
      const { default: growthApi } = await import('../server/growth/router.ts');
      assert.equal(growthStoreKind(), 'supabase');
      assert.equal(await probeSupabaseGrowthSchema(), false);
      const status = await growthApi.fetch(new Request('https://sovereignapp.pro/api/growth/status'));
      const body = await status.json();
      assert.equal(body.store, 'unconfigured');
      assert.equal(body.ok, false);
      const events = await growthApi.fetch(new Request('https://sovereignapp.pro/api/growth/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          schemaVersion: 1,
          eventId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          name: 'landing_viewed',
          occurredAt: new Date().toISOString(),
          consent: 'granted',
        }),
      }));
      assert.equal(events.status, 503);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('event counts page in stable order and stop at the 50,000-row boundary', async () => {
    process.env.GROWTH_STORE = '';
    process.env.VERCEL_ENV = 'preview';
    process.env.NODE_ENV = 'production';
    process.env.GROWTH_SUPABASE_STORE = '1';
    process.env.SUPABASE_URL = 'https://wnhbcljjbsmdjyyrhljd.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
    const seen = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const url = String(input);
      seen.push(url);
      const offset = Number(new URL(url).searchParams.get('offset') || '0');
      const rows = Array.from({ length: 1000 }, (_, index) => ({
        name: offset + index < 25_000 ? 'landing_viewed' : 'pricing_viewed',
      }));
      return Response.json(rows);
    };
    try {
      const { countEvents } = await import('../server/growth/_lib/store.ts');
      const counted = await countEvents();
      assert.equal(counted?.truncated, true);
      assert.equal(counted?.counts.landing_viewed, 25_000);
      assert.equal(counted?.counts.pricing_viewed, 25_000);
      assert.equal(seen.length, 50);
      assert.match(seen[0], /order=occurred_at\.asc,event_id\.asc/);
      assert.match(seen[0], /limit=1000/);
      assert.match(seen[0], /offset=0/);
      assert.match(seen[1], /offset=1000/);
      assert.match(seen[49], /offset=49000/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

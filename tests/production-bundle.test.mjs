/**
 * The Production migration bundle is generated from a manifest. These tests keep the committed bundle in sync with
 * the source migrations and make sure nothing destructive or Sandbox-targeted is smuggled into it.
 * No database is contacted.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildBundles } from '../scripts/buildProductionMigrationBundle.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REL = join(ROOT, 'supabase', 'production-release');
const norm = (t) => t.replace(/\r\n/g, '\n');
const out = buildBundles();
const { manifest } = out;

describe('production migration bundle', () => {
  test('every manifest file exists and steps are in timestamp order', () => {
    const files = manifest.steps.map((s) => s.file);
    for (const f of [...files, ...manifest.held.map((h) => h.file)]) assert.ok(existsSync(join(ROOT, f)), `${f} missing`);
    const stamp = (f) => /(\d{8,14})_/.exec(f.split('/').pop())[1].padEnd(14, '0');
    const stamps = files.map(stamp);
    assert.deepEqual([...stamps].sort(), stamps, 'steps must be applied in timestamp order');
  });

  test('every unapplied draft is either in the bundle or explicitly held, never silently skipped', () => {
    const drafts = readdirSync(join(ROOT, 'supabase', 'migration-drafts')).filter((f) => f.endsWith('.sql'));
    const covered = new Set([...manifest.steps, ...manifest.held].map((s) => s.file.split('/').pop()));
    for (const d of drafts) assert.ok(covered.has(d), `${d} is neither bundled nor held`);
  });

  test('the committed bundles are up to date with their sources', () => {
    for (const name of [manifest.bundle, manifest.heldBundle]) {
      const current = norm(readFileSync(join(REL, name), 'utf8'));
      assert.equal(current, out[name], `${name} is stale: run node scripts/buildProductionMigrationBundle.mjs`);
    }
  });

  test('the bundle carries the AppSumo decision: close redemption, preserve legitimate holders, revoke nobody', () => {
    const main = norm(readFileSync(join(REL, manifest.bundle), 'utf8'));
    // The revoke-everyone draft (H1) is superseded and is in no bundle.
    assert.doesNotMatch(main, /is_appsumo_lifetime_profile\(p_row public\.profiles\)\s+RETURNS boolean\s+LANGUAGE sql\s+IMMUTABLE\s+AS \$\$\s+SELECT false/);
    // H2 (organization self-service) is held on purpose: it was never replayed on a clone, so it is not in the main bundle.
    assert.deepEqual(manifest.held.map((h) => h.id), ['H2']);
    assert.doesNotMatch(main, /20261221030000_organization_self_service/);
    assert.deepEqual(manifest.superseded.map((s) => s.id), ['H1']);
    assert.ok(existsSync(join(ROOT, manifest.superseded[0].file)), 'the superseded draft is kept, not deleted');
    assert.match(main, /20261221010000_appsumo_close_redemption_preserve_holders/);
    assert.match(main, /APPSUMO_REDEMPTION_CLOSED/);
    assert.match(main, /appsumo_legacy_holders/);
  });

  test('S13 (Paddle subscription details) is bundled once, additive, and S1-S12 are unchanged by it (S0 baseline catch-up runs first, S14 follows)', () => {
    const ids = manifest.steps.map((s) => s.id);
    assert.equal(ids.length, 15);
    assert.equal(ids[0], 'S0');
    assert.deepEqual(ids.slice(1, 13), Array.from({ length: 12 }, (_, i) => `S${i + 1}`));
    assert.equal(ids[13], 'S13');
    assert.equal(ids[14], 'S14');
    const s13 = manifest.steps[13];
    assert.equal(s13.file, 'supabase/migration-drafts/20261221020000_paddle_subscription_details.sql');
    const main = norm(readFileSync(join(REL, manifest.bundle), 'utf8'));
    assert.equal(main.split(/^-- ===== S13: /m).length - 1, 1, 'S13 appears exactly once');
    assert.ok(main.indexOf('-- ===== S13: ') > main.indexOf('-- ===== S12: '), 'S13 comes after S12');
    // The S13 source adds columns and one writer; it never touches existing data or earlier functions.
    const sql = readFileSync(join(ROOT, s13.file), 'utf8');
    const code = sql.split(/\r?\n/).filter((l) => !l.trim().startsWith('--')).join('\n');
    assert.match(code, /ADD COLUMN IF NOT EXISTS paddle_price_id\s+text/);
    assert.match(code, /ADD COLUMN IF NOT EXISTS paddle_product_id\s+text/);
    assert.match(code, /ADD COLUMN IF NOT EXISTS paddle_scheduled_change_action\s+text/);
    assert.match(code, /ADD COLUMN IF NOT EXISTS paddle_scheduled_change_at\s+timestamptz/);
    assert.doesNotMatch(code, /\bDROP\s+(TABLE|COLUMN)\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
    assert.doesNotMatch(code, /UPDATE\s+public\.profiles\s+SET[\s\S]*?WHERE\s+true/i, 'no backfill of existing rows');
    assert.match(code, /GRANT EXECUTE ON FUNCTION public\.record_paddle_subscription_details\([^)]*\) TO service_role/);
    assert.match(code, /REVOKE ALL ON FUNCTION public\.record_paddle_subscription_details\([^)]*\) FROM PUBLIC, anon, authenticated/);
    assert.doesNotMatch(code, /TO (anon|authenticated|PUBLIC)\b/i);
    assert.match(code, /billing_request_is_end_user\(\)/);
    assert.match(code, /billing_lock_profile\(/);
    assert.match(code, /not_current_subscription/);
    assert.match(code, /'stale'/);
    // It does not redefine any S1-S12 object.
    assert.doesNotMatch(code, /CREATE OR REPLACE FUNCTION public\.(guard_profile_entitlements|set_subscription_state|apply_subscription_entitlements|is_appsumo_lifetime_profile)\b/);
  });

  test('the S1-S12 sources are byte-for-byte what they were before S13 (their sha256 in the bundle header)', () => {
    const main = norm(readFileSync(join(REL, manifest.bundle), 'utf8'));
    // Frozen when S13 was added (these are the hashes of the bundle that passed the PostgreSQL 17 rehearsal).
    const frozen = {
      S1: '42ec7bb3f62710a4', S2: '5effafeefebb020f', S3: '72ae8a609966ace7', S4: 'a76af28dc36e9a1c', S5: 'fc78503b120e2dc8', S6: '6589c8586abaad61',
      // S9 changed once after the freeze (2026-12-21, Production-replica rehearsal): the legacy redeem_appsumo_code(text, uuid)
      // REVOKE/GRANT now runs only where that overload exists (Production never had it). Previous hash c9c2cb5f00979c79.
      S7: '8e02442c27b143e7', S8: '1991d8dc79da720c', S9: '7dccbe9e65576468', S10: '6d684773e54cb81f', S11: '1bf66840b4a9cdf9', S12: '5cf363d024ac7479',
    };
    for (const [id, hash] of Object.entries(frozen)) {
      assert.match(main, new RegExp(`^--   ${id}  \\S+  sha256:${hash}$`, 'm'), `${id} must keep sha256 ${hash}`);
    }
  });

  test('postcheck.sql verifies S13 and its share-link check is no longer swallowed by a comment', () => {
    const post = readFileSync(join(REL, 'postcheck.sql'), 'utf8');
    assert.match(post, /yz_guard_paddle_subscription_details/);
    assert.match(post, /record_paddle_subscription_details: service_role only/);
    assert.doesNotMatch(post, /^\s*--.*\('anon can run get_share_portal'/m);
  });

  test('the bundle contains no destructive statement', () => {
    const main = norm(readFileSync(join(REL, manifest.bundle), 'utf8'))
      .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    assert.doesNotMatch(main, /\bDROP\s+(TABLE|COLUMN|SCHEMA|DATABASE)\b/i);
    assert.doesNotMatch(main, /\bTRUNCATE\b/i);
    assert.doesNotMatch(main, /^\s*DELETE\s+FROM\s+public\.(profiles|billing_events|ai_action_ledger)\b/im);
  });

  test('the bundle never embeds a Paddle or Supabase credential', () => {
    const all = norm(readFileSync(join(REL, manifest.bundle), 'utf8'));
    assert.doesNotMatch(all, /pdl_(live|sdbx)_|pdl_ntfset_|live_[A-Za-z0-9]{20,}|test_[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{20,}\./);
  });

  test('the runbook documents rehearsal, rollback and the (now empty) owner-decision bundle', () => {
    const readme = norm(readFileSync(join(REL, 'README.md'), 'utf8'));
    for (const needle of ['preflight.sql', 'postcheck.sql', 'rehears', 'single-transaction', 'Rollback', 'production-bundle-held-for-owner.sql']) {
      assert.ok(readme.includes(needle), `README.md must mention ${needle}`);
    }
  });
});

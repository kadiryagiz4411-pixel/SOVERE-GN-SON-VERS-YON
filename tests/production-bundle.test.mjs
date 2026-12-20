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
    assert.deepEqual(manifest.held, []);
    assert.deepEqual(manifest.superseded.map((s) => s.id), ['H1']);
    assert.ok(existsSync(join(ROOT, manifest.superseded[0].file)), 'the superseded draft is kept, not deleted');
    assert.match(main, /20261221010000_appsumo_close_redemption_preserve_holders/);
    assert.match(main, /APPSUMO_REDEMPTION_CLOSED/);
    assert.match(main, /appsumo_legacy_holders/);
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

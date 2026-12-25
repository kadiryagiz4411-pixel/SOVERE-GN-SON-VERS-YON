import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('production security contract', () => {
  test('browser profile reads stay on non-key columns and the safe view', () => {
    const profileQuery = read('src/lib/profileQuery.ts');
    assert.match(profileQuery, /profiles_safe/);
    assert.match(profileQuery, /encrypted_openai_key/);
    assert.doesNotMatch(read('src/pages/Admin.tsx'), /from\('profiles'\)[\s\S]{0,80}select\('\*'\)/);
    assert.match(read('src/services/creditService.ts'), /has_byok_key/);
    assert.doesNotMatch(read('src/lib/ai-engine.ts'), /select\([^)]*encrypted_openai_key/);
  });

  test('download consumption stays on the service-only database function', () => {
    const quota = read('server/_lib/downloadQuota.ts');
    assert.match(quota, /consume_free_premium_download/);
    assert.match(quota, /SUPABASE_SERVICE_ROLE_KEY/);
    const migration = read('supabase/proposals/20261225010000_byok_and_download_limits.sql');
    assert.match(migration, /REVOKE ALL ON FUNCTION public\.consume_free_premium_download/);
    assert.match(migration, /profiles_safe/);
  });

  test('share throttle uses the platform client identity and failed unlocks stay generic', () => {
    const hardening = read('supabase/proposals/20261225020000_share_throttle_trusted_client.sql');
    assert.match(hardening, /cf-connecting-ip/);
    assert.match(hardening, /sb-forwarded-for/);
    assert.doesNotMatch(hardening.slice(hardening.indexOf('BEGIN')), /x-forwarded-for/);
    const portal = read('src/pages/SharePortal.tsx');
    assert.match(portal, /Protected reports/);
    const lockedStart = portal.indexOf('if (locked)');
    const lockedView = portal.slice(lockedStart, portal.indexOf('Protected reports') + 400);
    assert.match(lockedView, /Protected reports/);
    assert.doesNotMatch(lockedView, /\{title\}/);
  });

  test('CV deletion policy is limited to owners and HR managers', () => {
    const sql = read('supabase/proposals/20261222020000_document_deletion_authorization.sql');
    assert.match(sql, /Org owners and HR managers can delete CVs/);
    assert.match(sql, /hr_manager/);
    assert.doesNotMatch(sql, /CREATE POLICY "Org members can delete CVs"/);
  });

  test('browser roles cannot update the download counter', () => {
    const sql = read('supabase/proposals/20261225030000_profile_download_counter_grants.sql');
    assert.match(sql, /REVOKE UPDATE ON public\.profiles FROM PUBLIC, anon, authenticated/);
    assert.match(sql, /free_premium_downloads_used/);
    assert.match(sql, /GRANT UPDATE/);
  });

  test('legacy ranking and anonymous decisions stay revoked in the retirement proposal', () => {
    const sql = read('supabase/proposals/20261222000000_retire_legacy_candidate_decision_surface.sql');
    assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.get_candidates_ranked/);
    assert.match(sql, /submit_client_decision/);
    assert.match(sql, /DECISIONS_RETIRED/);
  });
});

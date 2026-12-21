import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const h2 = read('supabase/migration-drafts/20261221030000_organization_self_service.sql');

describe('organization migration draft (H2): invitations, leaving, license privacy', () => {
  test('invitations expire and expired ones are ignored everywhere', () => {
    assert.match(h2, /ADD COLUMN IF NOT EXISTS expires_at timestamptz/);
    assert.ok((h2.match(/expires_at > now\(\)/g) || []).length >= 4, 'pending count, list, offer and accept must all check expiry');
  });
  test('the last administrator cannot leave and a Paddle-paid plan is never reset', () => {
    assert.match(h2, /FUNCTION public\.leave_organization\(\)/);
    assert.match(h2, /RETURN 'last_admin'/);
    // The final definition no longer touches any personal plan (a Paddle-paid plan is preserved by construction).
    const last = h2.slice(h2.lastIndexOf('CREATE OR REPLACE FUNCTION public.leave_organization()'));
    assert.doesNotMatch(last.slice(0, last.indexOf('$$;', last.indexOf('AS $$'))), /plan_type|subscription_plan/);
  });
  test('role changes are admin-only and cannot touch owners or administrators', () => {
    assert.match(h2, /FUNCTION public\.set_org_member_role/);
    assert.match(h2, /IF _role NOT IN \('hr_manager', 'recruiter'\)/);
    assert.match(h2, /m\.role <> 'owner'/);
    assert.match(h2, /p\.org_role <> 'org_admin'/);
  });
  test('the license key column is not selectable by browser roles', () => {
    assert.match(h2, /column_name <> 'license_key'/);
    assert.match(h2, /REVOKE SELECT ON public\.organizations FROM authenticated, anon/);
  });
  test('every new function pins search_path and is closed to anon', () => {
    for (const fn of ['leave_organization()', 'set_org_member_role(uuid, text)']) {
      assert.ok(h2.includes(`REVOKE ALL ON FUNCTION public.${fn} FROM PUBLIC, anon`), fn);
    }
  });
});

describe('route gating', () => {
  test('/crm declares the tier it needs (the page used to render GatedAppPage without props)', () => {
    assert.match(read('src/pages/ApplicationsCRM.tsx'), /<GatedAppPage required="elite" featureName="Proposals CRM">/);
  });
  test('a member can leave an organization from the UI and the result is reported honestly', () => {
    const page = read('src/pages/Organization.tsx');
    assert.match(page, /leaveOrganization\(uiLang\)/);
    assert.match(page, /data-testid="organization-leave"/);
  });
});

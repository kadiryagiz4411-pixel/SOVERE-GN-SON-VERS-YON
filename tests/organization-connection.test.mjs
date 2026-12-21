import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyOrgError, orgMessage } from '../src/lib/organizationMessages.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const sql = read('supabase/migration-drafts/20261221030000_organization_self_service.sql');

describe('organization connection: user-facing messages', () => {
  test('every database result code has a Turkish and an English message', () => {
    const codes = ['backend_missing', 'unauthenticated', 'forbidden', 'invalid_name', 'no_profile', 'already_member', 'not_entitled',
      'invalid_key', 'invalid_invite', 'invalid_email', 'invalid_role', 'expired', 'no_seats', 'network', 'unknown'];
    for (const code of codes) {
      for (const lang of ['tr', 'en']) {
        const msg = orgMessage(code, lang);
        assert.ok(msg.length > 10, `${lang}/${code}`);
        assert.notEqual(msg, orgMessage('unknown', lang) && code !== 'unknown' ? orgMessage('unknown', lang) : '', `${lang}/${code} must not fall back to the generic message`);
      }
    }
  });

  test('an unknown code falls back to the generic message, never to raw text', () => {
    assert.equal(orgMessage('totally_new_code', 'en'), orgMessage('unknown', 'en'));
  });

  test('the invitation message does not claim an e-mail was sent', () => {
    assert.doesNotMatch(orgMessage('invited', 'en'), /\bwas sent\b|\bhas been sent\b|\bsent to\b/i);
    assert.match(orgMessage('invited', 'en'), /not connected/i);
    assert.match(orgMessage('invited', 'tr'), /bağlı değil/);
  });

  test('missing database functions are reported as "not enabled here", not as a vague failure', () => {
    assert.equal(classifyOrgError({ code: '42883', message: 'function public.create_organization(text) does not exist' }), 'backend_missing');
    assert.equal(classifyOrgError({ code: 'PGRST202', message: 'Could not find the function public.get_my_organization' }), 'backend_missing');
    assert.equal(classifyOrgError({ code: '42501', message: 'FORBIDDEN' }), 'forbidden');
    assert.equal(classifyOrgError({ message: 'Failed to fetch' }), 'network');
    assert.equal(classifyOrgError(null), 'unknown');
  });

  test('raw SQL text never reaches the user', () => {
    const msg = orgMessage(classifyOrgError({ code: 'XX000', message: 'duplicate key value violates unique constraint "organizations_license_key_key"' }), 'en');
    assert.doesNotMatch(msg, /duplicate key|constraint|organizations_/);
  });
});

describe('organization connection: the migration draft', () => {
  const fn = (name) => {
    const i = sql.indexOf(`FUNCTION public.${name}(`);
    assert.ok(i > -1, `${name} defined`);
    return sql.slice(i, sql.indexOf('$$;', sql.indexOf('AS $$', i)) + 3);
  };

  test('every new function trusts auth.uid(), never a client supplied user id', () => {
    for (const name of ['create_organization', 'get_my_organization', 'invite_org_member', 'list_org_invites', 'revoke_org_invite', 'get_my_org_invites', 'accept_org_invite', 'b2b_caller_entitled']) {
      const body = fn(name);
      assert.match(body, /auth\.uid\(\)/, `${name} uses auth.uid()`);
      assert.doesNotMatch(body, /_user_id|_admin_user_id|_caller_user_id/, `${name} takes no user id from the client`);
    }
  });

  test('every new function is SECURITY DEFINER with a pinned search_path and is closed to anon', () => {
    for (const name of ['create_organization', 'get_my_organization', 'invite_org_member', 'list_org_invites', 'revoke_org_invite', 'get_my_org_invites', 'accept_org_invite', 'b2b_caller_entitled']) {
      const body = fn(name);
      assert.match(body, /SECURITY DEFINER/);
      assert.match(body, /SET search_path = public/);
      assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon`), `${name} revoked from anon`);
    }
  });

  test('creating an organization needs a B2B entitlement and only one organization per user', () => {
    const body = fn('create_organization');
    assert.match(body, /b2b_caller_entitled\(\)/);
    assert.match(body, /already_member/);
    assert.match(body, /not_entitled/);
    assert.match(body, /org_role = 'org_admin'/);
  });

  test('a lapsed or paused account can never create an organization', () => {
    const body = fn('b2b_caller_entitled');
    assert.match(body, /is_account_paused/);
    assert.match(body, /'past_due'/);
    assert.match(body, /'canceled'/);
  });

  test('invitations only match a VERIFIED e-mail and never raise the invitee above the invited role', () => {
    assert.match(fn('get_my_org_invites'), /email_confirmed_at IS NOT NULL/);
    const accept = fn('accept_org_invite');
    assert.match(accept, /v_verified IS NULL/);
    assert.match(accept, /lower\(email\) = v_email/);
    assert.match(accept, /role <> 'owner'/);
    assert.doesNotMatch(accept, /org_role = 'org_admin'/, 'accepting an invite never grants admin');
  });

  test('seat limits are enforced for invitations and acceptance', () => {
    assert.match(fn('invite_org_member'), /used_seats \+ v_pending >= v_org\.max_seats/);
    assert.match(fn('accept_org_invite'), /used_seats >= v_org\.max_seats/);
  });

  test('the license key is only returned to an admin', () => {
    assert.match(fn('get_my_organization'), /CASE WHEN v_is_admin THEN v_org\.license_key ELSE NULL END/);
  });

  test('organization_members is kept in step with profiles, so job posting policies can work', () => {
    assert.match(sql, /AFTER INSERT OR UPDATE OF org_id, org_role ON public\.profiles/);
    assert.match(sql, /INSERT INTO public\.organization_members \(organization_id, user_id, role, joined_at\)\s+SELECT p\.org_id/);
    assert.doesNotMatch(sql, /'hr_seat'/, 'no value outside the role CHECK constraint');
  });

  test('the draft is additive: no DROP TABLE, TRUNCATE, DELETE of rows, or plan / price changes', () => {
    const live = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    assert.doesNotMatch(live, /DROP TABLE|TRUNCATE|DELETE FROM public\.(profiles|organizations|organization_invites)/);
    assert.doesNotMatch(live, /credits_balance|monthly_credit_limit|price/i);
  });
});

describe('organization connection: the screens', () => {
  const page = read('src/pages/Organization.tsx');
  const team = read('src/components/b2b/TeamManager.tsx');
  const connect = read('src/components/b2b/OrganizationConnect.tsx');

  test('the Organization page no longer redirects non-admins away or invents a plan', () => {
    assert.doesNotMatch(page, /Access denied: Organization admin role required/);
    assert.doesNotMatch(page, /isByokUnlimited/, 'owning an own API key is not an organization');
    assert.doesNotMatch(page, /usually resolved within a few minutes/);
  });

  test('the page does not tell the shell the user is on the Elite plan', () => {
    assert.doesNotMatch(page, /plan=\{user \? 'elite'/);
  });

  test('a user without an organization can create one, join with a key, or accept an invitation', () => {
    assert.match(page, /<OrganizationConnect/);
    assert.match(connect, /createOrganization\(/);
    assert.match(connect, /redeemLicense\(/);
    assert.match(connect, /acceptInvite\(/);
    assert.match(connect, /data-testid="organization-connect"/);
  });

  test('a load failure shows the real reason with a retry instead of an empty page', () => {
    assert.match(page, /data-testid="organization-load-error"/);
    assert.match(page, /orgMessage\(errorCode, uiLang\)/);
  });

  test('a plain member never sees admin tools or the license key', () => {
    assert.match(page, /org && isAdmin && org\.license_key/);
    assert.match(page, /organization-member-note/);
    assert.match(page, /\{isAdmin && \(/);
  });

  test('the Team Manager no longer shows a fake "Invitation sent" success', () => {
    assert.doesNotMatch(team, /Invitation sent to/);
    assert.doesNotMatch(team, /OWNER_EMAIL|isByokUnlimited|hasBYOKAccess/, 'no owner / BYOK shortcut treats a key holder as admin');
    assert.doesNotMatch(team, /console\.log/, 'no user data in the console');
    assert.doesNotMatch(team, /'hr_seat',\s*\n\s*invited_email/);
    assert.match(team, /inviteMember\(/);
    assert.match(team, /if \(!result\.ok\)/);
  });
});

/**
 * Final organization/B2B repairs: invitation e-mail honesty, branding save, team e-mail privacy, shared batches,
 * personal plan vs organization access, and the migration-derived types label.
 *
 * Handler tests MOCK every network call (Supabase and Resend). They prove the route's logic, not a real delivery.
 * The SQL behaviour is proven on real PostgreSQL 17 by supabase/migration-drafts/isolated-db/org-access-separation-test.mjs.
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SUPABASE = 'https://sandbox.supabase.test';
process.env.SUPABASE_URL = SUPABASE;
process.env.SUPABASE_ANON_KEY = 'anon-test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';

const route = (await import('../server/org/invite-email.ts')).default;
const { inviteEmailContent, escapeHtml } = await import('../server/org/invite-email.ts');
const { __resetRateLimits } = await import('../server/_lib/rateLimit.ts');

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const call = (body, token = 'user-jwt-token-1234567890abcd') => route.fetch(new Request('https://sovereignapp.pro/api/org/invite-email', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
}));

let state;
const realFetch = globalThis.fetch;
beforeEach(() => {
  __resetRateLimits();
  delete process.env.RESEND_API_KEY;
  delete process.env.INVITE_EMAIL_FROM;
  state = { invites: [{ id: 'inv-1', email: 'new.hire@example.test', role: 'recruiter' }], adminOk: true, confirmed: true, sentAt: null, resend: 'ok', calls: [], patches: [], emails: [] };
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = String(init.method || 'GET').toUpperCase();
    state.calls.push(`${method} ${url.hostname}${url.pathname}`);
    if (url.pathname === '/auth/v1/user') {
      return json({ id: 'admin-1', email: 'admin@example.test', email_confirmed_at: state.confirmed ? '2026-01-01T00:00:00Z' : null });
    }
    if (url.hostname === 'api.resend.com') {
      state.emails.push({ headers: init.headers, body: JSON.parse(String(init.body)) });
      return state.resend === 'ok' ? json({ id: 'em_1' }) : json({ message: 'bad' }, 422);
    }
    if (url.pathname === '/rest/v1/rpc/list_org_invites') return state.adminOk ? json(state.invites) : json({ code: '42501', message: 'FORBIDDEN' }, 403);
    if (url.pathname === '/rest/v1/rpc/get_my_organization') return json({ name: 'Acme <b>Academy</b>', license_key: 'SECRET-LICENSE-KEY' });
    if (url.pathname === '/rest/v1/organization_invites' && method === 'GET') return json(state.sentAt ? [{ email_sent_at: state.sentAt }] : [{ email_sent_at: null }]);
    if (url.pathname === '/rest/v1/organization_invites' && method === 'PATCH') { state.patches.push(JSON.parse(String(init.body))); return new Response(null, { status: 204 }); }
    return json({}, 404);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

describe('POST /api/org/invite-email', () => {
  test('no session: 401, nothing is called', async () => {
    const res = await call({ email: 'new.hire@example.test' }, '');
    assert.equal(res.status, 401);
    assert.equal(state.calls.length, 0);
  });

  test('an unconfirmed administrator cannot send an invitation e-mail', async () => {
    process.env.RESEND_API_KEY = 're_test'; process.env.INVITE_EMAIL_FROM = 'Sovereign <hello@sovereignapp.pro>';
    state.confirmed = false;
    const res = await call({ email: 'new.hire@example.test' });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'email_unconfirmed');
    assert.equal(state.emails.length, 0);
  });

  test('a caller who is not an organization administrator gets 403 and nothing is sent', async () => {
    process.env.RESEND_API_KEY = 're_test'; process.env.INVITE_EMAIL_FROM = 'Sovereign <hello@sovereignapp.pro>';
    state.adminOk = false;
    const res = await call({ email: 'new.hire@example.test' });
    assert.equal(res.status, 403);
    assert.equal(state.emails.length, 0);
  });

  test('an address with no stored invitation gets 404: the route never creates an invitation', async () => {
    process.env.RESEND_API_KEY = 're_test'; process.env.INVITE_EMAIL_FROM = 'x@y.test';
    const res = await call({ email: 'someone.else@example.test' });
    assert.equal(res.status, 404);
    assert.equal(state.emails.length, 0);
  });

  test('provider not configured: reports not_configured, sends nothing, never claims delivery', async () => {
    const res = await call({ email: 'new.hire@example.test' });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.delivery, 'not_configured');
    assert.equal(state.emails.length, 0);
    assert.ok(state.patches.some((p) => p.email_status === 'not_configured'));
    assert.ok(!state.patches.some((p) => p.email_sent_at));
  });

  test('configured: one e-mail with no license key, the state is recorded as accepted, not delivered', async () => {
    process.env.RESEND_API_KEY = 're_test'; process.env.INVITE_EMAIL_FROM = 'Sovereign <hello@sovereignapp.pro>';
    const res = await call({ email: 'New.Hire@Example.test' });
    const body = await res.json();
    assert.equal(body.delivery, 'accepted');
    assert.equal(body.delivered, false);
    assert.equal(state.emails.length, 1);
    const mail = state.emails[0].body;
    assert.deepEqual(mail.to, ['new.hire@example.test']);
    assert.equal(mail.from, 'Sovereign <hello@sovereignapp.pro>');
    const blob = JSON.stringify(mail);
    assert.doesNotMatch(blob, /SECRET-LICENSE-KEY/);
    assert.match(mail.text, /https:\/\/sovereignapp\.pro\/organization/);
    assert.doesNotMatch(mail.html, /<b>Academy<\/b>/, 'organization name is HTML-escaped');
    assert.ok(state.patches.some((p) => p.email_status === 'accepted' && p.email_sent_at));
    assert.ok(!state.patches.some((p) => p.email_status === 'delivered' || p.email_status === 'sent'));
  });

  test('a provider refusal is "failed", never "accepted" or "delivered"', async () => {
    process.env.RESEND_API_KEY = 're_test'; process.env.INVITE_EMAIL_FROM = 'x@y.test';
    state.resend = 'fail';
    const body = await (await call({ email: 'new.hire@example.test' })).json();
    assert.equal(body.delivery, 'failed');
    assert.equal(body.ok, false);
    assert.ok(state.patches.some((p) => p.email_status === 'failed'));
    assert.ok(!state.patches.some((p) => p.email_status === 'accepted' || p.email_status === 'sent' || p.email_status === 'delivered'));
  });

  test('the same invitation is not e-mailed twice within ten minutes', async () => {
    process.env.RESEND_API_KEY = 're_test'; process.env.INVITE_EMAIL_FROM = 'x@y.test';
    state.sentAt = new Date(Date.now() - 60_000).toISOString();
    const body = await (await call({ email: 'new.hire@example.test' })).json();
    assert.equal(body.delivery, 'already_sent');
    assert.equal(state.emails.length, 0);
  });

  test('a malformed address is rejected before anything is called', async () => {
    const res = await call({ email: 'not-an-email' });
    assert.equal(res.status, 400);
    assert.equal(state.calls.length, 0);
  });

  test('the content helpers escape markup and strip line breaks from the subject', () => {
    assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
    const c = inviteEmailContent('Evil\r\nBcc: x@y.z');
    assert.doesNotMatch(c.subject, /[\r\n]/);
  });

  test('the route is registered in the single API function and RESEND_API_KEY never reaches the browser', () => {
    assert.match(read('api/index.ts'), /'\/api\/org\/invite-email': orgInviteEmail/);
    assert.doesNotMatch(read('.env.example'), /VITE_RESEND|VITE_INVITE_EMAIL/);
    assert.doesNotMatch(read('src/lib/organization.ts'), /RESEND_API_KEY/);
  });
});

describe('client behaviour of invitations, branding, team and shared batches (source-level)', () => {
  const org = read('src/lib/organization.ts');
  const messages = read('src/lib/organizationMessages.ts');

  test('"sent" is only said when the server reports sent; every other state has its own honest message', () => {
    assert.match(org, /delivery === 'accepted' \|\| body\.delivery === 'not_configured' \|\| body\.delivery === 'already_sent' \? body\.delivery : 'failed'/);
    assert.match(org, /if \(delivery === 'accepted'\) return 'invited_sent'/);
    assert.match(messages, /invited_sent: 'Invitation saved\. The email provider accepted the message; delivery is confirmed separately\.'/);
    assert.match(messages, /invited_email_failed:/);
  });

  test('the team manager toasts the real delivery outcome, not a blanket success text', () => {
    const tm = read('src/components/b2b/TeamManager.tsx');
    assert.match(tm, /toast\.success\(result\.message\)/);
    assert.doesNotMatch(tm, /toast\.success\(orgMessage\('invited'/);
  });

  test('branding goes through set_org_branding; the silent browser UPDATE is gone and success needs the database "ok"', () => {
    const page = read('src/pages/Organization.tsx');
    assert.doesNotMatch(page, /\.from\('organizations'\)\.update/);
    assert.match(page, /saveBranding\(brandingUrl, uiLang\)/);
    assert.match(org, /rpc|call\('set_org_branding'/);
    assert.match(org, /if \(data === 'ok'\) return \{ ok: true, code: 'branding_saved'/);
  });

  test('the team list reads get_org_team (other members\' addresses only for administrators)', () => {
    const tm = read('src/components/b2b/TeamManager.tsx');
    assert.match(tm, /fetchOrgTeam/);
    assert.doesNotMatch(tm, /from\('organization_members'\)/);
    assert.match(read('supabase/migration-drafts/20261221030000_organization_self_service.sql'), /CASE WHEN v_admin OR m\.user_id = v_uid THEN u\.email::text ELSE NULL END/);
  });

  test('shared batch results read with the user\'s own session (RLS decides), in a dashboard tab', () => {
    const c = read('src/components/b2b/SharedBatchResults.tsx');
    assert.match(c, /from\('batch_uploads'\)/);
    assert.doesNotMatch(c, /service_role|SERVICE_ROLE/);
    assert.match(read('src/pages/B2BDashboard.tsx'), /<SharedBatchResults \/>/);
  });
});

describe('H2 sections 6-10: personal plan is separate from organization membership', () => {
  const h2 = read('supabase/migration-drafts/20261221030000_organization_self_service.sql');
  const section = (name) => {
    const i = h2.lastIndexOf(`CREATE OR REPLACE FUNCTION public.${name}`);
    assert.ok(i > 0, name);
    return h2.slice(i, h2.indexOf('$$;', h2.indexOf('AS $$', i)) + 3);
  };

  test('joining and leaving never write a personal plan', () => {
    for (const fn of ['redeem_org_license(', 'accept_org_invite(', 'leave_organization(', 'remove_org_member(']) {
      const body = section(fn);
      assert.doesNotMatch(body, /SET[^;]*\bplan_type\b|SET[^;]*\bsubscription_plan\b|SET[^;]*\bsubscription_status\b/i, `${fn} must not write plan fields`);
    }
  });

  test('access is granted through the organization marker and released only when this org granted it', () => {
    assert.match(h2, /granted_b2b_access boolean NOT NULL DEFAULT false/);
    assert.match(section('org_release_b2b_access('), /granted_b2b_access/);
    assert.match(section('org_grant_b2b_access('), /b2b_access/);
  });

  test('leaving serialises per organization so two administrators cannot both leave (found on real PostgreSQL 17)', () => {
    const leave = section('leave_organization(');
    assert.match(leave, /FROM public\.organizations WHERE id = v_org_id FOR UPDATE/);
    assert.match(leave, /RETURN 'last_admin'/);
  });

  test('branding is an admin-only function; there is still no UPDATE policy on organizations', () => {
    const b = section('set_org_branding(');
    assert.match(b, /org_role/);
    assert.match(b, /'forbidden'/);
    assert.match(b, /invalid_url/);
    assert.doesNotMatch(h2, /CREATE POLICY[^;]*ON public\.organizations[^;]*FOR UPDATE/i);
  });

  test('batches: the organization is set by a trigger from the uploader profile; no back-fill of private history', () => {
    assert.match(h2, /trg_batch_uploads_set_org/);
    assert.match(h2, /Org members read org batch uploads/);
    assert.doesNotMatch(h2, /UPDATE public\.batch_uploads SET organization_id/i);
  });
});

describe('Supabase types are labelled migration-derived and the generator is reproducible', () => {
  const types = read('src/integrations/supabase/types.ts');
  test('header says migration-derived, not live-generated, and names the live-only carry-over', () => {
    assert.match(types, /^\/\/ MIGRATION-DERIVED TYPES \(not generated from a live Supabase project\)/);
    assert.match(types, /live-only/);
  });
  test('the organization schema is present in the types', () => {
    assert.match(types, /set_org_branding:/);
    assert.match(types, /get_org_team:/);
    assert.match(types, /granted_b2b_access/);
    assert.match(types, /batch_uploads_organization_id_fkey/);
  });
  test('the generator only ever uses an isolated local harness', () => {
    const g = read('scripts/generateMigrationTypes.mjs');
    assert.match(g, /SOV_HARNESS/);
    assert.doesNotMatch(g, /SUPABASE_SERVICE_ROLE_KEY|process\.env\.DATABASE_URL|supabase\.co/);
  });
});

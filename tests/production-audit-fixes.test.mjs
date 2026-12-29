import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isUnlimitedUser } from '../src/lib/tierPermissions.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('auth accepts the next return path and consumes the stored path once', () => {
  const auth = read('src/pages/Auth.tsx');
  assert.match(auth, /params\.get\('redirect'\) \|\| params\.get\('next'\)/);
  assert.match(auth, /resolvedAfterAuth/);
  assert.match(auth, /consumePostAuthRedirect\(\)/);
  assert.match(auth, /\/dashboard\?rewrite=1/);
  assert.match(auth, /redirectPath: postAuthPath\(\) \|\| '\/dashboard'/);
  assert.match(read('src/pages/CVBuilder.tsx'), /\/auth\?next=%2Fcv-builder/);
  assert.match(read('src/pages/Onboarding.tsx'), /consumePostAuthRedirect\(\) \|\| '\/dashboard'/);
});

test('a resolved empty session does not revive the boot cache', () => {
  const src = read('src/contexts/SessionContext.tsx');
  assert.match(src, /const next = data\?\.session \?\? null/);
  assert.doesNotMatch(src, /data\?\.session \?\? cached/);
  assert.match(src, /sovereign_last_cv/);
  assert.match(src, /sovereign_crm_proposals/);
  assert.match(src, /startsWith\('sovereign_crm_proposals:'\)/);
  assert.match(src, /sovereign_onboarding_done/);
});

test('failed onboarding is not marked complete', () => {
  const src = read('src/pages/Onboarding.tsx');
  const catchBlock = src.slice(src.indexOf('} catch (err) {'));
  assert.match(catchBlock, /could not be saved|kaydedilemedi/);
  assert.doesNotMatch(catchBlock.slice(0, 400), /sovereign_onboarding_done/);
});

test('browser entitlement does not trust the writable is_superadmin flag', () => {
  assert.equal(isUnlimitedUser('nobody@example.test', { is_superadmin: true }), false);
  assert.doesNotMatch(read('src/pages/ApplyQueue.tsx'), /is_superadmin/);
  assert.doesNotMatch(read('server/opportunities.ts'), /is_superadmin/);
  assert.match(read('server/opportunities.ts'), /isLapsedStatus/);
  assert.match(read('server/opportunities.ts'), /isVerifiedOwner/);
});

test('dashboard does not discard a CV draft while restoring a proposal draft', () => {
  const src = read('src/pages/Dashboard.tsx');
  assert.match(src, /A CV draft belongs to the CV builder/);
  assert.match(src, /!restoredDraft\.cvText/);
});

test('plan-included edge functions refuse a lapsed subscription', () => {
  for (const file of [
    'supabase/functions/generate-roadmap/index.ts',
    'supabase/functions/auto-fill-job/index.ts',
    'supabase/functions/generate-job-recommendations/index.ts',
  ]) {
    const src = read(file);
    assert.match(src, /grantsPaidAccess/);
    assert.match(src, /subscription_status/);
    assert.match(src, /past_due_since/);
  }
});

test('multi-job proposals send the full posting, not only the six-line summary', () => {
  const src = read('src/lib/actions/ghostActions.ts');
  assert.match(src, /job\.rawContent \|\| brief/);
  assert.match(src, /slice\(0, 8000\)/);
});

test('signed-in CV builder restores a guest CV draft before the restore event', () => {
  const src = read('src/pages/CVBuilder.tsx');
  const signedIn = src.slice(src.indexOf('setUser(session.user)'));
  assert.match(signedIn, /const draft = readGuestDraft\(\)/);
  assert.match(signedIn, /setGeneratedCV\(draft\.cvText\)/);
});

test('application CRM storage is scoped to the signed-in user', () => {
  const src = read('src/pages/ApplicationsCRM.tsx');
  assert.match(src, /\$\{LS_KEY\}:\$\{userId\}/);
  assert.match(src, /localStorage\.getItem\(scopedKey\)/);
  assert.match(src, /localStorage\.removeItem\(LS_KEY\)/);
  assert.match(src, /loadProposals\(user\.id\)/);
  assert.doesNotMatch(src, /function loadProposals\(\)/);
});

test('signed-in extension link is not redirected away from the download section', () => {
  const src = read('src/pages/Index.tsx');
  assert.match(src, /location\.hash !== '#extension'/);
});

test('auto-fill and job recommendations require auth before body validation', () => {
  for (const file of [
    'supabase/functions/auto-fill-job/index.ts',
    'supabase/functions/generate-job-recommendations/index.ts',
  ]) {
    const src = read(file);
    const authAt = src.indexOf('Authorization required');
    const bodyAt = src.indexOf('await req.json()');
    assert.ok(authAt > 0 && bodyAt > authAt, file);
  }
});

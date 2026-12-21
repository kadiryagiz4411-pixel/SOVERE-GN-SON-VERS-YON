/**
 * Guest access: the browser side and the documentation.
 *
 * The server tests (tests/ai-security.test.mjs section 3, tests/security-remediation.test.mjs)
 * prove the enforcement. These prove that the UI no longer blocks anonymous
 * visitors, that it counts the CV and the proposal separately, and that the one
 * required server variable is documented.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
globalThis.sessionStorage = globalThis.localStorage;

const client = await import('../src/lib/guestMode.ts');
const parseDom = await import('../server/extension/parse-dom.ts');

beforeEach(() => store.clear());

describe('client guest allowance (display only, the server decides)', () => {
  test('a new visitor has one CV and one proposal available', () => {
    assert.deepEqual({ ...client.GUEST_LIMITS }, { cv: 1, proposal: 1 });
    assert.equal(client.guestCanAct('cv'), true);
    assert.equal(client.guestCanAct('proposal'), true);
    assert.equal(client.guestActionsRemaining(), 2);
  });

  test('using the CV does not use the proposal, and the other way round', () => {
    client.recordGuestAction('cv');
    assert.equal(client.guestCanAct('cv'), false);
    assert.equal(client.guestCanAct('proposal'), true);
    assert.equal(client.guestActionsRemaining('proposal'), 1);

    store.clear();
    client.recordGuestAction('proposal');
    assert.equal(client.guestCanAct('proposal'), false);
    assert.equal(client.guestCanAct('cv'), true);
  });

  test('a second action of the same kind cannot push the counter past the limit', () => {
    client.recordGuestAction('cv');
    client.recordGuestAction('cv');
    assert.equal(client.getGuestState().used.cv, 1);
    assert.equal(client.guestActionsRemaining('cv'), 0);
  });

  test('labels say which allowance is used', () => {
    assert.equal(client.guestRemainingLabel('cv'), '1 free CV available');
    client.recordGuestAction('cv');
    assert.equal(client.guestRemainingLabel('cv'), 'Free CV used');
    assert.equal(client.guestRemainingLabel('proposal'), '1 free proposal available');
    client.recordGuestAction('proposal');
    assert.equal(client.guestRemainingLabel(), 'Free CV and proposal used');
  });

  test('a server token updates the display per kind and never lowers it', () => {
    client.persistGuestToken('guest-id-12345.c1p0.signature');
    assert.equal(client.guestCanAct('cv'), false);
    assert.equal(client.guestCanAct('proposal'), true);
    client.persistGuestToken('guest-id-12345.c0p0.signature');
    assert.equal(client.guestCanAct('cv'), false, 'an older or edited token cannot give an allowance back');
    assert.equal(client.guestHeaderValue(), 'guest-id-12345.c0p0.signature', 'the header is just forwarded: the server verifies it');
  });

  test('a token the browser cannot read changes nothing', () => {
    client.persistGuestToken('guest-id-12345.garbage.signature');
    assert.equal(client.guestActionsRemaining(), 2);
  });
});

describe('page wiring', () => {
  test('the CV builder no longer demands a session from a guest', () => {
    const src = read('src/pages/CVBuilder.tsx');
    assert.match(src, /if \(!session && !isGuest\) \{/);
    assert.doesNotMatch(src, /if \(!session\) \{\s*toast\.error\(cv\.errorLogin/);
    assert.match(src, /guestCanAct\('cv'\)/);
    assert.match(src, /recordGuestAction\('cv'\)/);
  });

  test('the dashboard counts proposals and the CV optimiser counts CVs', () => {
    const dash = read('src/pages/Dashboard.tsx');
    assert.match(dash, /guestCanAct\('proposal'\)/);
    assert.match(dash, /recordGuestAction\('proposal'\)/);
    const opt = read('src/components/dashboard/CVOptimizerModal.tsx');
    assert.match(opt, /guestCanAct\('cv'\)/);
    assert.match(opt, /recordGuestAction\('cv'\)/);
  });

  test('the gate message names the allowance and no longer promises a shared total', () => {
    const src = read('src/components/auth/SovereignGateModal.tsx');
    assert.doesNotMatch(src, /GUEST_ACTION_LIMIT/);
    assert.match(src, /free \$\{kind === 'cv' \? 'CV' : 'proposal'\}/);
  });

  test('the client has no quota enforcement of its own: every request goes to the server', () => {
    const live = read('src/lib/liveGenerate.ts');
    assert.match(live, /'x-sovereign-guest': guestHeaderValue\(\)/);
    assert.doesNotMatch(live, /guestCanAct/);
  });
});

describe('extension page parser', () => {
  test('a candidate analysis spends the CV allowance, anything else the proposal allowance, a score-only call none', () => {
    assert.equal(parseDom.parseDomGuestKind({ analysisMode: 'candidate' }), 'cv');
    assert.equal(parseDom.parseDomGuestKind({ analysisMode: 'proposal' }), 'proposal');
    assert.equal(parseDom.parseDomGuestKind({}), 'proposal');
    assert.equal(parseDom.parseDomGuestKind({ scoreOnly: true, analysisMode: 'candidate' }), null);
  });
});

describe('documentation', () => {
  test('the production guide documents GUEST_QUOTA_SECRET exactly', () => {
    const doc = read('docs/PRODUCTION_RELEASE.md');
    assert.match(doc, /GUEST_QUOTA_SECRET/);
    assert.match(doc, /randomBytes\(48\)/);
    assert.match(doc, /never `?VITE_/i);
    assert.match(doc, /32 characters/);
  });

  test('.env.example lists it as a server-only variable', () => {
    const env = read('.env.example');
    assert.match(env, /^GUEST_QUOTA_SECRET=/m);
    assert.doesNotMatch(env, /VITE_GUEST_QUOTA_SECRET/);
  });
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  authTokenStorageKey,
  readCachedAuthSession,
  supabaseProjectRef,
} from '../src/lib/cachedAuthSession.ts';

const PROD = 'https://tgexkepjmxydhmahhcnd.supabase.co';

function memoryStorage(entries) {
  return {
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(entries, key) ? entries[key] : null;
    },
  };
}

test('cached session recovery uses only the configured Supabase project key', () => {
  assert.equal(supabaseProjectRef(PROD), 'tgexkepjmxydhmahhcnd');
  assert.equal(authTokenStorageKey(PROD), 'sb-tgexkepjmxydhmahhcnd-auth-token');
  assert.equal(supabaseProjectRef('https://placeholder.supabase.co'), 'placeholder');
  assert.equal(supabaseProjectRef('not-a-url'), null);

  const current = {
    access_token: 'current-token',
    user: { id: 'user-current', email: 'current@example.test' },
  };
  const foreign = {
    access_token: 'foreign-token',
    user: { id: 'user-foreign', email: 'foreign@example.test' },
  };
  const storage = memoryStorage({
    'sb-otherprojectref000000-auth-token': JSON.stringify(foreign),
    'sb-tgexkepjmxydhmahhcnd-auth-token': JSON.stringify({ currentSession: current }),
  });

  const recovered = readCachedAuthSession(storage, PROD);
  assert.equal(recovered?.user?.id, 'user-current');
  assert.equal(recovered?.access_token, 'current-token');

  const onlyForeign = memoryStorage({
    'sb-otherprojectref000000-auth-token': JSON.stringify(foreign),
  });
  assert.equal(readCachedAuthSession(onlyForeign, PROD), null);
  assert.equal(readCachedAuthSession(storage, ''), null);
});

test('session boot no longer scans every Supabase auth key in localStorage', () => {
  const src = readFileSync(new URL('../src/contexts/SessionContext.tsx', import.meta.url), 'utf8');
  assert.match(src, /readCachedAuthSession\(localStorage, getSupabaseUrl\(\)\)/);
  assert.doesNotMatch(src, /key\.startsWith\('sb-'\)/);
});

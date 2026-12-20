/**
 * Offline stand-in for src/integrations/supabase/client.ts.
 * Nothing here opens a connection. Every call is recorded on
 * globalThis.__supabaseCalls so a test can assert that a code path never
 * touched an RPC, a table or an Edge Function.
 */
const calls = (globalThis.__supabaseCalls ??= []);

function chain(label) {
  const handler = {
    get(_t, prop) {
      if (prop === 'then') {
        // Awaiting a query resolves to an empty, error-free result.
        return (resolve) => resolve({ data: null, error: null });
      }
      return (...args) => {
        calls.push({ kind: 'query', label, method: String(prop), args });
        return new Proxy(function () {}, handler);
      };
    },
    apply() {
      return new Proxy(function () {}, handler);
    },
  };
  return new Proxy(function () {}, handler);
}

const SESSION = {
  access_token: 'stub.session.token',
  user: { id: '00000000-0000-4000-8000-000000000001', email: 'user@example.test' },
};

export const supabase = {
  auth: {
    async getSession() {
      return { data: { session: globalThis.__stubSession === null ? null : (globalThis.__stubSession ?? SESSION) }, error: null };
    },
    async refreshSession() {
      return { data: { session: globalThis.__stubSession === null ? null : (globalThis.__stubSession ?? SESSION) }, error: null };
    },
    async getUser() {
      return { data: { user: SESSION.user }, error: null };
    },
  },
  async rpc(name, args) {
    calls.push({ kind: 'rpc', name, args });
    return { data: null, error: null };
  },
  from(table) {
    calls.push({ kind: 'from', table });
    return chain(table);
  },
  functions: {
    async invoke(name, opts) {
      calls.push({ kind: 'functions.invoke', name, opts });
      return { data: null, error: null };
    },
  },
};

export const supabaseAnonKey = 'anon-fixture-key';
export const isMisconfigured = false;
export const missingVars = [];
export function getSupabaseUrl() {
  return 'https://sandbox-fixture.supabase.test';
}
export function getSupabaseAnonKey() {
  return 'anon-fixture-key';
}

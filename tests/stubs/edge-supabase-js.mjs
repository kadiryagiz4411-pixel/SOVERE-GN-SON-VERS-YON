// Offline stand-in for jsr:@supabase/supabase-js@2 used by the Edge Functions.
// A test installs globalThis.__EDGE_CREATE_CLIENT__; nothing here opens a connection.
export function createClient(url, key, options) {
  const factory = globalThis.__EDGE_CREATE_CLIENT__;
  if (typeof factory !== 'function') throw new Error('no fake Supabase client installed');
  return factory(url, key, options);
}

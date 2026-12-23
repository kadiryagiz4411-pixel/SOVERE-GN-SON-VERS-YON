/**
 * Applies the growth migration to an isolated local PostgreSQL container.
 * Never connects to a remote Supabase project.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NAME = 'sovereign-growth-pg17';
const MIGRATION = readFileSync(join(ROOT, 'supabase/migrations/20261223233000_growth_infrastructure.sql'), 'utf8');

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

function psql(sql) {
  return spawnSync('docker', ['exec', '-i', NAME, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'], {
    encoding: 'utf8',
    input: sql,
  });
}

function psqlOk(sql) {
  const result = psql(sql);
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return result.stdout;
}

const existing = spawnSync('docker', ['ps', '-a', '--format', '{{.Names}}'], { encoding: 'utf8' });
if ((existing.stdout || '').split(/\r?\n/).includes(NAME)) {
  spawnSync('docker', ['rm', '-f', NAME], { encoding: 'utf8' });
}

run('docker', ['run', '-d', '--name', NAME, '-e', 'POSTGRES_PASSWORD=growthlocal', 'postgres:17']);

let ready = false;
for (let i = 0; i < 40; i += 1) {
  const ping = spawnSync('docker', ['exec', NAME, 'pg_isready', '-U', 'postgres'], { encoding: 'utf8' });
  if (ping.status === 0) { ready = true; break; }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
}
if (!ready) throw new Error('local postgres did not become ready');

try {
  psqlOk(`
CREATE SCHEMA auth;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  remaining_credits integer NOT NULL,
  plan_type text NOT NULL
);
CREATE TABLE public.subscriptions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  status text NOT NULL
);
CREATE TABLE public.organizations (
  id uuid PRIMARY KEY,
  name text NOT NULL
);
`);

  const owner = '11111111-1111-4111-8111-111111111111';
  const other = '22222222-2222-4222-8222-222222222222';
  psqlOk(`
INSERT INTO auth.users (id) VALUES ('${owner}'), ('${other}');
INSERT INTO public.profiles (id, remaining_credits, plan_type) VALUES
  ('${owner}', 480, 'standard'),
  ('${other}', 2500, 'pro');
INSERT INTO public.subscriptions (id, user_id, status)
VALUES ('33333333-3333-4333-8333-333333333333', '${owner}', 'active');
INSERT INTO public.organizations (id, name)
VALUES ('44444444-4444-4444-8444-444444444444', 'Existing Agency');
`);

  const before = psqlOk(`
SELECT remaining_credits, plan_type FROM public.profiles ORDER BY remaining_credits;
SELECT status FROM public.subscriptions;
SELECT name FROM public.organizations;
`);

  psqlOk(MIGRATION);
  psqlOk(MIGRATION);

  const after = psqlOk(`
SELECT remaining_credits, plan_type FROM public.profiles ORDER BY remaining_credits;
SELECT status FROM public.subscriptions;
SELECT name FROM public.organizations;
`);
  if (before !== after) throw new Error(`existing billing rows changed\nBEFORE\n${before}\nAFTER\n${after}`);

  psqlOk(`
INSERT INTO public.growth_shared_reports (public_id, owner_id, status, payload)
VALUES ('svr_abcdefghijklmnopqrstuv', '${owner}', 'published', '{"tool":"document_match"}');
`);

  const serviceRead = psqlOk(`
SET ROLE service_role;
SELECT count(*) AS visible FROM public.growth_shared_reports;
`);
  if (!/\n\s+1\n/.test(serviceRead)) throw new Error(`service_role could not read growth rows\n${serviceRead}`);

  const anon = psql(`SET ROLE anon; SELECT count(*) FROM public.growth_shared_reports;`);
  if (anon.status === 0) throw new Error('anon was able to read growth_shared_reports');

  const authenticated = psql(`SET ROLE authenticated; SELECT count(*) FROM public.growth_shared_reports;`);
  if (authenticated.status === 0) throw new Error('authenticated was able to read growth_shared_reports directly');

  const write = psql(`
SET ROLE authenticated;
INSERT INTO public.growth_invite_codes (user_id, code) VALUES ('${other}', 'ABCDEFGHJKLM');
`);
  if (write.status === 0) throw new Error('authenticated was able to write growth_invite_codes');

  const grant = psql(`
INSERT INTO public.growth_invite_rewards (referrer_user_id, referred_user_id, qualifying_event, eligible, granted, reason)
VALUES ('${owner}', '${other}', 'registration_completed', true, true, 'should_fail');
`);
  if (grant.status === 0) throw new Error('granted=true was accepted');

  const selfInvite = psql(`
INSERT INTO public.growth_invite_attributions (referred_user_id, referrer_user_id, code, status, qualifying_event)
VALUES ('${owner}', '${owner}', 'ABCDEFGHJKLM', 'qualified', 'registration_completed');
`);
  if (selfInvite.status === 0) throw new Error('self attribution was accepted');

  console.log('growth migration checks passed');
} finally {
  spawnSync('docker', ['rm', '-f', NAME], { encoding: 'utf8' });
}

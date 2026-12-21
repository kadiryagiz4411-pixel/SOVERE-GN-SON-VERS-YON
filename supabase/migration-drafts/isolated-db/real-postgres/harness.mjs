// Real PostgreSQL 17 (embedded-postgres) harness. Same API as the PGlite harness: newDb(), applyAll(), migrationFiles().
// Nothing here connects to any remote database. Server: localhost:54329 only.
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';

export const REPO = process.env.SOV_REPO;
const ADMIN = { host: '127.0.0.1', port: 54329, user: 'postgres', password: 'pw' };

const ROLES = `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticator') THEN CREATE ROLE authenticator NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='supabase_admin') THEN CREATE ROLE supabase_admin NOLOGIN; END IF;
END $$;`;
export const BOOTSTRAP = `
CREATE SCHEMA IF NOT EXISTS auth; CREATE SCHEMA IF NOT EXISTS extensions; CREATE SCHEMA IF NOT EXISTS storage;
CREATE SCHEMA IF NOT EXISTS vault;
GRANT USAGE ON SCHEMA public, auth, extensions TO anon, authenticated, service_role;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), aud text, role text, email text UNIQUE,
  encrypted_password text, email_confirmed_at timestamptz, raw_user_meta_data jsonb DEFAULT '{}'::jsonb,
  raw_app_meta_data jsonb DEFAULT '{}'::jsonb, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
  last_sign_in_at timestamptz, phone text, is_anonymous boolean DEFAULT false);
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(auth.jwt() ->> 'sub', '')::uuid $$;
CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT nullif(auth.jwt() ->> 'role', '') $$;
CREATE OR REPLACE FUNCTION auth.email() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT nullif(auth.jwt() ->> 'email', '') $$;
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean DEFAULT false, file_size_limit bigint, allowed_mime_types text[]);
CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql AS $$ SELECT string_to_array(name, '/') $$;
-- Supabase default privileges for objects later created in public
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
`;


const STUBS = `
CREATE TABLE vault.decrypted_secrets (name text, decrypted_secret text);
CREATE FUNCTION public._vec_dist(a float8[], b float8[]) RETURNS float8 LANGUAGE sql IMMUTABLE AS $$ SELECT 0::float8 $$;
CREATE OPERATOR public.<=> (LEFTARG = float8[], RIGHTARG = float8[], FUNCTION = public._vec_dist);
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE FUNCTION extensions.http_post(url text, body text DEFAULT NULL, headers jsonb DEFAULT NULL) RETURNS bigint LANGUAGE sql AS $$ SELECT 0::bigint $$;
`;

// Harness-only rewrites for extensions that are not shipped with embedded Postgres (pgvector, pg_net).
function rewrite(sql) {
  return sql
    .replace(/CREATE EXTENSION IF NOT EXISTS pg_net[^;]*;/gi, '')
    .replace(/CREATE EXTENSION IF NOT EXISTS vector[^;]*;/gi, '')
    // S0 asserts that pgvector is installed; embedded Postgres has none, so that single prerequisite check is dropped here.
    .replace(/IF NOT EXISTS \(SELECT 1 FROM pg_extension WHERE extname = 'vector'\) THEN[\s\S]*?END IF;/g, '')
    .replace(/\bvector\(1536\)/g, 'float8[]').replace(/\(uuid, vector,/g, '(uuid, float8[],').replace(/::vector\b/g, '::float8[]')
    .replace(/USING hnsw \(embedding vector_cosine_ops\)\s*WITH \([^)]*\)/g, 'USING gin (embedding)');
}

let counter = 0;
export async function newDb() {
  const admin = new pg.Client({ ...ADMIN, database: 'postgres' });
  await admin.connect();
  await admin.query(ROLES);
  const name = `sov_${process.pid}_${Date.now()}_${counter++}`;
  await admin.query(`CREATE DATABASE ${name} TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'`);
  await admin.end();
  const client = new pg.Client({ ...ADMIN, database: name });
  await client.connect();
  await client.query(BOOTSTRAP);
  await client.query(STUBS);
  const db = {
    name,
    async exec(sql) { const r = await client.query(rewrite(sql)); return Array.isArray(r) ? r : [r]; },
    async query(sql, params) { const fixed = params && params.map((p) => (typeof p === 'string' && /^\[[-\d.,\s]+\]$/.test(p) ? '{' + p.slice(1, -1) + '}' : p)); const r = await client.query(rewrite(sql), fixed); return { rows: r.rows, affectedRows: r.rowCount }; },
    async extraClient() { const c = new pg.Client({ ...ADMIN, database: name }); await c.connect(); return c; },
    async close() { await client.end(); },
  };
  return db;
}

export function migrationFiles(dir = path.join(REPO, 'supabase', 'migrations')) {
  return fs.readdirSync(dir).filter((f) => /^\d+.*\.sql$/.test(f)).sort();
}

export async function applyAll(db, { dir, extra = [] } = {}) {
  const results = [];
  const d = dir ?? path.join(REPO, 'supabase', 'migrations');
  for (const f of [...migrationFiles(d).map((x) => path.join(d, x)), ...extra]) {
    const sql = fs.readFileSync(f, 'utf8');
    try { await db.exec(sql); results.push({ file: path.basename(f), ok: true }); }
    catch (e) { results.push({ file: path.basename(f), ok: false, error: String(e.message).slice(0, 300) }); }
  }
  return results;
}










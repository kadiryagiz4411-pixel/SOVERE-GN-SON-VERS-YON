// Isolated in-memory Postgres (PGlite). Nothing here connects to any remote database.
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import fs from 'node:fs';
import path from 'node:path';

export const REPO = process.env.SOV_REPO;

export const BOOTSTRAP = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE authenticator NOLOGIN; CREATE ROLE supabase_admin NOLOGIN;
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

export async function newDb() {
  const db = new PGlite({ extensions: { vector, uuid_ossp } });
  await db.exec('CREATE EXTENSION IF NOT EXISTS vector;');
  await db.exec(BOOTSTRAP);
  return db;
}

export function migrationFiles(dir = path.join(REPO, 'supabase', 'migrations')) {
  return fs.readdirSync(dir).filter((f) => /^\d+.*\.sql$/.test(f)).sort();
}

export async function applyAll(db, { dir, extra = [], log = console.log } = {}) {
  const results = [];
  const d = dir ?? path.join(REPO, 'supabase', 'migrations');
  for (const f of [...migrationFiles(d).map((x) => path.join(d, x)), ...extra]) {
    const sql = fs.readFileSync(f, 'utf8');
    try {
      await db.exec(sql);
      results.push({ file: path.basename(f), ok: true });
    } catch (e) {
      results.push({ file: path.basename(f), ok: false, error: String(e.message).slice(0, 300) });
    }
  }
  return results;
}



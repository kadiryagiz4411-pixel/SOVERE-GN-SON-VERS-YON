// READ-ONLY extraction of the Production SCHEMA (no row data) for a local rehearsal replica.
//   node prod-replica-extract.mjs <project-ref> <out-dir>
// Every statement is sent with `supabase db query --remote=<ref> --read-only` (a read-only transaction on the server).
// Only catalog metadata is read: tables, columns, constraints, indexes, functions, triggers, policies, grants, views, types.
// No table contents. The output directory is a scratch location and must not be committed.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ref = process.argv[2];
const out = process.argv[3];
if (!ref || !out) { console.error('usage: node prod-replica-extract.mjs <project-ref> <out-dir>'); process.exit(2); }
if (!/^[a-z0-9]{20}$/.test(ref)) { console.error('invalid project ref'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });

const NOT_EXT = `NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')`;
const QUERIES = {
  extensions: `select extname, extversion from pg_extension order by 1`,
  tables: `select c.oid::int as oid, n.nspname as schema, c.relname as name, c.relkind, c.relrowsecurity as rls, c.relforcerowsecurity as force_rls,
                  coalesce(c.reloptions::text,'') as reloptions, c.relacl::text as acl, pg_get_userbyid(c.relowner) as owner
           from pg_class c join pg_namespace n on n.oid=c.relnamespace
           where n.nspname='public' and c.relkind in ('r','p','v','m','S')
           order by c.relname`,
  columns: `select c.relname as tbl, a.attnum, a.attname, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull as notnull,
                   pg_get_expr(d.adbin, d.adrelid) as dflt, a.attidentity as identity, a.attgenerated as generated
            from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
            left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
            where n.nspname='public' and c.relkind in ('r','p') and a.attnum>0 and not a.attisdropped
            order by c.relname, a.attnum`,
  constraints: `select c.relname as tbl, k.conname, k.contype, pg_get_constraintdef(k.oid) as def, k.convalidated
                from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
                where n.nspname='public' order by c.relname, case k.contype when 'p' then 0 when 'u' then 1 when 'c' then 2 else 3 end, k.conname`,
  indexes: `select tablename as tbl, indexname, indexdef from pg_indexes i
            where schemaname='public' and not exists (select 1 from pg_constraint k join pg_class ic on ic.oid=k.conindid where ic.relname=i.indexname and ic.relnamespace='public'::regnamespace)
            order by 1,2`,
  functions: `select p.proname as name, pg_get_function_identity_arguments(p.oid) as args, p.prokind, pg_get_functiondef(p.oid) as def,
                     p.proacl::text as acl, pg_get_userbyid(p.proowner) as owner, p.prosecdef as secdef
              from pg_proc p join pg_namespace n on n.oid=p.pronamespace
              where n.nspname='public' and p.prokind in ('f','p') and ${NOT_EXT}
              order by p.proname, 2`,
  triggers: `select c.relnamespace::regnamespace::text as schema, c.relname as tbl, t.tgname, pg_get_triggerdef(t.oid) as def, t.tgenabled
             from pg_trigger t join pg_class c on c.oid=t.tgrelid
             where not t.tgisinternal and (c.relnamespace='public'::regnamespace or (c.relnamespace='auth'::regnamespace and c.relname='users'))
             order by 1,2,3`,
  policies: `select schemaname as schema, tablename as tbl, policyname, permissive, roles::text as roles, cmd, qual, with_check
             from pg_policies where schemaname in ('public','storage') order by 1,2,3`,
  views: `select c.relname as name, pg_get_viewdef(c.oid, true) as def, coalesce(c.reloptions::text,'') as reloptions, c.relacl::text as acl
          from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('v','m') order by 1`,
  types: `select t.typname as name, t.typtype, coalesce((select string_agg(e.enumlabel, '|' order by e.enumsortorder) from pg_enum e where e.enumtypid=t.oid),'') as labels
          from pg_type t where t.typnamespace='public'::regnamespace and t.typtype in ('e','d') order by 1`,
  sequences: `select s.relname as name, c.relname as tbl, a.attname as col
              from pg_class s join pg_depend d on d.objid=s.oid and d.deptype in ('a','i') join pg_class c on c.oid=d.refobjid join pg_attribute a on a.attrelid=c.oid and a.attnum=d.refobjsubid
              where s.relkind='S' and s.relnamespace='public'::regnamespace`,
  buckets: `select id, name, public, file_size_limit, allowed_mime_types from storage.buckets order by 1`,
  history: `select version, name from supabase_migrations.schema_migrations order by version`,
  migration_counts: `select count(*)::int as n from supabase_migrations.schema_migrations`,
};

let ok = 0;
for (const [name, sql] of Object.entries(QUERIES)) {
  const f = path.join(os.tmpdir(), `sov-extract-${name}.sql`);
  fs.writeFileSync(f, sql);
  const r = spawnSync('npx', ['--yes', 'supabase', 'db', 'query', `--remote=${ref}`, '--read-only', '--output-format', 'json', '-f', f], { shell: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  fs.rmSync(f, { force: true });
  let rows = null;
  try { rows = JSON.parse(r.stdout).rows; } catch { /* leave null */ }
  if (!rows) { console.log(`FAIL ${name}: ${(r.stderr || r.stdout || '').toString().slice(0, 200).replace(/\s+/g, ' ')}`); continue; }
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(rows));
  console.log(`ok   ${name.padEnd(18)} ${rows.length} rows`);
  ok++;
}
console.log(`${ok}/${Object.keys(QUERIES).length} extracted (catalog metadata only, no table contents)`);

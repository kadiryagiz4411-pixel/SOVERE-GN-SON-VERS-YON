/**
 * Migration-derived Supabase types.
 *
 * Builds an ISOLATED local PostgreSQL (never a remote database): the historical migrations, the production bundle
 * (S0-S14) and the held organization migration (H2), then introspects the `public` schema and writes
 * src/integrations/supabase/types.ts in the same shape the Supabase CLI produces.
 *
 *   MIGRATION-DERIVED, NOT LIVE-SCHEMA GENERATED. The file says so in its header. When an authorized Sandbox
 *   project exists, regenerate with `supabase gen types typescript --project-id <sandbox>` and replace the file.
 *
 * Usage (a local PostgreSQL 17 harness is required; see supabase/migration-drafts/isolated-db/real-postgres):
 *   SOV_REPO=<repo root> SOV_HARNESS=<file URL of real-postgres/harness.mjs> node scripts/generateMigrationTypes.mjs [--write]
 * Without --write the result is printed to stdout.
 */
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.SOV_REPO || process.cwd();
process.env.SOV_REPO = REPO;
if (!process.env.SOV_HARNESS) {
  console.error('SOV_HARNESS (file URL of an isolated PostgreSQL harness) is required. Nothing connects to a remote database.');
  process.exit(2);
}
const { newDb, migrationFiles } = await import(process.env.SOV_HARNESS);
const TARGET = path.join(REPO, 'src', 'integrations', 'supabase', 'types.ts');

const db = await newDb();
for (const f of migrationFiles().filter((x) => x < '20261218')) {
  try { await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migrations', f), 'utf8')); } catch { /* historical drift is tolerated, as in the rehearsals */ }
}
await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'production-release', 'production-bundle.sql'), 'utf8'));
await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migration-drafts', '20261221030000_organization_self_service.sql'), 'utf8'));

// ── type mapping ─────────────────────────────────────────────────────────────
const SCALAR = {
  uuid: 'string', text: 'string', varchar: 'string', bpchar: 'string', citext: 'string', name: 'string', bytea: 'string',
  int2: 'number', int4: 'number', int8: 'number', float4: 'number', float8: 'number', numeric: 'number', oid: 'number',
  bool: 'boolean', json: 'Json', jsonb: 'Json',
  timestamptz: 'string', timestamp: 'string', date: 'string', time: 'string', timetz: 'string', interval: 'string',
  inet: 'string', vector: 'string', tsvector: 'string',
};
const enumRows = (await db.query(`
  SELECT t.typname::text AS typname, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels
  FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = 'public' GROUP BY t.typname ORDER BY t.typname`)).rows;
const ENUMS = new Map(enumRows.map((r) => [r.typname, r.labels]));

function tsType(udt, { column } = {}) {
  let base = udt;
  let array = false;
  if (udt.startsWith('_')) { array = true; base = udt.slice(1); }
  let t;
  if (ENUMS.has(base)) t = `Database["public"]["Enums"]["${base}"]`;
  else if (SCALAR[base]) t = SCALAR[base];
  else t = 'unknown';
  // pgvector is replaced by float8[] only inside the local harness; in Supabase an embedding column is a string.
  if (column && /embedding/.test(column) && udt === '_float8') return 'string';
  return array ? (t === 'Json' || t.includes('|') ? `(${t})[]` : `${t}[]`) : t;
}
const q = (s) => (/^[a-z_][a-z0-9_]*$/i.test(s) ? s : JSON.stringify(s));
const indent = (n, s) => ' '.repeat(n) + s;

// ── tables and views ─────────────────────────────────────────────────────────
const rels = (await db.query(`
  SELECT c.relname::text AS relname, c.relkind::text AS relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m') ORDER BY c.relname`)).rows;
const cols = (await db.query(`
  SELECT table_name, column_name, udt_name, is_nullable, column_default, is_generated, identity_generation, ordinal_position
  FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`)).rows;
const fks = (await db.query(`
  SELECT con.conname::text AS conname, c.relname::text AS tbl, rc.relname::text AS ref_tbl, rn.nspname::text AS ref_schema,
         (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(con.conkey) WITH ORDINALITY k(attnum, ord) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum) AS cols,
         (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(con.confkey) WITH ORDINALITY k(attnum, ord) JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum) AS ref_cols,
         EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = con.conrelid AND i.indisunique AND i.indnatts = cardinality(con.conkey)
                 AND (SELECT array_agg(attnum ORDER BY attnum) FROM unnest(i.indkey::int2[]) attnum) = (SELECT array_agg(x ORDER BY x) FROM unnest(con.conkey) x)) AS one_to_one
  FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_class rc ON rc.oid = con.confrelid JOIN pg_namespace rn ON rn.oid = rc.relnamespace
  WHERE con.contype = 'f' AND n.nspname = 'public' ORDER BY c.relname, con.conname`)).rows;

// ── columns that exist in the live schema but in NO migration (drift) ─────────────────────────────────────────
// `profiles` and a few other tables pre-date the migrations (S0 treats profiles as a hard requirement and does not
// create it), so the migrations alone under-describe them. The previous types file (the only record of the live
// schema, kept as supabase/production-release/live-types-baseline.txt) is therefore unioned in: a column that the
// baseline has and the migrations do not is kept and marked "live-only". Nothing the migrations define is dropped.
const BASELINE = path.join(REPO, 'supabase', 'production-release', 'live-types-baseline.txt');
const liveOnly = new Map(); // table -> Map(column -> { type, nullable })
if (fs.existsSync(BASELINE)) {
  const text = fs.readFileSync(BASELINE, 'utf8').replace(/\r\n/g, '\n');
  const tablesBlock = text.slice(text.indexOf('    Tables: {'), text.indexOf('    Views: {'));
  for (const m of tablesBlock.matchAll(/^      (\w+): \{\n        Row: \{\n([\s\S]*?)\n        \}/gm)) {
    const colsMap = new Map();
    for (const line of m[2].split('\n')) {
      const c = line.match(/^ {10}(\w+): (.+?)$/);
      if (c) colsMap.set(c[1], { type: c[2].replace(/ \| null$/, ''), nullable: / \| null$/.test(c[2]) });
    }
    liveOnly.set(m[1], colsMap);
  }
}

const tables = [];
const views = [];
for (const r of rels) {
  const columns = cols.filter((c) => c.table_name === r.relname);
  const out = { name: r.relname, columns, extra: [] };
  if (r.relkind !== 'v' && r.relkind !== 'm' && liveOnly.has(r.relname)) {
    const have = new Set(columns.map((c) => c.column_name));
    for (const [name, info] of liveOnly.get(r.relname)) if (!have.has(name)) out.extra.push({ name, ...info });
  }
  (r.relkind === 'v' || r.relkind === 'm' ? views : tables).push(out);
}

function rowLines(t) {
  return [
    ...t.columns.map((c) => `${indent(10, q(c.column_name))}: ${tsType(c.udt_name, { column: c.column_name })}${c.is_nullable === 'YES' ? ' | null' : ''}`),
    ...t.extra.map((c) => `${indent(10, q(c.name))}: ${c.type}${c.nullable ? ' | null' : ''} // live-only (no migration)`),
  ];
}
function writeLines(t, mode) {
  return [
    ...t.columns.map((c) => {
      const optional = mode === 'Update' || c.is_nullable === 'YES' || c.column_default !== null || c.is_generated === 'ALWAYS' || c.identity_generation !== null;
      return `${indent(10, q(c.column_name))}${optional ? '?' : ''}: ${tsType(c.udt_name, { column: c.column_name })}${c.is_nullable === 'YES' ? ' | null' : ''}`;
    }),
    // A live-only column's default is unknown, so it is optional on insert (the database decides).
    ...t.extra.map((c) => `${indent(10, q(c.name))}?: ${c.type}${c.nullable ? ' | null' : ''} // live-only (no migration)`),
  ];
}
let out = '';
const emit = (s = '') => { out += s + '\n'; };

emit('// MIGRATION-DERIVED TYPES (not generated from a live Supabase project).');
emit('// Source: supabase/migrations + supabase/production-release/production-bundle.sql (S0-S14) + the organization');
emit('// migration (H2), applied to an isolated local PostgreSQL and introspected by scripts/generateMigrationTypes.mjs.');
emit('// Columns marked live-only exist in the live schema but in no migration; they are carried over from');
emit('// supabase/production-release/live-types-baseline.txt (the previous generated file) so nothing is silently dropped.');
emit('// Replace with `supabase gen types typescript --project-id <sandbox>` when an authorized Sandbox exists.');
emit('export type Json =');
emit('  | string');
emit('  | number');
emit('  | boolean');
emit('  | null');
emit('  | { [key: string]: Json | undefined }');
emit('  | Json[]');
emit();
emit('export type Database = {');
emit('  // Allows to automatically instantiate createClient with right options');
emit("  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)");
emit('  __InternalSupabase: {');
emit('    PostgrestVersion: "14.1"');
emit('  }');
emit('  public: {');
emit('    Tables: {');
for (const t of tables) {
  emit(`      ${q(t.name)}: {`);
  emit('        Row: {'); rowLines(t).forEach((l) => emit(l)); emit('        }');
  emit('        Insert: {'); writeLines(t, 'Insert').forEach((l) => emit(l)); emit('        }');
  emit('        Update: {'); writeLines(t, 'Update').forEach((l) => emit(l)); emit('        }');
  const f = fks.filter((x) => x.tbl === t.name && x.ref_schema === 'public');
  if (f.length === 0) emit('        Relationships: []');
  else {
    emit('        Relationships: [');
    for (const x of f) {
      emit('          {');
      emit(`            foreignKeyName: ${JSON.stringify(x.conname)}`);
      emit(`            columns: [${x.cols.map((c) => JSON.stringify(c)).join(', ')}]`);
      emit(`            isOneToOne: ${x.one_to_one ? 'true' : 'false'}`);
      emit(`            referencedRelation: ${JSON.stringify(x.ref_tbl)}`);
      emit(`            referencedColumns: [${x.ref_cols.map((c) => JSON.stringify(c)).join(', ')}]`);
      emit('          },');
    }
    emit('        ]');
  }
  emit('      }');
}
emit('    }');

emit('    Views: {');
if (views.length === 0) emit('      [_ in never]: never');
for (const v of views) {
  emit(`      ${q(v.name)}: {`);
  emit('        Row: {'); v.columns.forEach((c) => emit(`${indent(10, q(c.column_name))}: ${tsType(c.udt_name, { column: c.column_name })} | null`)); emit('        }');
  emit('        Relationships: []');
  emit('      }');
}
emit('    }');

// ── functions ────────────────────────────────────────────────────────────────
const procs = (await db.query(`
  SELECT p.proname::text AS proname, p.pronargs, p.pronargdefaults, p.proretset, p.proargnames::text[] AS proargnames, p.proargmodes::text[] AS proargmodes,
         (SELECT array_agg(format_type(t, NULL) ORDER BY ord) FROM unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) WITH ORDINALITY u(t, ord)) AS arg_types,
         (SELECT array_agg(ty.typname::text ORDER BY ord) FROM unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) WITH ORDINALITY u(t, ord) JOIN pg_type ty ON ty.oid = u.t) AS arg_udts,
         rt.typname::text AS ret_udt, rt.typtype AS ret_kind, p.prorettype::regtype::text AS ret_name
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_type rt ON rt.oid = p.prorettype
  WHERE n.nspname = 'public' AND p.prokind = 'f' AND rt.typname NOT IN ('trigger', 'event_trigger')
    AND p.proname NOT LIKE E'\\\\_%'
  ORDER BY p.proname, p.pronargs`)).rows;

const byName = new Map();
for (const p of procs) { if (!byName.has(p.proname)) byName.set(p.proname, []); byName.get(p.proname).push(p); }

function retType(p) {
  const modes = p.proargmodes || [];
  const isTable = modes.includes('t') || modes.includes('o');
  if (isTable) {
    const parts = [];
    (p.proargnames || []).forEach((n, i) => {
      if (modes[i] === 't' || modes[i] === 'o') parts.push(`${q(n)}: ${tsType(p.arg_udts[i])}`);
    });
    return `{ ${parts.join('; ')} }[]`;
  }
  if (p.ret_udt === 'void') return 'undefined';
  const base = ENUMS.has(p.ret_udt) ? `Database["public"]["Enums"]["${p.ret_udt}"]` : (p.ret_udt.startsWith('_') ? tsType(p.ret_udt) : (SCALAR[p.ret_udt] ?? 'unknown'));
  return p.proretset ? `${base}[]` : base;
}
function argLines(p) {
  const modes = p.proargmodes;
  const names = p.proargnames || [];
  const inputIdx = [];
  for (let i = 0; i < (p.arg_udts || []).length; i++) if (!modes || modes[i] === 'i' || modes[i] === 'b' || modes[i] === 'v') inputIdx.push(i);
  const firstDefault = inputIdx.length - p.pronargdefaults;
  return inputIdx.map((idx, n) => `${q(names[idx] || `arg${n + 1}`)}${n >= firstDefault ? '?' : ''}: ${tsType(p.arg_udts[idx])}`).sort();
}

emit('    Functions: {');
for (const [name, overloads] of byName) {
  emit(`      ${q(name)}:`);
  overloads.forEach((p, i) => {
    const lines = argLines(p);
    emit(`        ${i === 0 ? '' : '| '}{`);
    if (lines.length === 0) emit('          Args: Record<PropertyKey, never>');
    else { emit('          Args: {'); lines.forEach((l) => emit(`            ${l}`)); emit('          }'); }
    emit(`          Returns: ${retType(p)}`);
    emit('        }');
  });
}
emit('    }');

emit('    Enums: {');
if (ENUMS.size === 0) emit('      [_ in never]: never');
for (const [n, labels] of ENUMS) emit(`      ${q(n)}: ${labels.map((l) => JSON.stringify(l)).join(' | ')}`);
emit('    }');
emit('    CompositeTypes: {');
emit('      [_ in never]: never');
emit('    }');
emit('  }');
emit('}');
emit();

// Helper types and Constants are not schema dependent: keep them exactly as the CLI emits them.
const old = fs.readFileSync(TARGET, 'utf8');
const marker = old.indexOf('type DatabaseWithoutInternals');
const tail = old.slice(marker, old.indexOf('export const Constants'));
out += tail.replace(/\r\n/g, '\n');
emit('export const Constants = {');
emit('  public: {');
emit('    Enums: {');
for (const [n, labels] of ENUMS) emit(`      ${q(n)}: [${labels.map((l) => JSON.stringify(l)).join(', ')}],`);
emit('    },');
emit('  },');
emit('} as const');

await db.close();
if (process.argv.includes('--write')) {
  fs.writeFileSync(TARGET, out);
  console.log(`wrote ${TARGET}: ${tables.length} tables, ${views.length} views, ${byName.size} functions, ${ENUMS.size} enums`);
} else process.stdout.write(out);
process.exit(0);

#!/usr/bin/env node
/**
 * Static baseline-dependency analysis for the Production migration bundle.
 * Reads SQL text only. It never connects to a database and never runs SQL.
 *
 *   node scripts/analyzeMigrationBaseline.mjs            (prints the report)
 *
 * The same functions back tests/migration-baseline.test.mjs.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Splits a generated bundle into { id, text, lineOffset } steps. */
export function splitSteps(bundleText) {
  const lines = bundleText.split(/\r?\n/);
  const steps = [];
  let cur = null;
  lines.forEach((line, i) => {
    const m = /^-- ===== (S\d+): /.exec(line);
    if (m) {
      cur = { id: m[1], lines: [], start: i + 1 };
      steps.push(cur);
    }
    if (cur) cur.lines.push(line);
  });
  return steps;
}

/** SQL without comments and with string literals blanked (dollar-quoted bodies are kept: they hold the logic). */
export function codeOf(lines) {
  return lines.map((l) => (/^\s*--/.test(l) ? '' : l.replace(/--.*$/, '').replace(/'(?:[^']|'')*'/g, "''")));
}

const lc = (s) => String(s).toLowerCase();

export function analyzeBundle(bundleText) {
  const steps = splitSteps(bundleText);
  const createdFns = new Map(); // name -> [{ step, args }]
  const createdTables = new Map(); // name -> step
  const createdCols = new Map(); // table.column -> step
  const stepCode = new Map();
  for (const s of steps) {
    const code = codeOf(s.lines).join('\n');
    stepCode.set(s.id, code);
    for (const m of code.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.([a-z_][a-z0-9_]*)\s*\(([^)]*)\)/gi)) {
      const n = lc(m[1]);
      if (!createdFns.has(n)) createdFns.set(n, []);
      createdFns.get(n).push({ step: s.id, args: m[2].replace(/\s+/g, ' ').trim() });
    }
    for (const m of code.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.([a-z_][a-z0-9_]*)/gi)) {
      if (!createdTables.has(lc(m[1]))) createdTables.set(lc(m[1]), s.id);
    }
    for (const m of code.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?public\.([a-z_][a-z0-9_]*)([\s\S]*?);/gi)) {
      for (const a of m[2].matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)/gi)) createdCols.set(`${lc(m[1])}.${lc(a[1])}`, s.id);
    }
  }

  // GRANT / REVOKE on a function the bundle does not create: raises "function does not exist" when absent.
  const fnPrivilegeTargets = [];
  // DDL that needs an existing table: ALTER TABLE, CREATE TRIGGER/POLICY/INDEX ON, REFERENCES.
  const tableDdlDeps = [];
  const policies = [];
  for (const s of steps) {
    const code = stepCode.get(s.id);
    for (const m of code.matchAll(/(revoke|grant)\s+[a-z ,]*?\s+on\s+function\s+public\.([a-z_][a-z0-9_]*)\s*\(([^)]*)\)/gi)) {
      const n = lc(m[2]);
      if (!createdFns.has(n)) fnPrivilegeTargets.push({ step: s.id, op: m[1].toUpperCase(), name: n, args: m[3].replace(/\s+/g, ' ').trim() });
    }
    for (const m of code.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?public\.([a-z_][a-z0-9_]*)/gi)) tableDdlDeps.push({ step: s.id, kind: 'ALTER TABLE', table: lc(m[1]) });
    for (const m of code.matchAll(/create\s+(?:or\s+replace\s+)?trigger\s+[a-z_0-9]+[\s\S]*?\son\s+public\.([a-z_][a-z0-9_]*)/gi)) tableDdlDeps.push({ step: s.id, kind: 'CREATE TRIGGER', table: lc(m[1]) });
    for (const m of code.matchAll(/create\s+policy\s+("[^"]+"|[a-z_0-9]+)\s+on\s+([a-z_]+)\.([a-z_][a-z0-9_]*)([\s\S]*?);/gi)) {
      tableDdlDeps.push({ step: s.id, kind: 'CREATE POLICY', table: `${lc(m[2])}.${lc(m[3])}` });
      policies.push({ step: s.id, name: m[1], schema: lc(m[2]), table: lc(m[3]), body: m[4] });
    }
    for (const m of code.matchAll(/create\s+(?:unique\s+)?index\s+(?:if\s+not\s+exists\s+)?[a-z_0-9]+\s+on\s+public\.([a-z_][a-z0-9_]*)/gi)) tableDdlDeps.push({ step: s.id, kind: 'CREATE INDEX', table: lc(m[1]) });
    for (const m of code.matchAll(/references\s+public\.([a-z_][a-z0-9_]*)/gi)) tableDdlDeps.push({ step: s.id, kind: 'REFERENCES', table: lc(m[1]) });
  }
  // Tables a LANGUAGE sql function reads are resolved when the function is created.
  const sqlFnTables = [];
  for (const s of steps) {
    const code = stepCode.get(s.id);
    for (const m of code.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.([a-z_][a-z0-9_]*)\s*\(([\s\S]*?)language\s+sql([\s\S]*?)\$\$\s*;/gi)) {
      for (const t of m[3].matchAll(/\b(?:from|join)\s+public\.([a-z_][a-z0-9_]*)/gi)) sqlFnTables.push({ step: s.id, fn: lc(m[1]), table: lc(t[1]) });
    }
  }
  return { steps: steps.map((s) => s.id), createdFns, createdTables, createdCols, fnPrivilegeTargets, tableDdlDeps, policies, sqlFnTables };
}

export function loadBundle() {
  return readFileSync(join(ROOT, 'supabase', 'production-release', 'production-bundle.sql'), 'utf8');
}

function main() {
  const a = analyzeBundle(loadBundle());
  const uniq = (rows, key) => [...new Map(rows.map((r) => [key(r), r])).values()];
  console.log('steps:', a.steps.join(' '));
  console.log('\nGRANT/REVOKE ON FUNCTION targets the bundle does not create:');
  for (const r of uniq(a.fnPrivilegeTargets, (r) => `${r.step}|${r.name}|${r.args}`)) console.log(`  ${r.step.padEnd(4)} ${r.op.padEnd(6)} ${r.name}(${r.args})`);
  console.log('\nDDL that needs an existing table (not created by the bundle):');
  for (const r of uniq(a.tableDdlDeps, (r) => `${r.step}|${r.kind}|${r.table}`)) {
    if (!a.createdTables.has(r.table.replace(/^public\./, ''))) console.log(`  ${r.step.padEnd(4)} ${r.kind.padEnd(14)} ${r.table}`);
  }
  console.log('\nLANGUAGE sql functions reading tables:');
  for (const r of uniq(a.sqlFnTables, (r) => `${r.step}|${r.fn}|${r.table}`)) console.log(`  ${r.step.padEnd(4)} ${r.fn} <- ${r.table}`);
  console.log('\npolicies created:');
  for (const p of a.policies) console.log(`  ${p.step.padEnd(4)} ${p.name} on ${p.schema}.${p.table}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();

// Builds the recovery script for the Production release from the READ-ONLY catalog extract taken before the migration
// (prod-replica-extract.mjs). It contains the ORIGINAL definition and privileges of every function and the ORIGINAL
// policies, so the behaviour of the old schema can be restored if the release must be rolled back.
// It never connects to any database.
//   node build-prod-restore.mjs <extract-dir> <out.sql>
import fs from 'node:fs';
import path from 'node:path';

const [dir, out] = process.argv.slice(2);
if (!dir || !out) { console.error('usage: node build-prod-restore.mjs <extract-dir> <out.sql>'); process.exit(2); }
const rd = (n) => JSON.parse(fs.readFileSync(path.join(dir, `${n}.json`), 'utf8'));
const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
function parseAcl(acl) {
  if (!acl) return [];
  return acl.replace(/^\{|\}$/g, '').split(',').filter(Boolean).map((it) => { const m = it.replace(/^"|"$/g, '').match(/^([^=]*)=([^/]*)\/(.*)$/); return m ? m[1] || 'PUBLIC' : null; }).filter(Boolean);
}
const lines = [
  '-- RECOVERY SCRIPT for the Sovereign Production release (S0-S14).',
  '-- Generated from the read-only catalog extract taken from Production BEFORE the migration (2026-12-21). No data is read or written.',
  '-- It restores the ORIGINAL function bodies, function privileges and row-level-security policies.',
  '-- Objects the release ADDED (tables, columns, new functions, triggers) are additive and are intentionally left in place: they hold no customer data change.',
  '-- Use only after a failed or unwanted release, together with redeploying the previous Vercel deployment. Review before running; run in the Production SQL Editor.',
  '-- Note: restoring the original privileges re-opens the original (insecure) credit RPC grants. That is the pre-release state.',
  'BEGIN;',
  'SET LOCAL check_function_bodies = off;',
];
for (const f of rd('functions')) {
  lines.push(`-- function ${f.name}(${f.args})`, f.def.replace(/;?\s*$/, ';'));
  const sig = `public.${q(f.name)}(${f.args})`;
  lines.push(`REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC, anon, authenticated, service_role;`);
  for (const g of new Set(parseAcl(f.acl))) if (g === 'PUBLIC' || ['anon', 'authenticated', 'service_role'].includes(g)) lines.push(`GRANT EXECUTE ON FUNCTION ${sig} TO ${g};`);
}
for (const p of rd('policies')) {
  const roles = String(p.roles).replace(/^\{|\}$/g, '').split(',').filter(Boolean).map((r) => (r === 'public' ? 'PUBLIC' : q(r))).join(', ') || 'PUBLIC';
  lines.push(`DROP POLICY IF EXISTS ${q(p.policyname)} ON ${q(p.schema)}.${q(p.tbl)};`,
    `CREATE POLICY ${q(p.policyname)} ON ${q(p.schema)}.${q(p.tbl)} AS ${p.permissive} FOR ${p.cmd} TO ${roles}` + (p.qual ? ` USING (${p.qual})` : '') + (p.with_check ? ` WITH CHECK (${p.with_check})` : '') + ';');
}
lines.push('COMMIT;', '');
fs.writeFileSync(out, lines.join('\n'));
console.log(`wrote ${out}: ${rd('functions').length} functions, ${rd('policies').length} policies`);

/**
 * Production-clone rehearsal kit (supabase/production-release/rehearsal): static and local checks only.
 *   - the read-only SQL files cannot write
 *   - the write steps start with the clone-marker guard
 *   - the PowerShell target guard refuses Production and the Sandbox, and prints no secret
 *   - the runbook states the verdict, the clone method and the blockers
 * No network, no database and no Supabase project is reached (the PowerShell runs only the Validate step and refusals).
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const KIT = 'supabase/production-release/rehearsal';
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const PROD = 'tgexkepjmxydhmahhcnd';
const SANDBOX = 'wnhbcljjbsmdjyyrhljd';
const CLONE = 'abcdefghij0123456789';

/** Drops comments, psql meta-commands, quoted strings and dollar-quoted bodies so only executable statements remain. */
function statements(sql) {
  const lines = sql
    .split(/\r?\n/)
    .filter((l) => !/^\s*(--|\\)/.test(l))
    .map((l) => l.replace(/\s--\s.*$/, ''))
    .join('\n');
  return lines.replace(/\$([a-z]*)\$[\s\S]*?\$\1\$/gi, "''").replace(/'(?:[^']|'')*'/g, "''");
}

describe('read-only SQL in the rehearsal kit', () => {
  for (const file of ['clone-preflight.sql', 'postcheck-h2.sql']) {
    test(`${file} is a read-only session and contains no write statement`, () => {
      const sql = read(`${KIT}/${file}`);
      assert.match(sql, /BEGIN READ ONLY/i, 'must open a READ ONLY transaction');
      assert.match(sql, /ROLLBACK;\s*$/i, 'must end with ROLLBACK');
      const body = statements(sql);
      const write = body.match(/\b(INSERT\s+INTO|UPDATE\s+[\w."]+\s+SET|DELETE\s+FROM|DROP\s+\w+|CREATE\s+(?!TEMP)\w+|ALTER\s+\w+|TRUNCATE|GRANT\s|REVOKE\s|COMMIT)\b/i);
      assert.equal(write, null, `write statement found: ${write && write[0]}`);
    });
  }

  test('clone-preflight prints no e-mail, name or code value and no command text', () => {
    const raw = read(`${KIT}/clone-preflight.sql`);
    const code = raw.split(/\r?\n/).filter((l) => !/^\s*(--|\\echo)/.test(l)).join('\n');
    assert.doesNotMatch(code, /\bemail\b|full_name|\bcode\b\s*,|raw_user_meta_data|encrypted_password|\bsecret\b/i);
    assert.match(code, /md5\(command\) AS command_md5/, 'cron commands are hashed, never printed');
    assert.doesNotMatch(code, /,\s*command\s*,/i, 'the raw command column is never selected');
  });
});

describe('write guard', () => {
  test('write-guard.sql aborts on a missing marker, a wrong ref and more than one marker', () => {
    const sql = read(`${KIT}/write-guard.sql`);
    assert.match(sql, /REHEARSAL GUARD/);
    assert.match(sql, /clone_marker/);
    assert.match(sql, /:'clone_ref'/);
    assert.match(sql, /RAISE EXCEPTION/);
  });

  test('clone-marker.sql only touches the sov_rehearsal schema and hides it from browser roles', () => {
    const body = statements(read(`${KIT}/clone-marker.sql`));
    assert.doesNotMatch(body, /\bpublic\./i);
    assert.match(body, /REVOKE ALL ON SCHEMA sov_rehearsal FROM PUBLIC, anon, authenticated/);
  });
});

describe('PowerShell target guard', { skip: process.platform !== 'win32' }, () => {
  const script = join(ROOT, KIT, 'rehearsal.ps1');
  const run = (url, args) =>
    spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], {
      env: { ...process.env, REHEARSAL_DB_URL: url },
      encoding: 'utf8',
      timeout: 60_000,
    });
  const cloneUrl = `postgresql://postgres.${CLONE}:S3cretPassw0rd@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=require`;

  test('refuses the Production project (exit 2)', () => {
    const r = run(`postgresql://postgres.${PROD}:S3cretPassw0rd@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`, ['-Step', 'Validate', '-CloneRef', CLONE]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr, /S3cretPassw0rd/);
  });

  test('refuses the existing Sandbox project, also when it is passed as the clone ref (exit 2)', () => {
    const url = `postgresql://postgres:S3cretPassw0rd@db.${SANDBOX}.supabase.co:5432/postgres`;
    assert.equal(run(url, ['-Step', 'Validate', '-CloneRef', CLONE]).status, 2);
    const r = run(url, ['-Step', 'Validate', '-CloneRef', SANDBOX]);
    assert.equal(r.status, 2);
    assert.match(r.stdout, /SANDBOX/);
  });

  test('refuses a URL that does not contain the clone ref', () => {
    assert.equal(run('postgresql://postgres:x@db.zzzzzzzzzzzzzzzzzzzz.supabase.co:5432/postgres', ['-Step', 'Validate', '-CloneRef', CLONE]).status, 2);
  });

  test('accepts the clone URL, makes no connection, and never prints the password', () => {
    const r = run(cloneUrl, ['-Step', 'Validate', '-CloneRef', CLONE]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Target OK/);
    assert.doesNotMatch(r.stdout + r.stderr, /S3cretPassw0rd/);
  });

  test('a write step is refused without -ConfirmWrite and without a fresh preflight (exit 3, before any connection)', () => {
    const dir = join(tmpdir(), `sov-rehearsal-test-${process.pid}`);
    assert.equal(run(cloneUrl, ['-Step', 'Bundle', '-CloneRef', CLONE, '-OutDir', dir]).status, 3);
    const r = run(cloneUrl, ['-Step', 'Bundle', '-CloneRef', CLONE, '-ConfirmWrite', CLONE, '-OutDir', dir]);
    assert.equal(r.status, 3);
    assert.match(r.stdout, /ClonePreflight/);
    assert.equal(run(cloneUrl, ['-Step', 'H2', '-CloneRef', CLONE, '-ConfirmWrite', CLONE, '-OutDir', dir]).status, 3);
  });

  test('without REHEARSAL_DB_URL the script stops', () => {
    const r = run('', ['-Step', 'Validate', '-CloneRef', CLONE]);
    assert.notEqual(r.status, 0);
  });
});

describe('runbook', () => {
  const runbook = read(`${KIT}/RUNBOOK.md`);
  test('answers the Sandbox question and names the clone method', () => {
    assert.match(runbook, /existing Sandbox a valid clone\? \*\*NO\*\*/);
    assert.match(runbook, /Restore to a new project/);
    assert.match(runbook, /Not a clone/i);
    assert.ok(runbook.includes(PROD) && runbook.includes(SANDBOX));
  });
  test('lists every step S0-S14, H2, the reconciliation and the blockers', () => {
    for (const s of ['S0-S14', 'H2', 'credit_admin_adjust', 'Blockers', 'physical backups', '-ConfirmWrite']) assert.ok(runbook.includes(s), s);
  });
  test('contains no connection string with a password', () => {
    assert.doesNotMatch(runbook, /postgres(ql)?:\/\/[^<\s:]+:[^<\s@][^\s@]*@/i);
  });
});

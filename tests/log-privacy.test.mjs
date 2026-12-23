/**
 * Logs must not carry customer e-mail addresses (B2B security review finding 13). Edge function logs end up in the
 * provider's log storage; browser console logs end up in screenshots and support tickets. Static scan of every
 * single-line console call in the application code.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir, out = []) {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = join(dir, name);
    if (statSync(join(ROOT, rel)).isDirectory()) {
      if (['node_modules', 'dist', '.git'].includes(name)) continue;
      walk(rel, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(rel);
  }
  return out;
}

const EMAIL_IN_LOG = /\$\{[^}]*\bemail\b[^}]*\}|\bemail\s*[:=]\s*\$|\bemail:\s*[A-Za-z_.?]*[eE]mail\b|\b(?:callerEmail|userEmail)\b|\.email\b/i;

describe('no e-mail address is written to a log', () => {
  const files = [...walk('src'), ...walk('server'), ...walk('api'), ...walk('supabase/functions')]
    .filter((f) => !f.includes('integrations'));

  test('no console call interpolates or prints an e-mail address', () => {
    const offenders = [];
    for (const file of files) {
      read(file).split(/\r?\n/).forEach((line, i) => {
        if (/console\.(log|info|warn|error|debug)\(/.test(line) && EMAIL_IN_LOG.test(line)) offenders.push(`${file}:${i + 1}`);
      });
    }
    assert.deepEqual(offenders, []);
  });

  test('the three edge functions that used to log addresses now log events only', () => {
    assert.match(read('supabase/functions/notify-new-user/index.ts'), /\[notify-new-user\] new sign-up received/);
    assert.match(read('supabase/functions/user-sync/index.ts'), /\[user-sync\] event=\$\{event\} tags=/);
    assert.match(read('supabase/functions/email-webhook/index.ts'), /\[email-webhook\] event=\$\{event\} tag=/);
    for (const f of ['notify-new-user', 'user-sync', 'email-webhook']) {
      assert.doesNotMatch(read(`supabase/functions/${f}/index.ts`), /\[NEW USER\]|Successfully synced \$\{email\}/);
    }
  });
});

function read(rel) { return readFileSync(join(ROOT, rel), 'utf8'); }

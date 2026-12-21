/**
 * One credit rule everywhere: remaining_credits -> credits_remaining -> credits_balance.
 * Pure functions and static source checks only. No database, no network.
 *
 * Background: the Production database holds two FREE accounts whose three credit columns disagree (400/400/0 and 400/100/0).
 * Whatever the true entitlement is, every reader must apply the SAME rule, otherwise the dashboard, the browser extension and the
 * Edge Functions show different balances for one account.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonicalMonthlyCredits as browser } from '../src/lib/creditAccounting.ts';
import { canonicalMonthlyCredits as server } from '../server/_lib/creditBalance.ts';
import { canonicalMonthlyCredits as edge } from '../supabase/functions/_shared/creditAlias.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const CASES = [
  // [remaining_credits, credits_remaining, credits_balance, expected, label]
  [400, 400, 0, 400, 'Production profile 1'],
  [400, 100, 0, 400, 'Production profile 2: remaining_credits wins, the stale alias is not used'],
  [100, 400, 0, 100, 'the rule is positional, not "largest wins"'],
  [0, 100, 100, 0, 'a stored 0 is a real balance and is not hidden by a stale alias'],
  [null, 100, 0, 100, 'NULL remaining_credits falls back to credits_remaining'],
  [undefined, undefined, 50, 50, 'only credits_balance present'],
  [null, null, null, 0, 'nothing stored is 0, never NaN'],
  ['', '', 70, 70, 'empty strings are missing, not zero'],
  ['abc', 'NaN', 30, 30, 'non-numeric values are missing'],
  [-5, 100, 100, 0, 'a negative stored value is never a negative balance'],
  ['400', 100, 0, 400, 'numeric strings from the REST API are numbers'],
  [Infinity, 100, 0, 100, 'a non-finite value is missing'],
];

describe('the browser, the server (extension) and the Edge Functions use one rule', () => {
  for (const [r, c, b, expected, label] of CASES) {
    test(label, () => {
      const row = { remaining_credits: r, credits_remaining: c, credits_balance: b };
      assert.equal(browser(row), expected, 'browser');
      assert.equal(server(row), expected, 'server / extension');
      assert.equal(edge(row), expected, 'edge functions');
    });
  }
  test('a missing row is 0 in every implementation', () => {
    for (const fn of [browser, server, edge]) {
      assert.equal(fn(null), 0);
      assert.equal(fn(undefined), 0);
      assert.equal(fn({}), 0);
    }
  });
  test('Single Pass is never folded into the monthly balance', () => {
    const row = { remaining_credits: 10, credits_remaining: 10, credits_balance: 10, single_pass_credits: 5 };
    for (const fn of [browser, server, edge]) assert.equal(fn(row), 10);
  });
});

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', '.git'].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(name) && !/\.d\.ts$|types\.ts$/.test(name)) out.push(p);
  }
  return out;
}

describe('no reader prefers a stale alias', () => {
  const files = ['src', 'server', 'api', join('supabase', 'functions')]
    .flatMap((d) => walk(join(ROOT, d)))
    .map((p) => relative(ROOT, p).replace(/\\/g, '/'));

  test('credits_remaining or credits_balance is never put in front of remaining_credits in a ?? / || chain', () => {
    const offenders = [];
    for (const f of files) {
      const lines = read(f).split(/\r?\n/);
      lines.forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (/\b(credits_remaining|credits_balance)\b[^;\n]{0,60}(\?\?|\|\|)[^;\n]{0,60}\bremaining_credits\b/.test(line)) offenders.push(`${f}:${i + 1}: ${line.trim().slice(0, 140)}`);
      });
    }
    assert.deepEqual(offenders, [], `readers with the wrong order:\n${offenders.join('\n')}`);
  });

  test('the extension endpoint and scan-jobs use the shared canonical function', () => {
    const me = read('server/extension/me.ts');
    assert.match(me, /canonicalMonthlyCredits\(profile\)/);
    assert.doesNotMatch(me, /profile\.credits_remaining\s*\?\?/);
    const scan = read('supabase/functions/scan-jobs/index.ts');
    assert.match(scan, /canonicalMonthlyCredits\(profile\)/);
    assert.doesNotMatch(scan, /credits_balance\s*\|\|\s*profile\.remaining_credits/);
    for (const f of ['supabase/functions/_shared/actionCredits.ts', 'supabase/functions/manage-subscription/index.ts']) {
      assert.match(read(f), /canonicalMonthlyCredits/, f);
    }
  });

  test('the browser extension only displays the number the server computed', () => {
    const bg = read('public/extension/background.js');
    assert.doesNotMatch(bg, /credits_remaining|credits_balance|remaining_credits/);
    assert.match(bg, /data\.remainingCredits/);
  });
});

describe('the three implementations stay textually identical', () => {
  const body = (src) => src.slice(src.indexOf('function finiteNumber')).replace(/"/g, "'").replace(/\s+/g, ' ').replace(/:\s*(unknown|number \| null|number)\b/g, '').trim();
  test('server and edge copies share one function body', () => {
    const s = body(read('server/_lib/creditBalance.ts'));
    const e = body(read('supabase/functions/_shared/creditAlias.ts'));
    assert.equal(s, e);
  });
});

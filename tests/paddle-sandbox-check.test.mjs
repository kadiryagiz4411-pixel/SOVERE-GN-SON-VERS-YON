import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { EXPECTED_PRICES, REQUIRED_EVENTS, refuseUnlessSandboxKey } from '../scripts/checkPaddleSandbox.mjs';
import { PLAN_PRICES_CENTS } from '../server/_lib/money.ts';

test('the Sandbox check expects exactly the prices the code charges', () => {
  const byLabel = Object.fromEntries(EXPECTED_PRICES.map(([label, , cents]) => [label, cents]));
  assert.equal(byLabel['Standard monthly'], PLAN_PRICES_CENTS.standard.monthly);
  assert.equal(byLabel['Standard annual'], PLAN_PRICES_CENTS.standard.annual);
  assert.equal(byLabel['Pro monthly'], PLAN_PRICES_CENTS.pro.monthly);
  assert.equal(byLabel['Pro annual'], PLAN_PRICES_CENTS.pro.annual);
  assert.equal(byLabel['Elite monthly'], PLAN_PRICES_CENTS.elite.monthly);
  assert.equal(byLabel['Elite annual'], PLAN_PRICES_CENTS.elite.annual);
  assert.equal(byLabel['Agency monthly'], PLAN_PRICES_CENTS.enterprise.monthly);
  assert.equal(byLabel['Agency annual'], PLAN_PRICES_CENTS.enterprise.annual);
  assert.equal(byLabel['Single Pass'], PLAN_PRICES_CENTS.single_pass.oneTime);
  assert.equal(EXPECTED_PRICES.length, 9);
});

test('the Sandbox check refuses live and unknown keys before any request', () => {
  assert.match(refuseUnlessSandboxKey('pdl_live_abc'), /LIVE key/);
  assert.match(refuseUnlessSandboxKey('abc'), /not a Sandbox key/);
  assert.match(refuseUnlessSandboxKey(''), /not set/);
  assert.equal(refuseUnlessSandboxKey('pdl_sdbx_abc'), null);
  const run = spawnSync(process.execPath, ['scripts/checkPaddleSandbox.mjs'], {
    env: { PATH: process.env.PATH, PADDLE_API_KEY: 'pdl_live_not_a_real_key' },
    encoding: 'utf8',
  });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /LIVE key/);
  assert.doesNotMatch(run.stdout + run.stderr, /pdl_live_not_a_real_key/);
});

test('every event the webhook handles is in the required subscription list; the script is read-only', () => {
  const webhook = readFileSync('server/billing/webhook.ts', 'utf8');
  for (const event of ['transaction.paid', 'transaction.completed', 'transaction.payment_failed', 'adjustment.created', 'adjustment.updated', 'customer.created', 'customer.updated']) {
    assert.ok(webhook.includes(event), `${event} handled by the webhook`);
    assert.ok(REQUIRED_EVENTS.includes(event), `${event} required by the check`);
  }
  assert.ok(webhook.includes("type.startsWith('subscription.')"));
  const script = readFileSync('scripts/checkPaddleSandbox.mjs', 'utf8');
  assert.doesNotMatch(script, /method:\s*['"](POST|PUT|PATCH|DELETE)['"]/i);
  assert.doesNotMatch(script, /console\.(log|error)\([^)]*(process\.env\.PADDLE_API_KEY|\bkey\b\s*[,)])/);
});

/**
 * Regression checks for the pre-commit corrections: share-link expiry compatibility, the multi-job page wording,
 * and the Paddle domain / deletion statements that must stay accurate.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const links = await import('../src/lib/sharing/shareLinks.ts');

describe('share-link expiry compatibility', () => {
  test('a missing expires_at column is recognized, and an unrelated error is not', () => {
    assert.equal(links.isMissingShareExpiryColumn({ code: '42703', message: 'column share_links.expires_at does not exist' }), true);
    assert.equal(links.isMissingShareExpiryColumn({ message: "Could not find the 'expires_at' column of 'share_links' in the schema cache" }), true);
    assert.equal(links.isMissingShareExpiryColumn({ message: 'permission denied for table share_links' }), false);
    assert.equal(links.isMissingShareExpiryColumn(null), false);
  });

  test('the Production bundle share_links table has no expires_at, and the proposal adds it', () => {
    const bundle = read('supabase/production-release/production-bundle.sql');
    const start = bundle.indexOf('CREATE TABLE IF NOT EXISTS public.share_links');
    const table = bundle.slice(start, bundle.indexOf(');', start));
    assert.doesNotMatch(table, /expires_at/);
    assert.match(read('supabase/proposals/20261222010000_share_link_security.sql'), /ADD COLUMN IF NOT EXISTS[\s\S]*expires_at/);
  });

  test('a requested expiry is written only when asked, and a missing column does not surface as a database error', () => {
    const src = read('src/lib/sharing/shareLinks.ts');
    assert.doesNotMatch(src, /from\('share_links'\)\s*\.select/);
    assert.match(src, /isMissingShareExpiryColumn/);
    assert.match(src, /The link was not created/);
    assert.match(src, /expiresAt \? \{ \.\.\.row, expires_at: expiresAt \} : row/);
    assert.doesNotMatch(src, /\.\.\.\(expiresAt \? \{ expires_at: expiresAt \} : \{\}\)/);
  });

  test('the current share button does not request an expiry, so the Production insert stays on existing columns', () => {
    const page = read('src/pages/EvaluatorModule.tsx');
    assert.match(page, /createShareLink\(\{/);
    assert.doesNotMatch(page, /expiresInDays/);
  });
});

describe('multi-job page wording', () => {
  test('the page does not claim to rank win probability, people, or a hiring decision', () => {
    const page = read('src/pages/ProposalEngineModule.tsx');
    assert.doesNotMatch(page, /ranks win probability|Ranked opportunities|jobs ranked|sharper ranking/i);
    assert.match(page, /does not rank people/);
    assert.doesNotMatch(page, /hiring recommendation|shortlist|recommend a candidate/i);
  });
});

describe('Paddle domain and deletion statements', () => {
  test('domain docs point at revision 5 and record Failed without claiming approval', () => {
    const report = read('docs/PADDLE_DOMAIN_APPROVAL_REPORT.md');
    const pack = read('docs/PADDLE_REVIEW_PACKAGE.md');
    assert.match(report, /revision 5/);
    assert.doesNotMatch(report, /revision 3/);
    assert.match(report, /Current approval status: \*\*Failed\*\*/);
    assert.match(report, /Nothing in this document claims approval/);
    assert.match(pack, /Current domain approval status: \*\*Failed\*\*/);
    assert.doesNotMatch(pack, /domain approval status: \*\*Approved\*\*|domain is approved/i);
  });

  test('the review package no longer says deletion does not exist', () => {
    const pack = read('docs/PADDLE_REVIEW_PACKAGE.md');
    assert.doesNotMatch(pack, /no deletion exists/);
    assert.match(pack, /documentDeletion\.ts/);
    assert.match(pack, /organization owner or HR manager can delete one document/);
  });
});

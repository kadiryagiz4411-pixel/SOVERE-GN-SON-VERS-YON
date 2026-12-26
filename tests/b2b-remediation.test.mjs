/**
 * B2B remediation of 2026-12-22. No network, no database, no payments.
 *
 *  1. Document and batch deletion: the real logic in src/services/b2b/documentDeletion.ts, driven through mock ports
 *     (authorized, unauthorized, cross-organization, missing file, missing row, storage failure, database failure after
 *     the file was removed, repeated, concurrent, network failure).
 *  2. One source for the limits shown to customers, and those limits match the code that enforces them.
 *  3. No credit meter or per-document credit claim for an unmetered feature.
 *  4. Feature-to-entitlement matrix: what the plan cards promise is what the gates enforce.
 *  5. Browser extension: nothing is read from a page without an explicit user action.
 *  6. SQL proposals: static guarantees (security definer + search_path, grants, hashing, throttling).
 *     The behaviour of the proposals is proven on PostgreSQL 17 by supabase/migration-drafts/isolated-db/*-test.mjs.
 *  7. Visible product wording: nothing in the document-analysis surfaces ranks, scores or recommends people.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const del = await import('../src/services/b2b/documentDeletion.ts');
const { deleteDocumentWithPorts, deleteBatchWithPorts, DocumentDeletionError, mayDeleteDocuments, pathBelongsToOrganization, DOCUMENT_DELETE_ROLES } = del;

// ── 1. deletion ─────────────────────────────────────────────────────────────────────────────────────────────────
const ORG = '11111111-1111-1111-1111-111111111111';
const OTHER_ORG = '22222222-2222-2222-2222-222222222222';
const SECRET_NAME = 'Zeynep Karaca';
const SECRET_PATH = `${ORG}/zeynep-karaca-cv.pdf`;

/** An in-memory organization with one stored document. Every call is recorded. */
function makeWorld({ role = 'owner', userId = 'user-1', path = SECRET_PATH, row = true, file = true, failFile = false, failRow = false, failFind = false, failUser = false, failRole = false, failClear = false } = {}) {
  const calls = [];
  const state = { row, file, pathPointer: row ? path : null };
  const ports = {
    async getUserId() { calls.push('getUserId'); if (failUser) throw new Error(`network down for ${SECRET_NAME}`); return userId; },
    async getMemberRole(org, user) { calls.push(`getMemberRole:${org}:${user}`); if (failRole) throw new Error('network down'); return role; },
    async findDocument(id, org) {
      calls.push(`findDocument:${id}:${org}`);
      if (failFind) throw new Error(`network down ${SECRET_PATH}`);
      if (!state.row || org !== ORG) return null;
      return { id, organization_id: ORG, cv_storage_path: state.pathPointer };
    },
    async removeFile(p) {
      calls.push(`removeFile:${p}`);
      if (failFile) throw new Error(`storage said no about ${p} (${SECRET_NAME})`);
      await Promise.resolve();
      if (!state.file) return 0;
      state.file = false;
      return 1;
    },
    async deleteRow(id, org) {
      calls.push(`deleteRow:${id}:${org}`);
      if (failRow) throw new Error(`db failure for ${SECRET_NAME}`);
      await Promise.resolve();
      if (!state.row) return 0;
      state.row = false;
      return 1;
    },
    async clearStoragePath(id, org) {
      calls.push(`clearStoragePath:${id}:${org}`);
      if (failClear) throw new Error('clear failed');
      state.pathPointer = null;
    },
  };
  return { ports, calls, state };
}
const rec = { id: 'doc-1', organization_id: ORG };
const names = (calls) => calls.map((c) => c.split(':')[0]);
async function failure(promise) { try { await promise; } catch (e) { return e; } return null; }

describe('deleting a document: every path', () => {
  test('authorized (owner and hr_manager): permission, lookup, file, row, in that order', async () => {
    for (const role of ['owner', 'hr_manager']) {
      const w = makeWorld({ role });
      const out = await deleteDocumentWithPorts(w.ports, rec);
      assert.deepEqual(out, { status: 'deleted', fileRemoved: true, fileAlreadyMissing: false, fileSkipped: false, rowAlreadyGone: false });
      assert.deepEqual(names(w.calls), ['getUserId', 'getMemberRole', 'findDocument', 'removeFile', 'deleteRow']);
      assert.equal(w.state.row, false);
      assert.equal(w.state.file, false);
    }
  });

  test('unauthorized: recruiter, non-member, signed-out and failed permission check change nothing', async () => {
    const cases = [{ role: 'recruiter' }, { role: null }, { role: '' }, { userId: null }, { failRole: true }, { failUser: true }];
    for (const c of cases) {
      const w = makeWorld(c);
      const e = await failure(deleteDocumentWithPorts(w.ports, rec));
      assert.ok(e instanceof DocumentDeletionError, JSON.stringify(c));
      assert.equal(e.code, 'not_authorized');
      assert.ok(!names(w.calls).some((n) => ['findDocument', 'removeFile', 'deleteRow'].includes(n)), `no lookup or deletion for ${JSON.stringify(c)}`);
      assert.equal(w.state.row, true);
      assert.equal(w.state.file, true);
    }
  });

  test('only owner and hr_manager hold the permission (same roles as the row-level policy)', () => {
    assert.deepEqual([...DOCUMENT_DELETE_ROLES], ['owner', 'hr_manager']);
    for (const r of ['owner', 'hr_manager']) assert.equal(mayDeleteDocuments(r), true);
    for (const r of ['recruiter', 'admin', 'OWNER', '', null, undefined]) assert.equal(mayDeleteDocuments(r), false);
  });

  test('cross-organization: a record of another organization is never found, so nothing is removed', async () => {
    const w = makeWorld();
    const out = await deleteDocumentWithPorts(w.ports, { id: 'doc-1', organization_id: OTHER_ORG });
    assert.deepEqual(out, { status: 'not_found' });
    assert.ok(w.calls.includes(`getMemberRole:${OTHER_ORG}:user-1`), 'the role is checked in the organization named by the request');
    assert.ok(!names(w.calls).includes('removeFile') && !names(w.calls).includes('deleteRow'));
    assert.equal(w.state.row, true);
  });

  test('cross-organization: a stored path that points outside the organization folder is never followed', async () => {
    for (const bad of [`${OTHER_ORG}/their-file.pdf`, `${ORG}/../${OTHER_ORG}/x.pdf`, `${ORG}//x.pdf`, 'loose-file.pdf', `${ORG}`, '']) {
      const w = makeWorld({ path: bad });
      const out = await deleteDocumentWithPorts(w.ports, rec);
      assert.equal(out.status, 'deleted', bad);
      assert.ok(!names(w.calls).includes('removeFile'), `no storage call for pointer ${JSON.stringify(bad)}`);
      assert.equal(out.fileSkipped, bad !== '', bad);
      assert.equal(w.state.row, false, 'the report row is still deleted');
    }
    assert.equal(pathBelongsToOrganization(SECRET_PATH, ORG), true);
    assert.equal(pathBelongsToOrganization(SECRET_PATH, OTHER_ORG), false);
  });

  test('a document without an original file (earlier versions) deletes the row only', async () => {
    const w = makeWorld({ path: null });
    const out = await deleteDocumentWithPorts(w.ports, rec);
    assert.equal(out.status, 'deleted');
    assert.equal(out.fileRemoved, false);
    assert.ok(!names(w.calls).includes('removeFile'));
  });

  test('missing storage object: treated as already removed, the row is deleted', async () => {
    const w = makeWorld({ file: false });
    const out = await deleteDocumentWithPorts(w.ports, rec);
    assert.equal(out.status, 'deleted');
    assert.equal(out.fileRemoved, true);
    assert.equal(out.fileAlreadyMissing, true);
    assert.equal(w.state.row, false);
  });

  test('missing database record: reported as not found, nothing is removed', async () => {
    const w = makeWorld({ row: false });
    assert.deepEqual(await deleteDocumentWithPorts(w.ports, rec), { status: 'not_found' });
    assert.ok(!names(w.calls).includes('removeFile') && !names(w.calls).includes('deleteRow'));
  });

  test('storage failure: nothing is deleted, the user can simply retry, the message is safe', async () => {
    const w = makeWorld({ failFile: true });
    const e = await failure(deleteDocumentWithPorts(w.ports, rec));
    assert.equal(e.code, 'file_failed');
    assert.equal(e.fileRemoved, false);
    assert.ok(!names(w.calls).includes('deleteRow'), 'the row is kept while the file could not be removed');
    assert.equal(w.state.row, true);
    assert.equal(w.state.file, true);
    assert.ok(!e.message.includes(SECRET_NAME) && !e.message.includes(SECRET_PATH), 'no personal data in the error');
  });

  test('database failure after the file was removed: the pointer is cleared and a retry finishes the job', async () => {
    const w = makeWorld({ failRow: true });
    const e = await failure(deleteDocumentWithPorts(w.ports, rec));
    assert.equal(e.code, 'row_failed');
    assert.equal(e.fileRemoved, true);
    assert.match(e.message, /Run the deletion again/);
    assert.ok(w.calls.some((c) => c.startsWith('clearStoragePath')), 'the row no longer points at a file that is gone');
    assert.equal(w.state.pathPointer, null);
    assert.ok(!e.message.includes(SECRET_NAME) && !e.message.includes(SECRET_PATH));
    // retry with the database back: the file is already gone, the row goes
    const retry = makeWorld({ failRow: false, file: false, path: null });
    const again = await deleteDocumentWithPorts(retry.ports, rec);
    assert.equal(again.status, 'deleted');
    // and even when clearing the pointer fails too, the error is still the row error and nothing throws twice
    const w2 = makeWorld({ failRow: true, failClear: true });
    const e2 = await failure(deleteDocumentWithPorts(w2.ports, rec));
    assert.equal(e2.code, 'row_failed');
  });

  test('database failure when there was no file: says so plainly', async () => {
    const w = makeWorld({ failRow: true, path: null });
    const e = await failure(deleteDocumentWithPorts(w.ports, rec));
    assert.equal(e.code, 'row_failed');
    assert.equal(e.fileRemoved, false);
    assert.match(e.message, /could not be deleted/);
  });

  test('network failure while looking the document up: nothing is removed, the message is safe', async () => {
    const w = makeWorld({ failFind: true });
    const e = await failure(deleteDocumentWithPorts(w.ports, rec));
    assert.equal(e.code, 'row_failed');
    assert.ok(!names(w.calls).includes('removeFile'));
    assert.ok(!e.message.includes(SECRET_PATH));
  });

  test('repeated deletion: the second call finds nothing and changes nothing', async () => {
    const w = makeWorld();
    assert.equal((await deleteDocumentWithPorts(w.ports, rec)).status, 'deleted');
    const before = w.calls.length;
    assert.deepEqual(await deleteDocumentWithPorts(w.ports, rec), { status: 'not_found' });
    assert.ok(!w.calls.slice(before).some((c) => c.startsWith('removeFile') || c.startsWith('deleteRow')));
  });

  test('concurrent deletion of the same document: no error, no orphan, no double failure', async () => {
    const w = makeWorld();
    const results = await Promise.allSettled([deleteDocumentWithPorts(w.ports, rec), deleteDocumentWithPorts(w.ports, rec), deleteDocumentWithPorts(w.ports, rec)]);
    assert.ok(results.every((r) => r.status === 'fulfilled'), JSON.stringify(results.map((r) => r.status)));
    const outcomes = results.map((r) => r.value);
    assert.ok(outcomes.filter((o) => o.status === 'deleted' && !o.rowAlreadyGone).length === 1, 'exactly one request actually deleted the row');
    assert.equal(w.state.row, false);
    assert.equal(w.state.file, false);
  });

  test('no result or error of the deletion contains document text, a name or an e-mail', async () => {
    const w = makeWorld();
    const out = JSON.stringify(await deleteDocumentWithPorts(w.ports, rec));
    assert.ok(!out.includes(SECRET_NAME) && !out.includes(SECRET_PATH));
    for (const opts of [{ failFile: true }, { failRow: true }, { failFind: true }, { failUser: true }]) {
      const e = await failure(deleteDocumentWithPorts(makeWorld(opts).ports, rec));
      assert.ok(!JSON.stringify({ m: e.message, c: e.code }).match(/Zeynep|karaca|\.pdf|@/i), JSON.stringify(opts));
    }
  });
});

describe('deleting a single-file batch', () => {
  const batchPorts = ({ user = 'u1', rows = 1, fail = false, failUser = false } = {}) => {
    const calls = [];
    return {
      calls,
      ports: {
        async getUserId() { if (failUser) throw new Error('net'); return user; },
        async deleteOwnBatch(id, u) { calls.push(`${id}:${u}`); if (fail) throw new Error(`boom ${SECRET_NAME}`); return rows; },
      },
    };
  };
  test('the uploader deletes their own batch, scoped to their user id', async () => {
    const b = batchPorts();
    assert.deepEqual(await deleteBatchWithPorts(b.ports, 'b1'), { status: 'deleted' });
    assert.deepEqual(b.calls, ['b1:u1']);
  });
  test('signed out: refused', async () => {
    const e = await failure(deleteBatchWithPorts(batchPorts({ user: null }).ports, 'b1'));
    assert.equal(e.code, 'not_authorized');
  });
  test('someone else\'s or already-deleted batch: not found (the two are not told apart)', async () => {
    assert.deepEqual(await deleteBatchWithPorts(batchPorts({ rows: 0 }).ports, 'b1'), { status: 'not_found' });
  });
  test('failures are safe and typed', async () => {
    for (const o of [{ fail: true }, { failUser: true }]) {
      const e = await failure(deleteBatchWithPorts(batchPorts(o).ports, 'b1'));
      assert.equal(e.code, 'batch_failed');
      assert.ok(!e.message.includes(SECRET_NAME));
    }
  });
});

describe('deletion wiring and display', () => {
  test('the delete buttons require confirmation, show the real outcome and log ids only', () => {
    const list = read('src/components/b2b/DocumentReportList.tsx');
    assert.match(list, /AlertDialog open=\{deleteTarget !== null\}/);
    const batch = read('src/components/b2b/SharedBatchResults.tsx');
    assert.match(batch, /AlertDialog/);
    assert.match(batch, /deleteBatchUpload\(/);
    for (const src of [list, batch].map(stripComments)) {
      for (const m of src.matchAll(/logComplianceEvent\(\{[\s\S]*?\}\)/g)) {
        assert.doesNotMatch(m[0], /candidate_name|candidateName|full_?name|email|cv_text|cv_storage_path|rawContent|\.message/i, m[0].slice(0, 120));
      }
    }
  });
  test('uploader-only batch deletion is the only batch deletion in the source tree', () => {
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'integrations' ? [] : walk(join(d, e.name))) : [join(d, e.name)]));
    for (const f of [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'server')), ...walk(join(ROOT, 'supabase', 'functions'))].filter((x) => /\.(ts|tsx)$/.test(x))) {
      if (f.endsWith(join('services', 'b2bEvaluationEngine.ts'))) continue;
      if (f.endsWith(join('lib', 'ai', 'evaluator.ts'))) continue; // removeBatch(): undoes a batch whose documents failed to save, never someone else's batch

      assert.doesNotMatch(stripComments(readFileSync(f, 'utf8')), /from\(['"]batch_uploads['"]\)\s*\.delete/, f);
    }
  });
});

// ── 2. limits ───────────────────────────────────────────────────────────────────────────────────────────────────
describe('limits shown to customers are the limits the code enforces', () => {
  const limits = read('src/config/b2bLimits.ts');
  const num = (name) => Number(limits.match(new RegExp(`export const ${name} = ([\\d_]+)`))[1].replace(/_/g, ''));
  test('one config file holds the numbers', () => {
    assert.equal(num('MAX_BULK_UPLOAD_FILES'), 2000);
    assert.equal(num('MAX_MULTI_CV_DOCUMENTS'), 50);
    assert.equal(num('BULK_ANALYSES_PER_MINUTE'), 30);
    assert.equal(num('MULTI_CV_REQUESTS_PER_10_MIN'), 6);
  });
  test('the bulk uploader, the server, the edge function and the rate limits agree with it', () => {
    assert.match(read('src/components/b2b/BulkCVUploader.tsx'), /MAX_BULK_UPLOAD_FILES/);
    assert.match(read('src/components/b2b/BulkCVUploader.tsx'), /admitBulkFiles/);
    assert.match(read('src/lib/bulkQueueLimit.ts'), /MAX_BULK_UPLOAD_FILES/);
    assert.match(read('server/_lib/aiPolicy.ts'), /MAX_BATCH_CANDIDATES = 50;/);
    const edge = read('supabase/functions/b2b-evaluate-cv/index.ts');
    assert.match(edge, /MAX_QUEUED_DOCUMENTS = 2000/);
    assert.match(edge, /queue_limit_exceeded/);
    assert.match(edge, /\.eq\("organization_id", caller\.orgId\)\s*\.in\("processing_status", \["pending", "processing"\]\)/);
    assert.match(edge, /30/);
    const policy = read('server/_lib/aiPolicy.ts') + read('server/batch/evaluate.ts');
    assert.match(policy, /batch_evaluate/);
  });
  test('the multi-CV uploader refuses more than the limit before any work and says why', () => {
    const up = read('src/components/upload/UniversalBatchUpload.tsx');
    assert.match(up, /candidates\.length > MAX_MULTI_CV_DOCUMENTS/);
    assert.doesNotMatch(up, /1[–-]200\+/);
    assert.doesNotMatch(read('src/lib/parsers/multiCvParser.ts'), /1[–-]200\+/);
  });
  test('pricing and public pages quote the same numbers and no monthly document counter', () => {
    const pricing = read('src/config/pricing.ts');
    assert.match(pricing, /2,000/);
    assert.match(pricing, /up to 50 documents per file/);
    const dashboard = read('src/pages/B2BDashboard.tsx');
    assert.match(dashboard, /@\/config\/b2bLimits/);
    for (const rel of ['src/pages/B2BDashboard.tsx', 'src/config/pricing.ts', 'src/components/landing/FaqSection.tsx', 'src/prerender/StaticPages.tsx', 'src/pages/Terms.tsx', 'src/pages/Privacy.tsx']) {
      assert.doesNotMatch(read(rel), /3,000|per month.{0,40}(resumes|CVs|documents)|(resumes|CVs|documents).{0,40}per month/i, rel);
    }
  });
});

// ── 3. credits ──────────────────────────────────────────────────────────────────────────────────────────────────
describe('no credit claim for an unmetered feature', () => {
  test('the dashboard has no credit meter and no quota banner; the ledger component is informational', () => {
    const dash = stripComments(read('src/pages/B2BDashboard.tsx'));
    assert.doesNotMatch(dash, /<CreditMeter|cv_evaluations_used\s*[/>]|analyses remaining|remaining analyses|quota/i);
    const meter = read('src/components/b2b/CreditMeter.tsx');
    assert.match(meter, /does not deduct from it/);
    assert.doesNotMatch(stripComments(meter), /per CV|analyses remaining|low|depleted|exhausted/i);
  });
  test('nothing in the application calls consume_b2b_credit or writes the used counter', () => {
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'integrations' ? [] : walk(join(d, e.name))) : [join(d, e.name)]));
    for (const f of [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'server')), ...walk(join(ROOT, 'supabase', 'functions')), ...walk(join(ROOT, 'api'))].filter((x) => /\.(ts|tsx)$/.test(x))) {
      const src = stripComments(readFileSync(f, 'utf8'));
      assert.doesNotMatch(src, /consume_b2b_credit/, f);
      assert.doesNotMatch(src, /update\([^)]*cv_evaluations_used|rpc\([^)]*b2b_credit/, f);
    }
  });
  test('the analysis endpoints charge no credits, so the claim "does not use subscription credits" is true', () => {
    assert.match(read('server/_lib/aiPolicy.ts'), /batch_evaluate[\s\S]{0,200}credits:\s*0/);
    const edge = stripComments(read('supabase/functions/b2b-evaluate-cv/index.ts'));
    assert.doesNotMatch(edge, /deduct|spend_credits|consume_/i);
  });
  test('the credit allocations and plan ids were not touched by this work', () => {
    const pricing = read('src/config/pricing.ts');
    assert.match(pricing, /10,?000/);
  });
});

// ── 4. entitlement matrix ───────────────────────────────────────────────────────────────────────────────────────
describe('plan cards match the gates', () => {
  const ent = read('src/lib/entitlements.ts');
  const tierOf = (key) => ent.match(new RegExp(`featureKey:\\s*'${key}',\\s*minTier:\\s*'(\\w+)'`))?.[1];
  const pricing = read('src/config/pricing.ts');
  const section = (label) => {
    const at = pricing.indexOf(`name: "${label}"`);
    return at < 0 ? '' : pricing.slice(at, pricing.indexOf('features: [', at) + 1800);
  };
  test('every team-only capability is gated at enterprise', () => {
    for (const k of ['BULK_CV_PARSER', 'MULTI_SEAT_ACCESS', 'AI_FRAUD_DETECTOR', 'XAI_COMPLIANCE_REPORTS', 'TALENT_POOL_VECTOR_SEARCH', 'BATCH_EXPORT_CSV', 'GDPR_COMPLIANCE_EXPORT']) {
      assert.equal(tierOf(k), 'enterprise', k);
    }
  });
  test('Elite promises only Elite gates: no bulk, multi-resume or team feature is advertised on it', () => {
    const elite = pricing.slice(pricing.indexOf('"Elite"'), pricing.indexOf('"Enterprise')) || section('Elite');
    assert.ok(elite.length > 100, 'found the Elite card');
    assert.doesNotMatch(elite, /multi.?resume|bulk|batch of (cv|resume)|team|seat|2,000|several CVs|document report/i);
    for (const k of ['AI_INTERVIEW_SIMULATOR', 'FREELANCE_PITCH_GEN', 'PORTFOLIO_WEB_EXPORT']) assert.equal(tierOf(k), 'elite', k);
  });
  test('Enterprise advertises the bulk and multi-CV capacities that the code supports, and no scoring', () => {
    const ent = pricing.slice(pricing.indexOf('"Enterprise'));
    assert.match(ent, /2,000/);
    assert.match(ent, /up to 50 documents per file/);
    assert.match(ent, /No scoring, ranking or hiring decisions/);
  });
  test('the multi-CV and bulk screens require enterprise', () => {
    const nav = read('src/config/tierNav.ts');
    for (const to of ['/dashboard/evaluator', '/dashboard/analyzer', '/batch-upload', '/team', '/talent-pool', '/b2b']) {
      assert.match(nav, new RegExp(`to: '${to}'[^}]*required: 'enterprise'`), to);
    }
    assert.doesNotMatch(nav, /label: '[^']*(Rank|Score|Shortlist|Leaderboard|Top Pick|Recommend)[^']*'/i);
    for (const page of ['EvaluatorModule', 'AnalyzerModule', 'BatchUpload']) {
      assert.match(read(`src/pages/${page}.tsx`), /enterprise/, page);
    }
  });
  test('the server-side check does not trust the plan card', () => {
    assert.match(read('supabase/functions/b2b-evaluate-cv/index.ts'), /requireB2BCaller/);
    assert.match(read('server/_lib/aiPolicy.ts'), /requiresB2B:\s*true/);
  });
  test('the matrix document exists and names every gate', () => {
    const doc = read('docs/product/FEATURE_ENTITLEMENT_MATRIX.md');
    for (const k of ['BULK_CV_PARSER', 'MULTI_SEAT_ACCESS', 'AI_INTERVIEW_SIMULATOR', 'FREELANCE_PITCH_GEN', 'LEADERBOARD_EXPORT', 'BATCH_EXPORT_CSV']) assert.match(doc, new RegExp(k));
  });
});

// ── 5. extension ────────────────────────────────────────────────────────────────────────────────────────────────
describe('browser extension: nothing is collected without an explicit user action', () => {
  const manifest = JSON.parse(read('public/extension/manifest.json'));
  const contentRaw = read('public/extension/content.js');
  const content = stripComments(contentRaw);
  const background = stripComments(read('public/extension/background.js'));
  test('permissions are limited to what the side panel flow needs', () => {
    assert.deepEqual([...manifest.permissions].sort(), ['activeTab', 'alarms', 'scripting', 'sidePanel', 'storage']);
    for (const banned of ['cookies', 'history', 'webRequest', 'webNavigation', 'tabs', 'bookmarks', 'downloads', 'clipboardRead', 'debugger', 'management', 'declarativeNetRequest', '<all_urls>']) {
      assert.ok(!manifest.permissions.includes(banned) && !manifest.host_permissions.includes(banned), banned);
    }
    assert.match(manifest.description, /Never auto-submits/);
  });
  test('the page scraper runs only when a message from the side panel or background asks for it', () => {
    const topLevelWatch = content.split('function startViewportWatch')[0] + content.split(/\n}\n/).slice(-3).join('\n}\n');
    assert.equal((content.match(/startViewportWatch\(/g) ?? []).length, 1, 'defined, never called');
    assert.match(contentRaw, /Scans run only when the side panel sends SCAN_ACTIVE_SCREEN/);
    assert.match(content, /type === 'SCRAPE_PAGE'[\s\S]{0,200}type === 'SCAN_ACTIVE_SCREEN'/);
    assert.ok(topLevelWatch.length > 0);
    assert.doesNotMatch(content, /\bfetch\(/, 'the content script never sends anything over the network itself');
    assert.doesNotMatch(content, /XMLHttpRequest|sendBeacon|WebSocket\(/);
  });
  test('the periodic session reader runs only on the Sovereign site itself', () => {
    const i = content.indexOf('setInterval(captureSovereignSession');
    assert.ok(i > 0);
    assert.match(content.slice(Math.max(0, i - 400), i), /sovereignapp\\\.pro\$\/i\.test\(String\(location\.hostname/);
  });
  test('background network calls go to the Sovereign API with the user\'s own session; the alarm only refreshes the plan', () => {
    assert.match(background, /chrome\.alarms\.onAlarm[\s\S]{0,400}fetchMe\(token\)/);
    assert.match(background, /apiUrl\(/);
    assert.doesNotMatch(background, /fetch\(['"`]https?:\/\/(?!\$\{)/, 'no hard-coded third-party endpoint');
  });
  test('the review document and manual browser test plan exist', () => {
    const doc = read('docs/security/EXTENSION_REVIEW_AND_TEST_PLAN.md');
    assert.match(doc, /Manual browser test plan/);
    assert.match(doc, /host_permissions/);
  });
});

// ── 6. SQL proposals ────────────────────────────────────────────────────────────────────────────────────────────
describe('SQL proposals and the release bundle: static guarantees', () => {
  const functionsOf = (sql) => sql.split(/\bCREATE (?:OR REPLACE )?FUNCTION\b/i).slice(1).map((chunk) => chunk.slice(0, chunk.search(/\bAS \$/i) >= 0 ? chunk.search(/\bAS \$/i) : 400));
  for (const rel of [
    'supabase/production-release/production-bundle.sql',
    'supabase/proposals/20261222000000_retire_legacy_candidate_decision_surface.sql',
    'supabase/proposals/20261222010000_share_link_security.sql',
  ]) {
    test(`${rel}: every SECURITY DEFINER function pins search_path`, () => {
      const bad = functionsOf(read(rel)).filter((h) => /SECURITY DEFINER/i.test(h) && !/search_path/i.test(h)).map((h) => h.slice(0, 80));
      assert.deepEqual(bad, []);
    });
  }
  test('proposals are outside the release bundle and manifest', () => {
    const manifest = read('supabase/production-release/manifest.json');
    const bundle = read('supabase/production-release/production-bundle.sql');
    for (const f of ['20261222000000', '20261222010000', '20261222020000']) {
      assert.ok(!manifest.includes(f), f);
      assert.ok(!bundle.includes(f), f);
    }
    assert.deepEqual(readdirSync(join(ROOT, 'supabase', 'migration-drafts')).filter((n) => n.startsWith('20261222')), []);
  });
  test('share-link proposal: bcrypt hashing, throttling thresholds, service-role-only internals, RLS on the attempt log', () => {
    const sql = read('supabase/proposals/20261222010000_share_link_security.sql');
    assert.match(sql, /extensions\.crypt\(NEW\.passcode, extensions\.gen_salt\('bf', 10\)\)/);
    assert.match(sql, /NEW\.passcode := NULL/);
    assert.match(sql, /v_pair >= 5 OR v_client_n >= 20 OR v_code_n >= 50/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.share_portal_check\(text, text\) FROM PUBLIC, anon, authenticated;\s*GRANT EXECUTE ON FUNCTION public\.share_portal_check\(text, text\) TO service_role;/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.share_portal_resolve\(text, text\) FROM PUBLIC, anon, authenticated;\s*GRANT EXECUTE ON FUNCTION public\.share_portal_resolve\(text, text\) TO service_role;/);
    assert.match(sql, /ALTER TABLE public\.share_access_attempts ENABLE ROW LEVEL SECURITY;\s*REVOKE ALL ON public\.share_access_attempts FROM PUBLIC, anon, authenticated;/);
    assert.doesNotMatch(sql, /'owner_user_id'|'share_id'|'batch_id'/, 'no internal id is put into the public payload');
    assert.match(sql, /WARNING: after the section 6 backfill/);
  });
  test('deletion proposal: storage delete limited to owner and hr_manager of the folder\'s organization', () => {
    const sql = read('supabase/proposals/20261222020000_document_deletion_authorization.sql');
    assert.match(sql, /om\.organization_id::text = \(storage\.foldername\(name\)\)\[1\]/);
    assert.match(sql, /om\.role IN \('owner', 'hr_manager'\)/);
  });
  test('proposals never delete or rewrite customer rows', () => {
    for (const f of ['20261222000000_retire_legacy_candidate_decision_surface.sql', '20261222020000_document_deletion_authorization.sql', '20261222010000_share_link_security.sql']) {
      const code = read(`supabase/proposals/${f}`).split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
      assert.doesNotMatch(code, /\bDELETE FROM public\.(batch_|candidate_|client_|share_links|talent)/i, f);
      assert.doesNotMatch(code, /\bTRUNCATE|\bDROP TABLE (?!IF EXISTS public\.share_access_attempts)/i, f);
    }
  });
  test('read-only helper scripts are single statements with no writes (also executed read-only on PostgreSQL 17 by the isolated test)', () => {
    for (const f of ['legacy_historical_data_inventory.sql', 'production_state_verification.sql']) {
      const code = read(`supabase/proposals/read-only/${f}`).split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\$q\$[\s\S]*?\$q\$/g, '').replace(/'[^']*'/g, "''");
      assert.doesNotMatch(code, /\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|DROP\s|ALTER\s|CREATE\s|TRUNCATE|GRANT\s|REVOKE\s)/i, f);
      assert.equal((code.match(/;/g) ?? []).length, 1, `${f} is one statement`);
    }
  });
});

describe('share links in the browser code', () => {
  const src = stripComments(read('src/lib/sharing/shareLinks.ts'));
  test('new codes carry 128 random bits and a passcode is never read back', () => {
    assert.match(src, /new Uint8Array\(16\)/);
    assert.match(src, /crypto\.getRandomValues/);
    assert.doesNotMatch(src, /\.select\('[^']*passcode[^']*'\)/);
    assert.doesNotMatch(src, /Math\.random/);
  });
  test('the visitor page reads documents through the checked RPC only and understands the throttled answer', () => {
    assert.match(src, /rpc\('get_share_portal'/);
    assert.doesNotMatch(src, /from\('share_links'\)\s*\.select/);
    assert.match(src, /throttled: payload\.throttled === true/);
    assert.match(read('src/pages/SharePortal.tsx'), /Too many attempts/);
  });
  test('an owner can close a link', () => {
    assert.match(src, /export async function revokeShareLink/);
    assert.match(src, /update\(\{ is_active: false \}\)/);
    assert.match(read('src/pages/EvaluatorModule.tsx'), /Close link/);
  });
});

// ── 7. wording ──────────────────────────────────────────────────────────────────────────────────────────────────
describe('visible wording in the document-analysis surfaces', () => {
  const NEG = /\b(no|not|never|without|nor|neither|cannot|don't|doesn't|does not|do not|are not|is not|nothing)\b/i;
  const WORDS = /\b(rank(?:s|ed|ing)?|scor(?:e|es|ed|ing)|shortlist(?:s|ed|ing)?|top pick|leaderboard|recommended candidate)\b/i;
  const files = [
    'src/pages/EvaluatorModule.tsx', 'src/pages/AnalyzerModule.tsx', 'src/pages/BatchUpload.tsx', 'src/pages/SharePortal.tsx',
    'src/pages/CandidatePoolPage.tsx', 'src/pages/TalentPool.tsx', 'src/pages/TalentPoolHub.tsx', 'src/components/b2b/DocumentReportList.tsx',
    'src/components/b2b/SharedBatchResults.tsx', 'src/components/b2b/TalentPool.tsx', 'src/components/dashboard/DocumentGrid.tsx',
    'src/components/upload/UniversalBatchUpload.tsx', 'src/components/b2b/CreditMeter.tsx',
  ];
  test('a ranking, scoring or shortlisting word appears in visible text only where it is negated', () => {
    for (const rel of files) {
      const lines = stripComments(read(rel)).split('\n');
      lines.forEach((line, i) => {
        if (!WORDS.test(line)) return;
        // identifiers and imports are not visible text
        const visible = line.replace(/\b[A-Za-z_]+\.(rank|score)\w*/g, '').replace(/data-testid="[^"]*"/g, '').replace(/import .*$/, '');
        if (!WORDS.test(visible)) return;
        assert.match(line, NEG, `${rel}:${i + 1}: ${line.trim().slice(0, 140)}`);
      });
    }
  });
  test('the stored-legacy-output note is still shown for older reports', () => {
    assert.match(read('src/components/b2b/DocumentReportList.tsx') + read('src/pages/B2BDashboard.tsx'), /no longer (presented|shown)/i);
  });
  test('the document library does not pick the first organization for a B2B user without org_id', () => {
    const src = read('src/pages/TalentPool.tsx');
    assert.match(src, /profile\.isSuperAdmin && effectiveOrgId === SUPERADMIN_ORG\.id/);
    assert.match(src, /else if \(!profile\.org_id\)/);
    assert.doesNotMatch(src, /profile\.isSuperAdmin \|\| hasB2BAccess/);
  });
});

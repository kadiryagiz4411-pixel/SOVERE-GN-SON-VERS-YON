/**
 * B2B risk audit, phase 2. Static source checks plus behavior of the evidence library.
 * No network, no database. The database side of this audit is proven separately on an isolated PostgreSQL 17:
 * supabase/migration-drafts/isolated-db/legacy-surface-retirement-test.mjs.
 *
 * What is proven here:
 *   1. Evidence: statuses (found / partial / none), verified excerpts, rejection of unsupported evidence, no cross-document API.
 *   2. No active route, function or screen ranks, scores, shortlists, approves / rejects or recommends people.
 *   3. The legacy database surface is retired by a reviewed draft (not applied) and is not called by the app.
 *   4. The share link client ignores stored evaluation rows and decisions.
 *   5. The deletion workflow removes the file and the row, checks permission first, and is the only code that deletes.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const lib = await import('../src/lib/b2b/evidenceReport.ts');

const CV = [
  'Ada Lovelace',
  'Senior Engineer, Analytical Engines Ltd, 2015-2022',
  'Skills: TypeScript, PostgreSQL, Terraform',
  'Led a team that migrated services to Kubernetes.',
  'B.Sc. Mathematics, University of London, 2012',
].join('\n');

describe('evidence: statuses, excerpts and rejection of unsupported evidence', () => {
  test('exactly three statuses exist and each is produced from the document text', () => {
    const report = lib.buildTextMatchReport({
      documentText: CV,
      requirements: ['PostgreSQL', 'Kubernetes', 'COBOL'],
      documentLabel: 'Ada',
    });
    const by = Object.fromEntries(report.requirements.map((r) => [r.requirement, r]));
    assert.equal(by.PostgreSQL.status, 'evidence_found');
    assert.equal(by.COBOL.status, 'no_evidence_found');
    assert.deepEqual(by.COBOL.evidence, []);
    assert.ok(['evidence_found', 'partial_evidence'].includes(by.Kubernetes.status));
    for (const r of report.requirements) {
      assert.ok(['evidence_found', 'partial_evidence', 'no_evidence_found'].includes(r.status), r.status);
      for (const e of r.evidence) assert.ok(lib.excerptIsInDocument(e.excerpt, CV), `excerpt is in the document: ${e.excerpt}`);
    }
  });

  test('a multi-word requirement with only some words in the document is partial evidence, never a full match', () => {
    const report = lib.buildTextMatchReport({
      documentText: 'Worked with PostgreSQL for years. No other databases.',
      requirements: ['PostgreSQL and Oracle administration'],
      documentLabel: 'x',
    });
    const r = report.requirements[0];
    assert.notEqual(r.status, 'evidence_found');
    if (r.status === 'partial_evidence') {
      assert.ok(r.evidence.length > 0);
      assert.match(r.note, /\S/, 'a partial result explains itself');
    }
  });

  test('model output with an excerpt that is not in the document is dropped, even when the model sounds sure', () => {
    const raw = {
      name_stated_in_document: 'Ada Lovelace',
      skills: [{ name: 'Terraform', excerpt: 'Skills: TypeScript, PostgreSQL, Terraform' }, { name: 'Rust', excerpt: 'Expert Rust developer' }],
      experience: [{ role: 'CTO', organization: 'Imaginary Corp', period: '2023-2024', excerpt: 'CTO at Imaginary Corp 2023-2024' }],
      qualifications: [{ item: 'PhD Physics', excerpt: 'PhD Physics, MIT' }],
      requirements: [{ requirement: 'Rust', mentions: [{ statement: 'Expert in Rust', excerpt: 'Expert Rust developer' }] }],
      ambiguities: [],
    };
    const report = lib.validateAiExtraction(raw, { documentText: CV, requirements: ['Rust'], documentLabel: 'x' });
    assert.deepEqual(report.skills.map((s) => s.name), ['Terraform']);
    // Entries read directly from the document text may be present; every kept entry must be backed by it.
    for (const entry of [...report.experience, ...report.qualifications, ...report.skills]) {
      assert.ok(lib.excerptIsInDocument(entry.excerpt, CV), `kept entry must be backed by the document: ${entry.excerpt}`);
    }
    assert.equal(report.experience.some((x) => /Imaginary/.test(JSON.stringify(x))), false, 'invented employer is not kept');
    assert.equal(report.qualifications.some((x) => /PhD/.test(JSON.stringify(x))), false, 'invented degree is not kept');
    assert.equal(report.requirements[0].status, 'no_evidence_found');
    assert.doesNotMatch(JSON.stringify(report), /Imaginary|PhD|Expert Rust/);
  });

  test('the library has no function that compares, orders, scores or recommends across documents', () => {
    const names = Object.keys(lib);
    assert.deepEqual(names.filter((n) => /rank|score|shortlist|recommend|verdict|compareDocuments|compareCandidates|similarity|embed/i.test(n)), []);
    // every report builder takes one document
    assert.equal(lib.buildTextMatchReport.length <= 1, true);
  });

  test('two documents of very different quality are reported the same way: no cross-document field exists', () => {
    const strong = lib.buildTextMatchReport({ documentText: CV, requirements: ['PostgreSQL', 'Kubernetes'], documentLabel: 'a' });
    const weak = lib.buildTextMatchReport({ documentText: 'Ada. Looking for work.', requirements: ['PostgreSQL', 'Kubernetes'], documentLabel: 'b' });
    assert.deepEqual(Object.keys(strong).sort(), Object.keys(weak).sort(), 'same shape regardless of content');
    for (const report of [strong, weak]) {
      const flat = JSON.stringify(report);
      assert.doesNotMatch(flat, /"(score|rank|percentile|total|overall|match_score|recommendation|verdict)"/i);
    }
  });
});

describe('no active surface ranks, scores, shortlists, approves, rejects or recommends people', () => {
  test('the API route table has no ranking, talent search, embedding or decision route', () => {
    const api = read('api/index.ts');
    const routes = [...api.matchAll(/'(\/api\/[^']+)'\s*:/g)].map((m) => m[1]);
    assert.ok(routes.length > 15);
    assert.deepEqual(routes.filter((r) => /talent|rank|leaderboard|embed|similar|shortlist|decision|verdict/i.test(r)), []);
  });

  test('the retired edge functions are gone and no source calls the retired database functions', () => {
    const fnDir = join(ROOT, 'supabase', 'functions');
    const names = readdirSync(fnDir);
    // The two retired functions remain only as stubs that answer 410 and do nothing else.
    for (const name of ['b2b-embed-candidate', 'b2b-talent-search']) {
      if (!names.includes(name)) continue;
      const stub = stripComments(read(`supabase/functions/${name}/index.ts`));
      assert.match(stub, /status:\s*410/, name);
      assert.doesNotMatch(stub, /fetch\(|createClient|\.rpc\(|\.from\(|openai/i, name);
    }
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? (e.name === 'node_modules' || e.name === 'integrations' ? [] : walk(join(dir, e.name))) : [join(dir, e.name)]);
    for (const dir of ['src', 'server', 'api', 'supabase/functions']) {
      for (const file of walk(join(ROOT, dir)).filter((f) => /\.(ts|tsx|mjs|js)$/.test(f))) {
        if (/b2b-(talent-search|embed-candidate)/.test(file)) continue; // the 410 stubs name themselves
        const src = stripComments(readFileSync(file, 'utf8')); // comments may say what was retired
        assert.doesNotMatch(src, /search_talent_pool|get_candidates_ranked|submit_client_decision|b2b-talent-search|b2b-embed-candidate/, file);
      }
    }
  });

  test('the only active evaluation endpoints write evidence reports and leave every score column empty', () => {
    const edge = read('supabase/functions/b2b-evaluate-cv/index.ts');
    assert.match(edge, /evidence_report/);
    assert.match(edge, /match_score_percentage:\s*null/);
    assert.match(edge, /confidence_score:\s*null/);
    assert.match(edge, /statistical_metrics:\s*null/);
    assert.doesNotMatch(stripComments(edge), /\bembedding\b|text-embedding|\/v1\/embeddings/i, 'no vector is created or stored');
    const persist = read('src/lib/ai/evaluator.ts');
    assert.match(persist, /No evaluation rows are written/);
    assert.doesNotMatch(stripComments(persist), /from\('batch_evaluations'\)\s*\.insert/);
  });

  test('the report list orders by upload date or name only, and the library search keeps upload order', () => {
    const list = stripComments(read('src/components/b2b/DocumentReportList.tsx'));
    const sorts = [...list.matchAll(/\.sort\(([\s\S]*?)\n\s*\}\);/g)].map((m) => m[1]);
    assert.equal(sorts.length, 1);
    assert.match(sorts[0], /candidate_name\.localeCompare/);
    assert.match(sorts[0], /created_at\.localeCompare/);
    assert.doesNotMatch(sorts[0], /evidence|status|score|length/);
    assert.doesNotMatch(stripComments(read('src/services/b2b/documentSearch.ts')), /\.sort\(/);
  });

  test('no B2B screen derives a percentage, ratio or count-based grade from a report', () => {
    const files = [
      'src/components/b2b/DocumentReportList.tsx', 'src/components/b2b/EvidenceReportView.tsx', 'src/components/b2b/SharedBatchResults.tsx',
      'src/components/b2b/TalentPool.tsx', 'src/components/dashboard/DocumentGrid.tsx', 'src/pages/SharePortal.tsx',
      'src/services/b2b/documentSearch.ts', 'src/utils/b2bExport.ts',
    ].filter((f) => existsSync(join(ROOT, f)));
    for (const file of files) {
      const src = stripComments(read(file));
      assert.doesNotMatch(src, /requirements?\b[^;\n]{0,120}\.(filter|reduce)\([^;\n]{0,160}(\/|\*\s*100)/, `${file}: requirement ratio`);
      assert.doesNotMatch(src, /evidence_found[^;\n]{0,120}\.length\s*\/|Math\.round\([^)]*evidence/i, `${file}: evidence ratio`);
      assert.doesNotMatch(src, /\b(matchPercent|coverage(Pct|Percent)?|fitScore|suitability|overallScore)\b/, `${file}: score-like name`);
    }
  });

  test('the export has no total, grade or rank column', () => {
    const src = read('src/utils/b2bExport.ts');
    const headers = src.match(/EXPORT_HEADERS\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? '';
    assert.ok(headers.length > 0);
    assert.doesNotMatch(headers, /score|rank|total|grade|percent|recommend|verdict|fit/i);
  });

  test('the Agency dashboard and extension flows do not expose a candidate score', () => {
    const edgeParse = read('server/extension/parse-dom.ts');
    const cvBranch = edgeParse.slice(edgeParse.indexOf('Document extraction only.'));
    assert.doesNotMatch(cvBranch.slice(0, 2500), /compatibilityScore|overallScore|match_score|matchScore|\.\.\.matchPayload/);
    assert.match(edgeParse, /A CV page is a document, not a job: there is nothing to score/);
  });
});

describe('the legacy database surface is retired by a reviewed draft, not by hiding screens', () => {
  const draft = () => read('supabase/proposals/20261222000000_retire_legacy_candidate_decision_surface.sql');

  test('the draft revokes the ranked list and the vector search from browser roles', () => {
    const sql = draft();
    assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.get_candidates_ranked\(uuid, uuid\) FROM PUBLIC, anon, authenticated/);
    assert.match(sql, /p\.proname = 'search_talent_pool'/);
    assert.match(sql, /REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated/);
  });

  test('the draft closes the decision function and strips scores, ranks, recommendations and source text from the share payload', () => {
    const sql = draft();
    assert.match(sql, /RAISE EXCEPTION 'DECISIONS_RETIRED/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.submit_client_decision\(text, text, uuid, text, text\) FROM PUBLIC, anon, authenticated/);
    assert.match(sql, /'evaluations', '\[\]'::jsonb/);
    assert.match(sql, /'decisions', '\[\]'::jsonb/);
    assert.match(sql, /jsonb_build_object\('evidence_report', raw_data -> 'evidence_report'\)/);
  });

  test('the draft is additive for data: no table, row or policy is dropped, deleted or rewritten', () => {
    const sql = stripComments(draft().replace(/^--.*$/gm, ''));
    assert.doesNotMatch(sql, /\b(DELETE FROM|TRUNCATE|DROP TABLE|DROP POLICY|ALTER TABLE|UPDATE\s+public\.|INSERT INTO)\b/i);
  });

  test('the share client reads only documents and reports and ignores stored evaluations and decisions', () => {
    const src = stripComments(read('src/lib/sharing/shareLinks.ts'));
    assert.doesNotMatch(src, /payload\.(evaluations|decisions)/);
    assert.doesNotMatch(src, /rpc\(['"](submit_client_decision|get_share_decisions)/);
    assert.match(src, /readStoredReport\(row\.raw_data\)/);
  });

  test('the rehearsal that proves the draft on a database exists and covers the same cases', () => {
    const t = read('supabase/migration-drafts/isolated-db/legacy-surface-retirement-test.mjs');
    for (const needle of ['get_candidates_ranked', 'search_talent_pool', 'submit_client_decision', 'get_share_portal', 'historical rows are untouched']) {
      assert.ok(t.includes(needle), needle);
    }
  });
});

describe('deleting a document removes the original file and the report, and is the only deleting code', () => {
  const engine = () => stripComments(read('src/services/b2bEvaluationEngine.ts'));

  test('the engine wires the tested deletion logic to the signed-in session, scoped to the organization', () => {
    const src = engine();
    assert.match(src, /deleteDocumentWithPorts\(deletionPorts, record\)/);
    assert.match(src, /\.from\("candidate_evaluations"\)\s*\.delete\(\)\s*\.eq\("id", id\)\s*\.eq\("organization_id", organizationId\)\s*\.select\("id"\)/);
    assert.match(src, /\.from\("organization_members"\)\s*\.select\("role"\)\s*\.eq\("organization_id", organizationId\)\s*\.eq\("user_id", userId\)/);
    assert.match(src, /storage\.from\(CV_BUCKET\)\.remove\(\[path\]\)/);
    assert.match(read('src/services/b2b/documentDeletion.ts'), /DOCUMENT_DELETE_ROLES = \["owner", "hr_manager"\]/);
  });

  test('only the roles the existing row-level policy allows can see the button, and a confirmation is required', () => {
    const ui = read('src/components/b2b/DocumentReportList.tsx');
    assert.match(ui, /canDelete && \(record\.processing_status === "completed"/);
    assert.match(ui, /AlertDialog open=\{deleteTarget !== null\}/);
    assert.match(ui, /Delete permanently/);
    assert.match(ui, /action: "delete_document"/);
  });
  test('no other source deletes candidate rows or stored files', () => {
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? (e.name === 'integrations' ? [] : walk(join(dir, e.name))) : [join(dir, e.name)]);
    for (const file of [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'server')), ...walk(join(ROOT, 'supabase', 'functions'))].filter((f) => /\.(ts|tsx)$/.test(f))) {
      if (file.endsWith(join('src', 'services', 'b2bEvaluationEngine.ts')) || file.endsWith(join('src', 'services', 'b2b', 'documentDeletion.ts'))) continue;
      const src = stripComments(readFileSync(file, 'utf8'));
      assert.doesNotMatch(src, /from\(['"]candidate_evaluations['"]\)\s*\.delete/, file);
      assert.doesNotMatch(src, /storage\s*\.from\(['"]organization-cvs['"]\)\s*\.remove/, file);
    }
  });

  test('deletion adds no database change: it relies on policies that already exist in Production', () => {
    const restore = read('supabase/production-release/production-pre-migration-restore.sql');
    assert.match(restore, /CREATE POLICY "HR managers can delete evaluations" ON "public"\."candidate_evaluations"/);
    assert.match(restore, /CREATE POLICY "Org members can delete CVs" ON "storage"\."objects"/);
    assert.match(restore, /om\.role = ANY \(ARRAY\['owner'::text, 'hr_manager'::text\]\)/);
  });
});

/**
 * Paddle compliance, phase 1: public text must match what the code really does.
 * Static source scan. No network, no database, no payments.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

describe('privacy and retention text matches storage behavior', () => {
  test('the bulk upload really stores the original file in the organization-cvs bucket', () => {
    const engine = read('src/services/b2bEvaluationEngine.ts');
    assert.match(engine, /\.from\("organization-cvs"\)\s*\.upload\(/);
    assert.match(engine, /cv_storage_path:\s*params\.cvStoragePath/);
  });

  test('only the document-deletion service removes stored CV files, and only through it', () => {
    for (const file of ['src/services/b2b/documentSearch.ts', 'src/components/b2b/BulkCVUploader.tsx', 'supabase/functions/b2b-evaluate-cv/index.ts']) {
      assert.doesNotMatch(read(file), /storage[\s\S]{0,80}\.remove\(/, file);
    }
    const engine = read('src/services/b2bEvaluationEngine.ts');
    assert.equal((engine.match(/\.remove\(\[/g) ?? []).length, 1, 'exactly one storage removal, wired as the removeFile port');
    assert.match(engine, /export function deleteDocumentRecord/);
    assert.match(engine, /deleteDocumentWithPorts\(deletionPorts/);
  });

  test('retention wording admits the stored files and states who can delete them', () => {
    const legal = read('src/config/legal.ts');
    assert.doesNotMatch(legal, /uploadedDocuments:\s*\n?\s*'files you upload are processed/);
    assert.match(legal, /Enterprise \/ Agency plan the team workspace bulk upload does keep the original file/);
    assert.match(legal, /private storage bucket of your organization/);
    assert.match(legal, /An organization owner or HR manager can delete a document, its original file and its report/);
    assert.doesNotMatch(legal, /no delete button for these files today/);
    assert.match(legal, /the person who uploaded the file deletes the whole batch from the batch results page/);
    assert.doesNotMatch(legal, /there is no self-service delete for these either/);
    assert.match(legal, /first 2,000 characters of the source text/);
  });
  test('the single-file batch path stores what the retention text lists (2,000 characters of source text)', () => {
    const ev = read('src/lib/ai/evaluator.ts');
    assert.match(ev, /rawContent: c\.rawContent\?\.slice\(0, 2000\)/);
    assert.match(ev, /email:\s+c\.email/);
  });

  test('Privacy names file storage beyond profile images, the OpenAI use for team documents and the controller split', () => {
    const p = read('src/pages/Privacy.tsx');
    assert.match(p, /original CV files that Enterprise \/ Agency customers upload/);
    assert.match(p, /text of each uploaded document and the job requirements entered by the customer are sent to OpenAI/);
    assert.match(p, /customer decides why and how they are used/);
    assert.match(p, /A separate data processing agreement is not part of the service today/);
    assert.doesNotMatch(p, /storage for profile images, and serverless/);
  });

  test('retired search vectors are described as still stored', () => {
    assert.match(read('supabase/functions/b2b-embed-candidate/index.ts'), /left in the database untouched/);
    assert.match(read('src/config/legal.ts'), /search vectors for uploaded documents; they are no longer created or read/);
  });
});

describe('support responsibilities are split the same way everywhere', () => {
  const legal = read('src/config/legal.ts');
  test('Paddle\'s required sentence is unchanged and a clarifying statement exists', () => {
    assert.match(legal, /Paddle provides all customer service inquiries and handles returns\./);
    assert.match(legal, /SUPPORT_RESPONSIBILITY_STATEMENT/);
    assert.match(legal, /support for the Sovereign software itself: account access, how features work, bugs and technical problems/);
  });
  test('Terms, Refund, Contact and the prerendered pages show it', () => {
    for (const file of ['src/pages/Terms.tsx', 'src/pages/Refund.tsx', 'src/pages/Contact.tsx', 'src/prerender/StaticPages.tsx', 'src/prerender/StaticChrome.tsx']) {
      assert.match(read(file), /SUPPORT_RESPONSIBILITY_STATEMENT/, file);
    }
  });
  test('the FAQ no longer says Paddle handles all orders and refunds, and uses the single seller source', () => {
    const faq = read('src/components/landing/FaqSection.tsx');
    assert.doesNotMatch(faq, /kadiryagiz4411/);
    assert.match(faq, /Contact page/);
    assert.doesNotMatch(faq, /Orders and refunds are handled by Paddle/);
    assert.match(faq, /We support the Sovereign software itself/);
  });
});

describe('AI use is disclosed in Terms as well as Privacy', () => {
  test('Terms says the content goes to a third-party AI model and separates AI reading from hiring decisions', () => {
    const t = read('src/pages/Terms.tsx');
    assert.match(t, /sent to a third-party AI model \(OpenAI/);
    assert.match(t, /different from an automated hiring decision/);
    assert.doesNotMatch(t, /generated rankings/);
  });
  test('only OpenAI is called by the server routes and the edge functions', () => {
    for (const file of ['server/_lib/complete.ts', 'supabase/functions/b2b-evaluate-cv/index.ts']) {
      assert.match(read(file), /openai/i, file);
      assert.doesNotMatch(read(file), /anthropic|generativelanguage|openrouter/i, file);
    }
  });
});

describe('Agency copy is limited to what the product does', () => {
  const pricing = read('src/config/pricing.ts');
  test('no unverified monthly quota, no inflated command center wording', () => {
    assert.doesNotMatch(pricing, /3,000 resumes|Corporate command center|persistent memory bank/i);
    assert.match(pricing, /Command Center with activity history and a memory bank of notes you write/);
  });
  test('the activity history and the notes bank exist in code', () => {
    assert.match(read('src/pages/CommandCenter.tsx'), /Activity timeline/);
    assert.match(read('src/lib/memory/activityLogger.ts'), /from\('b2b_memory_bank'\)/);
    assert.match(read('src/pages/CommandCenter.tsx'), /fetchMemoryBank\(/);
    assert.doesNotMatch(read('src/lib/ai/proposalEngine.ts'), /api\.openai\.com/);
  });
});

describe('the extension only reads a page on an explicit scan', () => {
  const content = read('public/extension/content.js');
  test('the passive viewport watcher is defined but never started', () => {
    const calls = content.match(/startViewportWatch\(\)/g) ?? [];
    assert.equal(calls.length, 1, 'only the function definition mentions startViewportWatch()');
    assert.match(content, /function startViewportWatch\(\)/);
  });
  test('no code submits forms, clicks apply buttons or sends applications', () => {
    for (const file of ['content.js', 'autofill.js', 'background.js', 'sidepanel.js', 'scraper.js']) {
      const src = read(`public/extension/${file}`);
      assert.doesNotMatch(src, /\.submit\(\)|requestSubmit\(|form\.submit/, file);
    }
  });
  test('the only alarm is the plan status refresh and it carries no page content', () => {
    const bg = read('public/extension/background.js');
    assert.equal((bg.match(/chrome\.alarms\.create\(/g) ?? []).length, 1);
    assert.match(bg, /chrome\.alarms\.create\('sovereign-sync', \{ periodInMinutes: 2 \}\)/);
    assert.match(bg, /fetchMe\(token\)\.then\(\(data\) => persistPlanFromMe\(data\)\)/);
  });
  test('Privacy discloses the account refresh and that forms are never submitted', () => {
    const p = read('src/pages/Privacy.tsx');
    assert.match(p, /asks Sovereign every few minutes for your plan and credit status/);
    assert.match(p, /never submits forms or applications for you/);
  });
});

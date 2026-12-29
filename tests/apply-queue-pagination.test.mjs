import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const page = await import('../src/lib/applyQueuePage.ts');
const intel = await import('../src/lib/opportunityIntel.ts');

function row(id, score, created, extra = {}) {
  return {
    id,
    match_score: score,
    created_at: created,
    status: extra.status || 'pending',
    platform: extra.platform || 'LinkedIn',
    job_url: extra.job_url || `https://jobs.example.test/roles/${id}`,
    job_title: extra.job_title || 'Backend Engineer',
    job_description: extra.job_description || 'Responsibilities: build APIs. Requirements: Node.js.',
    skills_matched: extra.skills_matched || ['Node.js'],
    budget: extra.budget || '',
  };
}

describe('apply queue pagination', () => {
  const tied = [
    row('c', 80, '2026-01-02T00:00:00Z'),
    row('a', 90, '2026-01-01T00:00:00Z'),
    row('b', 90, '2026-01-01T00:00:00Z'),
    row('d', 80, '2026-01-03T00:00:00Z'),
    row('e', 70, '2026-01-04T00:00:00Z'),
  ];

  test('stable order uses match score, created_at, and id', () => {
    assert.deepEqual(
      page.sortApplyQueueRows(tied).map((item) => item.id),
      ['b', 'a', 'd', 'c', 'e'],
    );
  });

  test('the first page stays at 80 rows and later pages append without duplicates', () => {
    const rows = Array.from({ length: 175 }, (_, index) => row(
      `id-${String(index).padStart(3, '0')}`,
      100 - (index % 7),
      `2026-01-01T00:00:${String(index % 60).padStart(2, '0')}Z`,
    ));
    const first = page.selectApplyQueuePage(rows, null);
    assert.equal(first.rows.length, 80);
    assert.equal(first.hasMore, true);

    let loaded = first.rows;
    let cursor = loaded[loaded.length - 1];
    const second = page.selectApplyQueuePage(rows, cursor);
    loaded = page.appendApplyQueuePage(loaded, second.rows);
    assert.equal(second.rows.length, 80);
    assert.equal(loaded.length, 160);
    assert.equal(new Set(loaded.map((item) => item.id)).size, 160);

    const repeated = page.appendApplyQueuePage(loaded, second.rows);
    assert.equal(repeated.length, 160);

    cursor = loaded[loaded.length - 1];
    const third = page.selectApplyQueuePage(rows, cursor);
    loaded = page.appendApplyQueuePage(loaded, third.rows);
    assert.equal(third.rows.length, 15);
    assert.equal(third.hasMore, false);
    assert.equal(loaded.length, 175);
    assert.deepEqual(loaded.map((item) => item.id), page.sortApplyQueueRows(rows).map((item) => item.id));
  });

  test('tied scores and timestamps do not skip or repeat rows across pages', () => {
    const rows = Array.from({ length: 6 }, (_, index) => row(`tie-${index}`, 50, '2026-02-01T00:00:00Z'));
    const first = page.selectApplyQueuePage(rows, null, 3);
    const second = page.selectApplyQueuePage(rows, first.rows[first.rows.length - 1], 3);
    const loaded = page.appendApplyQueuePage(first.rows, second.rows);
    assert.deepEqual(first.rows.map((item) => item.id), ['tie-5', 'tie-4', 'tie-3']);
    assert.deepEqual(second.rows.map((item) => item.id), ['tie-2', 'tie-1', 'tie-0']);
    assert.equal(loaded.length, 6);
    assert.equal(second.hasMore, false);
  });

  test('filters apply to the loaded window and load more can reveal later matches', () => {
    const rows = [
      ...Array.from({ length: 80 }, (_, index) => row(`applied-${index}`, 90, '2026-03-01T00:00:00Z', { status: 'applied' })),
      row('pending-later', 10, '2026-03-02T00:00:00Z', { status: 'pending' }),
    ];
    const first = page.selectApplyQueuePage(rows, null);
    const pendingOnFirstPage = first.rows.filter((item) => item.status === 'pending');
    assert.equal(pendingOnFirstPage.length, 0);
    assert.equal(first.hasMore, true);
    const second = page.selectApplyQueuePage(rows, first.rows[first.rows.length - 1]);
    const loaded = page.appendApplyQueuePage(first.rows, second.rows);
    assert.deepEqual(loaded.filter((item) => item.status === 'pending').map((item) => item.id), ['pending-later']);
  });

  test('free-plan visibility stays capped after more rows are loaded', () => {
    const rows = Array.from({ length: 90 }, (_, index) => row(`free-${index}`, 90 - index, '2026-04-01T00:00:00Z'));
    const first = page.selectApplyQueuePage(rows, null);
    const loaded = page.appendApplyQueuePage(first.rows, page.selectApplyQueuePage(rows, first.rows[79]).rows);
    const before = intel.applyFreeVisibility(first.rows, false);
    const after = intel.applyFreeVisibility(loaded, false);
    assert.equal(before.visibleLimit, after.visibleLimit);
    assert.deepEqual(before.visible.map((item) => item.id), after.visible.map((item) => item.id));
    assert.ok(after.visible.length <= 3);
    assert.equal(intel.applyFreeVisibility(loaded, true).visible.length, loaded.length);
  });

  test('the Apply Queue page keeps the first fetch and exposes load more states', () => {
    const hook = readFileSync(join(root, 'src/hooks/useApplyQueue.ts'), 'utf8');
    const ui = readFileSync(join(root, 'src/pages/ApplyQueue.tsx'), 'utf8');
    assert.match(hook, /APPLY_QUEUE_PAGE_SIZE/);
    assert.match(hook, /order\('id', \{ ascending: false \}\)/);
    assert.match(hook, /loadMore/);
    assert.match(hook, /pageCountRef/);
    assert.match(ui, /Load more/);
    assert.match(ui, /loadingMore/);
    assert.match(ui, /loadMoreError/);
    assert.match(ui, /hasMore/);
    assert.match(ui, /applyFreeVisibility/);
  });
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { clampPage, pageInfo, totalPages } from '../src/utils/pagination.js';

describe('pagination helpers', () => {
  it('counts pages, with at least one page for an empty list', () => {
    assert.equal(totalPages(0, 20), 1);
    assert.equal(totalPages(20, 20), 1);
    assert.equal(totalPages(21, 20), 2);
    assert.equal(totalPages(57, 20), 3);
    assert.equal(totalPages(undefined, 20), 1);
  });

  it('keeps the page inside the available range', () => {
    assert.equal(clampPage(3, 57, 20), 3);
    assert.equal(clampPage(4, 57, 20), 3);
    assert.equal(clampPage(2, 0, 20), 1);
    assert.equal(clampPage(0, 57, 20), 1);
    assert.equal(clampPage(Number.NaN, 57, 20), 1);
  });

  it('describes the rows on the current page', () => {
    assert.deepEqual(pageInfo({ page: 2, pageSize: 20, total: 57 }), {
      page: 2,
      totalPages: 3,
      first: 21,
      last: 40,
      total: 57,
      hasPrevious: true,
      hasNext: true,
      needed: true,
      label: 'Showing 21–40 of 57',
    });
    const lastPage = pageInfo({ page: 3, pageSize: 20, total: 57 });
    assert.equal(lastPage.label, 'Showing 41–57 of 57');
    assert.equal(lastPage.hasNext, false);
  });

  it('hides the controls when everything fits on one page', () => {
    assert.equal(pageInfo({ page: 1, pageSize: 20, total: 20 }).needed, false);
    assert.equal(pageInfo({ page: 1, pageSize: 20, total: 0 }).label, 'No results');
    assert.equal(pageInfo({ page: 1, pageSize: 20, total: 21 }).needed, true);
  });
});

// The list pages used to request only the first page (20 members, 30
// check-ins / log entries) with no way to see the rest.
describe('paged list pages', () => {
  const read = (file) => readFileSync(new URL(`../src/pages/admin/${file}`, import.meta.url), 'utf8');

  for (const [file, endpoint] of [['Members.jsx', '/members'], ['Attendance.jsx', '/attendance'], ['ActivityLogs.jsx', '/activity-logs']]) {
    it(`${file} requests a page of ${endpoint} and renders the pagination controls`, () => {
      const source = read(file);
      assert.match(source, /pageSize: PAGE_SIZE/);
      assert.match(source, /setTotal\(data\.total \|\| 0\)/);
      assert.match(source, /<Pagination\b[^>]*total=\{total\}[^>]*onPageChange=\{setPage\}/);
    });
  }

  it('Members.jsx goes back to page 1 when the search or status filter changes', () => {
    const source = read('Members.jsx');
    assert.match(source, /setSearch\(e\.target\.value\);\s*setPage\(1\);/);
    assert.match(source, /setStatus\(e\.target\.value\);\s*setPage\(1\);/);
  });
});

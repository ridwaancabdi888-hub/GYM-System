// Page math for list endpoints that return { total, page, pageSize }.
// Kept free of React so it can be unit tested with node --test.

export function totalPages(total, pageSize) {
  const count = Number(total) || 0;
  const size = Number(pageSize) || 1;
  return Math.max(1, Math.ceil(count / size));
}

// Keeps a page number inside 1..totalPages, e.g. after the last member on
// the final page was filtered out or deactivated.
export function clampPage(page, total, pageSize) {
  const last = totalPages(total, pageSize);
  const current = Number.isInteger(page) ? page : 1;
  return Math.min(Math.max(current, 1), last);
}

export function pageInfo({ page = 1, pageSize = 20, total = 0 } = {}) {
  const count = Math.max(0, Number(total) || 0);
  const pages = totalPages(count, pageSize);
  const current = clampPage(page, count, pageSize);
  const first = count === 0 ? 0 : (current - 1) * pageSize + 1;
  const last = Math.min(current * pageSize, count);
  return {
    page: current,
    totalPages: pages,
    first,
    last,
    total: count,
    hasPrevious: current > 1,
    hasNext: current < pages,
    // Only worth showing the controls when everything doesn't fit on one page.
    needed: count > pageSize,
    label: count === 0 ? 'No results' : `Showing ${first}–${last} of ${count}`,
  };
}

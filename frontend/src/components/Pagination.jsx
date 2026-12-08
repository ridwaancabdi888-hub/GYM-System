import { Button } from './FormField.jsx';
import { pageInfo } from '../utils/pagination.js';

// Previous / Next controls under a paged table. Renders nothing while every
// row fits on one page.
export default function Pagination({ page, pageSize, total, onPageChange, label = 'Pagination', disabled = false }) {
  const info = pageInfo({ page, pageSize, total });
  if (!info.needed) return null;

  return (
    <nav aria-label={label} className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
      <p aria-live="polite">
        {info.label}, page {info.page} of {info.totalPages}
      </p>
      <div className="flex gap-2">
        <Button
          variant="secondary"
          disabled={disabled || !info.hasPrevious}
          onClick={() => onPageChange(info.page - 1)}
        >
          Previous
        </Button>
        <Button
          variant="secondary"
          disabled={disabled || !info.hasNext}
          onClick={() => onPageChange(info.page + 1)}
        >
          Next
        </Button>
      </div>
    </nav>
  );
}

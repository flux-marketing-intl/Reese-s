import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '../ui/Primitives';

interface PaginationBarProps {
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (nextPage: number) => void;
}

export function PaginationBar({ page, pageSize, totalCount, onPageChange }: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const [jumpInput, setJumpInput] = useState('');

  const pageNumbers: number[] = [];
  const start = Math.max(1, page - 2);
  const end = Math.min(totalPages, page + 2);
  for (let p = start; p <= end; p++) pageNumbers.push(p);

  const handleJump = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(jumpInput);
    if (Number.isInteger(n) && n >= 1 && n <= totalPages) {
      onPageChange(n);
      setJumpInput('');
    }
  };

  return (
    <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--hairline)] bg-[var(--surface)] px-4 md:px-6 py-2 text-[12.5px] text-[var(--muted)]">
      <div className="font-mono-tabular text-[12px]">
        <span className="font-medium text-[var(--text)]">{totalCount.toLocaleString()}</span> total
        <span aria-hidden="true" className="mx-1.5 text-[var(--border-strong)]">
          ·
        </span>
        Page <span className="font-medium text-[var(--text)]">{page}</span> of {totalPages}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant="secondary"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
          className="max-md:min-h-[44px] max-md:min-w-[44px]"
        >
          <ChevronLeft size={15} strokeWidth={1.75} />
          <span className="hidden sm:inline">Prev</span>
        </Button>

        <div className="hidden sm:flex items-center gap-1">
          {start > 1 && (
            <>
              <button
                type="button"
                onClick={() => onPageChange(1)}
                className="h-8 min-w-[32px] rounded-lg px-2 font-mono-tabular text-[12px] text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-ui cursor-pointer"
              >
                1
              </button>
              {start > 2 && <span className="px-1 text-[var(--muted)]">…</span>}
            </>
          )}
          {pageNumbers.map((num) => (
            <button
              key={num}
              type="button"
              onClick={() => onPageChange(num)}
              className={`h-8 min-w-[32px] rounded-lg px-2 font-mono-tabular text-[12px] transition-ui cursor-pointer ${
                num === page
                  ? 'bg-[var(--accent)] text-[var(--accent-text)] font-semibold shadow-[var(--shadow-xs)]'
                  : 'hover:bg-[var(--surface-hover)] text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              {num}
            </button>
          ))}
          {end < totalPages && (
            <>
              {end < totalPages - 1 && <span className="px-1 text-[var(--muted)]">…</span>}
              <button
                type="button"
                onClick={() => onPageChange(totalPages)}
                className="h-8 min-w-[32px] rounded-lg px-2 font-mono-tabular text-[12px] text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-ui cursor-pointer"
              >
                {totalPages}
              </button>
            </>
          )}
        </div>

        <Button
          size="sm"
          variant="secondary"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          aria-label="Next page"
          className="max-md:min-h-[44px] max-md:min-w-[44px]"
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronRight size={15} strokeWidth={1.75} />
        </Button>

        <form onSubmit={handleJump} className="hidden sm:flex items-center gap-1 ml-1">
          <label htmlFor="goto-page-input" className="sr-only">
            Go to page
          </label>
          <input
            id="goto-page-input"
            type="number"
            min={1}
            max={totalPages}
            value={jumpInput}
            onChange={(e) => setJumpInput(e.target.value)}
            placeholder="Go to"
            className="h-8 w-18 rounded-lg border border-[var(--hairline)] bg-[var(--bg)] px-2.5 font-mono-tabular text-[12px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none transition-ui"
          />
        </form>
      </div>
    </div>
  );
}

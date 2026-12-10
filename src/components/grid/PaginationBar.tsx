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
    <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--hairline)] bg-[var(--bg)] px-3 md:px-4 py-1.5 text-[12px] text-[var(--muted)]">
      <div className="font-mono-tabular">
        {totalCount.toLocaleString()} total · Page {page} of {totalPages}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant="secondary"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft size={14} strokeWidth={1.5} />
          <span className="hidden sm:inline">Prev</span>
        </Button>

        <div className="hidden sm:flex items-center gap-0.5">
          {start > 1 && (
            <>
              <button
                type="button"
                onClick={() => onPageChange(1)}
                className="h-7 min-w-[28px] rounded-[4px] px-1.5 font-mono-tabular text-[12px] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                1
              </button>
              {start > 2 && <span className="px-1">…</span>}
            </>
          )}
          {pageNumbers.map((num) => (
            <button
              key={num}
              type="button"
              onClick={() => onPageChange(num)}
              className={`h-7 min-w-[28px] rounded-[4px] px-1.5 font-mono-tabular text-[12px] cursor-pointer ${
                num === page
                  ? 'border border-[var(--accent)] text-[var(--text)] font-medium'
                  : 'hover:bg-[var(--surface-hover)] text-[var(--muted)]'
              }`}
            >
              {num}
            </button>
          ))}
          {end < totalPages && (
            <>
              {end < totalPages - 1 && <span className="px-1">…</span>}
              <button
                type="button"
                onClick={() => onPageChange(totalPages)}
                className="h-7 min-w-[28px] rounded-[4px] px-1.5 font-mono-tabular text-[12px] hover:bg-[var(--surface-hover)] cursor-pointer"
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
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronRight size={14} strokeWidth={1.5} />
        </Button>

        <form onSubmit={handleJump} className="flex items-center gap-1 ml-1">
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
            className="h-7 max-md:h-10 w-16 rounded-[4px] border border-[var(--hairline)] bg-[var(--surface)] px-2 font-mono-tabular text-[12px] text-[var(--text)] placeholder:text-[var(--muted)]"
          />
        </form>
      </div>
    </div>
  );
}

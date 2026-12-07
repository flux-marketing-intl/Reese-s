import * as Popover from '@radix-ui/react-popover';
import { Columns3 } from 'lucide-react';
import type { VisibilityState } from '@tanstack/react-table';
import { Button } from '../ui/Primitives';

interface ColumnOption {
  id: string;
  label: string;
}

interface ColumnVisibilityMenuProps {
  columns: ColumnOption[];
  visibility: VisibilityState;
  onChange: (next: VisibilityState) => void;
}

export function ColumnVisibilityMenu({
  columns,
  visibility,
  onChange,
}: ColumnVisibilityMenuProps) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button size="sm" variant="secondary" aria-label="Toggle columns">
          <Columns3 size={14} strokeWidth={1.5} className="text-[var(--muted)]" />
          <span className="hidden sm:inline">Columns</span>
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          className="z-50 w-52 rounded-[4px] border border-[var(--hairline)] bg-[var(--surface)] p-1.5 text-[12.5px] text-[var(--text)]"
          style={{ boxShadow: 'var(--shadow-float)' }}
        >
          <div className="px-2 py-1 text-[11px] font-medium text-[var(--muted)]">
            Visible columns
          </div>
          <div className="mt-0.5 max-h-64 overflow-y-auto">
            {columns.map((col) => {
              const checked = visibility[col.id] !== false;
              return (
                <label
                  key={col.id}
                  className="flex items-center gap-2 rounded-[4px] px-2 py-1.5 max-md:py-2.5 cursor-pointer hover:bg-[var(--surface-hover)]"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      onChange({
                        ...visibility,
                        [col.id]: e.target.checked,
                      })
                    }
                    className="h-3.5 w-3.5 accent-[var(--accent)] cursor-pointer"
                  />
                  <span className="truncate">{col.label}</span>
                </label>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

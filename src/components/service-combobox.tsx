import { useEffect, useMemo, useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { Check, ChevronDown, ChevronRight, Plus, Search, X } from 'lucide-react';
import { SERVICE_CATEGORIES } from '../data/service-options';

interface ServiceComboboxProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  allowCustom?: boolean;
  allowClear?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

const MAX_SEARCH_RESULTS = 120;

const ALL_SERVICE_LOWER = new Set<string>(
  SERVICE_CATEGORIES.flatMap((c) => c.services.map((s) => s.toLowerCase())),
);

export function ServiceCombobox({
  value,
  onChange,
  placeholder = 'Select service...',
  allowCustom = true,
  allowClear = true,
  disabled = false,
  ariaLabel = 'Service',
  className = '',
}: ServiceComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const matchingCat = value
      ? SERVICE_CATEGORIES.find((c) => c.services.includes(value))?.category ?? null
      : SERVICE_CATEGORIES[0]?.category ?? null;
    setExpandedCategory(matchingCat);
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [open, value]);

  const trimmedQuery = query.trim();

  const searchMatches = useMemo(() => {
    if (!trimmedQuery) return null;
    const tokens = trimmedQuery.toLowerCase().split(/\s+/).filter(Boolean);
    const groups: Array<{ category: string; services: string[] }> = [];
    let totalCount = 0;
    let shownCount = 0;

    for (const cat of SERVICE_CATEGORIES) {
      const matched: string[] = [];
      for (const svc of cat.services) {
        const lower = svc.toLowerCase();
        if (tokens.every((t) => lower.includes(t))) {
          totalCount++;
          if (shownCount < MAX_SEARCH_RESULTS) {
            matched.push(svc);
            shownCount++;
          }
        }
      }
      if (matched.length > 0) {
        groups.push({ category: cat.category, services: matched });
      }
    }

    return {
      groups,
      totalCount,
      truncated: totalCount > shownCount,
      firstMatch: groups[0]?.services[0] ?? null,
    };
  }, [trimmedQuery]);

  const showCustomOption =
    allowCustom &&
    trimmedQuery.length > 0 &&
    !ALL_SERVICE_LOWER.has(trimmedQuery.toLowerCase());

  const handleSelect = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal={false}>
      <div className={`relative flex items-center ${className}`}>
        <Popover.Trigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={ariaLabel}
            aria-expanded={open}
            className="flex h-9 max-md:h-10 w-full items-center justify-between gap-2 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3 text-left text-[13px] text-[var(--text)] transition-ui hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          >
            <span className={`truncate ${value ? 'text-[var(--text)]' : 'text-[var(--muted)]'}`}>
              {value || placeholder}
            </span>
            <span className="flex items-center gap-1 shrink-0">
              {allowClear && value && !disabled && (
                <span
                  role="button"
                  tabIndex={-1}
                  aria-label="Clear service"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange('');
                  }}
                  className="rounded p-0.5 text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                >
                  <X size={12} strokeWidth={1.75} />
                </span>
              )}
              <ChevronDown size={13} strokeWidth={1.75} className="text-[var(--muted)]" />
            </span>
          </button>
        </Popover.Trigger>
      </div>

      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-[80] w-[min(380px,calc(100vw-24px))] rounded-xl border border-[var(--hairline)] bg-[var(--surface)] text-[var(--text)]"
          style={{ boxShadow: 'var(--shadow-float)' }}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <div className="border-b border-[var(--hairline)] p-2">
            <div className="relative">
              <Search
                size={13}
                strokeWidth={1.75}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
              />
              <input
                ref={inputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (searchMatches?.firstMatch) {
                      handleSelect(searchMatches.firstMatch);
                    } else if (showCustomOption) {
                      handleSelect(trimmedQuery);
                    }
                  }
                }}
                placeholder="Search 2,063 services or type custom…"
                className="h-8 w-full rounded-lg border border-[var(--hairline)] bg-[var(--bg)] pl-8 pr-2.5 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
              />
            </div>
          </div>

          <div
            className="max-h-72 overflow-y-auto p-1.5"
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
          >
            {showCustomOption && (
              <button
                type="button"
                onClick={() => handleSelect(trimmedQuery)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] font-medium text-[var(--accent)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
              >
                <Plus size={13} strokeWidth={1.75} className="shrink-0" />
                <span className="truncate">Use &ldquo;{trimmedQuery}&rdquo;</span>
              </button>
            )}

            {searchMatches ? (
              searchMatches.groups.length === 0 && !showCustomOption ? (
                <div className="px-3 py-4 text-center text-[12px] text-[var(--muted)]">
                  No matching services found.
                </div>
              ) : (
                <div className="space-y-2">
                  {searchMatches.groups.map((grp) => (
                    <div key={grp.category}>
                      <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                        {grp.category}
                      </div>
                      <div className="space-y-0.5">
                        {grp.services.map((svc) => {
                          const selected = svc === value;
                          return (
                            <button
                              key={`${grp.category}-${svc}`}
                              type="button"
                              onClick={() => handleSelect(svc)}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] cursor-pointer transition-ui ${
                                selected
                                  ? 'bg-[var(--surface-selected)] font-medium text-[var(--accent)]'
                                  : 'text-[var(--text)] hover:bg-[var(--surface-hover)]'
                              }`}
                            >
                              <span className="truncate">{svc}</span>
                              {selected && <Check size={13} strokeWidth={2} className="shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  {searchMatches.truncated && (
                    <div className="px-2.5 py-1.5 text-[11px] text-[var(--muted)]">
                      Showing first {MAX_SEARCH_RESULTS} of {searchMatches.totalCount} matches — keep
                      typing to narrow.
                    </div>
                  )}
                </div>
              )
            ) : (
              <div className="space-y-0.5">
                {SERVICE_CATEGORIES.map((cat) => {
                  const isExpanded = expandedCategory === cat.category;
                  return (
                    <div key={cat.category}>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCategory((prev) =>
                            prev === cat.category ? null : cat.category,
                          )
                        }
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          {isExpanded ? (
                            <ChevronDown size={12} strokeWidth={1.75} className="text-[var(--muted)] shrink-0" />
                          ) : (
                            <ChevronRight size={12} strokeWidth={1.75} className="text-[var(--muted)] shrink-0" />
                          )}
                          <span className="truncate">{cat.category}</span>
                        </span>
                        <span className="font-mono-tabular text-[11px] text-[var(--muted)] shrink-0">
                          {cat.services.length}
                        </span>
                      </button>
                      {isExpanded && (
                        <div className="ml-4 border-l border-[var(--hairline)] pl-1.5 py-0.5 space-y-0.5">
                          {cat.services.map((svc) => {
                            const selected = svc === value;
                            return (
                              <button
                                key={`${cat.category}-${svc}`}
                                type="button"
                                onClick={() => handleSelect(svc)}
                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[12px] cursor-pointer transition-ui ${
                                  selected
                                    ? 'bg-[var(--surface-selected)] font-medium text-[var(--accent)]'
                                    : 'text-[var(--text)] hover:bg-[var(--surface-hover)]'
                                }`}
                              >
                                <span className="truncate">{svc}</span>
                                {selected && <Check size={12} strokeWidth={2} className="shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

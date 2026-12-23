import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnOrderState,
  type ColumnSizingState,
  type OnChangeFn,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import * as Tooltip from '@radix-ui/react-tooltip';
import { ArrowDown, ArrowUp, ArrowUpDown, Inbox } from 'lucide-react';
import type { GridDensity } from '../../hooks/useGridPreferences';

export interface DataGridProps<T extends { id: number | string }> {
  data: T[];
  columns: ColumnDef<T, unknown>[];
  density: GridDensity;
  sorting: SortingState;
  onSortingChange: OnChangeFn<SortingState>;
  columnVisibility: VisibilityState;
  onColumnVisibilityChange: OnChangeFn<VisibilityState>;
  columnOrder: ColumnOrderState;
  onColumnOrderChange: OnChangeFn<ColumnOrderState>;
  columnSizing: ColumnSizingState;
  onColumnSizingChange: OnChangeFn<ColumnSizingState>;
  selectedIds?: Set<number | string>;
  onSelectedIdsChange?: (next: Set<number | string>) => void;
  activeRowId?: number | string | null;
  onActiveRowChange?: (row: T | null) => void;
  onOpenRow?: (row: T) => void;
  renderMobileRow: (row: T, isSelected: boolean, onToggleSelect?: (e: React.MouseEvent) => void) => React.ReactNode;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyMessage?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  enableSelection?: boolean;
  onFocusSearch?: () => void;
}

export function DataGrid<T extends { id: number | string }>({
  data,
  columns,
  density,
  sorting,
  onSortingChange,
  columnVisibility,
  onColumnVisibilityChange,
  columnOrder,
  onColumnOrderChange,
  columnSizing,
  onColumnSizingChange,
  selectedIds,
  onSelectedIdsChange,
  activeRowId,
  onActiveRowChange,
  onOpenRow,
  renderMobileRow,
  loading = false,
  error = null,
  onRetry,
  emptyMessage = 'No records found.',
  emptyActionLabel,
  onEmptyAction,
  enableSelection = false,
  onFocusSearch,
}: DataGridProps<T>) {
  const scrollParentRef = useRef<HTMLDivElement>(null);
  const lastClickedIndexRef = useRef<number | null>(null);
  const [dragColId, setDragColId] = useState<string | null>(null);

  const rowHeight = density === 'compact' ? 35 : 43;

  const allColumns = useMemo<ColumnDef<T, unknown>[]>(() => {
    if (!enableSelection) return columns;

    const allSelected = data.length > 0 && data.every((r) => selectedIds?.has(r.id));
    const someSelected = !allSelected && data.some((r) => selectedIds?.has(r.id));

    const selectCol: ColumnDef<T, unknown> = {
      id: '__select__',
      size: 40,
      minSize: 40,
      maxSize: 40,
      enableResizing: false,
      enableSorting: false,
      enableHiding: false,
      header: () => (
        <div className="flex items-center justify-center">
          <input
            type="checkbox"
            aria-label="Select all visible rows"
            checked={allSelected}
            ref={(el) => {
              if (el) el.indeterminate = someSelected;
            }}
            onChange={(e) => {
              if (!onSelectedIdsChange) return;
              const next = new Set(selectedIds);
              if (e.target.checked) {
                data.forEach((r) => next.add(r.id));
              } else {
                data.forEach((r) => next.delete(r.id));
              }
              onSelectedIdsChange(next);
            }}
            className="h-3.5 w-3.5 accent-[var(--accent)] cursor-pointer rounded"
          />
        </div>
      ),
      cell: ({ row }) => {
        const isChecked = selectedIds?.has(row.original.id) ?? false;
        return (
          <div
            className="flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="checkbox"
              aria-label={`Select row ${row.original.id}`}
              checked={isChecked}
              onChange={(e) => {
                if (!onSelectedIdsChange) return;
                const next = new Set(selectedIds);
                const idx = row.index;
                const nativeEvt = e.nativeEvent as MouseEvent;
                if (nativeEvt.shiftKey && lastClickedIndexRef.current !== null) {
                  const start = Math.min(lastClickedIndexRef.current, idx);
                  const end = Math.max(lastClickedIndexRef.current, idx);
                  for (let i = start; i <= end; i++) {
                    const item = data[i];
                    if (item) {
                      if (e.target.checked) next.add(item.id);
                      else next.delete(item.id);
                    }
                  }
                } else {
                  if (e.target.checked) next.add(row.original.id);
                  else next.delete(row.original.id);
                }
                lastClickedIndexRef.current = idx;
                onSelectedIdsChange(next);
              }}
              className="h-3.5 w-3.5 accent-[var(--accent)] cursor-pointer rounded"
            />
          </div>
        );
      },
    };

    return [selectCol, ...columns];
  }, [columns, data, enableSelection, onSelectedIdsChange, selectedIds]);

  const effectiveColumnOrder = useMemo(() => {
    const base = columnOrder.length > 0 ? columnOrder : columns.map((c) => c.id || '');
    return enableSelection ? ['__select__', ...base.filter((id) => id !== '__select__')] : base;
  }, [columnOrder, columns, enableSelection]);

  const table = useReactTable({
    data,
    columns: allColumns,
    state: {
      sorting,
      columnVisibility,
      columnOrder: effectiveColumnOrder,
      columnSizing,
    },
    manualSorting: true,
    columnResizeMode: 'onChange',
    onSortingChange,
    onColumnVisibilityChange,
    onColumnOrderChange,
    onColumnSizingChange,
    getCoreRowModel: getCoreRowModel(),
  });

  const rows = table.getRowModel().rows;

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => rowHeight,
    overscan: 14,
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [rowHeight, rowVirtualizer]);

  // Keyboard navigation on desktop
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isEditing || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;

      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      if (target?.closest('button, a, [role="button"]')) return;

      if (e.key === '/') {
        if (onFocusSearch) {
          e.preventDefault();
          e.stopPropagation();
          window.setTimeout(() => onFocusSearch(), 10);
        }
        return;
      }

      if (rows.length === 0) return;

      const currentIdx = rows.findIndex((r) => r.original.id === activeRowId);

      if (e.key === 'ArrowDown' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        const nextIdx = currentIdx < 0 ? 0 : Math.min(rows.length - 1, currentIdx + 1);
        const nextRow = rows[nextIdx];
        if (nextRow) {
          onActiveRowChange?.(nextRow.original);
          rowVirtualizer.scrollToIndex(nextIdx, { align: 'auto' });
        }
        return;
      }

      if (e.key === 'ArrowUp' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const prevIdx = currentIdx < 0 ? 0 : Math.max(0, currentIdx - 1);
        const prevRow = rows[prevIdx];
        if (prevRow) {
          onActiveRowChange?.(prevRow.original);
          rowVirtualizer.scrollToIndex(prevIdx, { align: 'auto' });
        }
        return;
      }

      if (e.key === 'Enter' && currentIdx >= 0 && onOpenRow) {
        e.preventDefault();
        onOpenRow(rows[currentIdx].original);
        return;
      }

      if (e.key === ' ' && enableSelection && currentIdx >= 0 && onSelectedIdsChange) {
        e.preventDefault();
        const id = rows[currentIdx].original.id;
        const next = new Set(selectedIds);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        onSelectedIdsChange(next);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    activeRowId,
    enableSelection,
    onActiveRowChange,
    onFocusSearch,
    onOpenRow,
    onSelectedIdsChange,
    rowVirtualizer,
    rows,
    selectedIds,
  ]);

  const handleColDrop = (targetColId: string) => {
    if (!dragColId || dragColId === targetColId || targetColId === '__select__') return;
    const current = table.getAllLeafColumns().map((c) => c.id).filter((id) => id !== '__select__');
    const fromIdx = current.indexOf(dragColId);
    const toIdx = current.indexOf(targetColId);
    if (fromIdx === -1 || toIdx === -1) return;
    const next = [...current];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onColumnOrderChange(next);
    setDragColId(null);
  };

  const visibleCols = table.getVisibleLeafColumns();
  const firstDataColId = visibleCols.find((c) => c.id !== '__select__')?.id;

  const virtualItems = rowVirtualizer.getVirtualItems();
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom =
    virtualItems.length > 0
      ? rowVirtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end
      : 0;

  return (
    <Tooltip.Provider delayDuration={360}>
      {/* Framed Desktop & Tablet Data Grid (>= 768px) */}
      <div className="hidden md:flex flex-1 min-h-0 px-4 md:px-6 pb-2">
        <div
          ref={scrollParentRef}
          className="flex-1 min-h-0 overflow-auto rounded-xl border border-[var(--hairline)] bg-[var(--surface)]"
          style={{ boxShadow: 'var(--shadow-xs)' }}
        >
          <table
            className="w-full border-collapse table-fixed text-[13px] tabular-nums"
            style={{ minWidth: Math.max(table.getTotalSize(), 960) }}
          >
            <thead className="sticky top-0 z-20 bg-[var(--surface-subtle)]">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id} className="h-[40px] border-b border-[var(--hairline)]">
                  {hg.headers.map((header) => {
                    const isSelect = header.column.id === '__select__';
                    const isFirstData = header.column.id === firstDataColId;
                    const sorted = header.column.getIsSorted();
                    const canSort = header.column.getCanSort();

                    const stickyClasses = isSelect
                      ? 'md:sticky md:left-0 lg:static md:z-30 bg-[var(--surface-subtle)]'
                      : isFirstData
                        ? `md:sticky ${enableSelection ? 'md:left-[40px]' : 'md:left-0'} lg:static md:z-30 bg-[var(--surface-subtle)] md:shadow-[1px_0_0_var(--hairline)] lg:shadow-none`
                        : '';

                    return (
                      <th
                        key={header.id}
                        draggable={!isSelect}
                        onDragStart={() => setDragColId(header.column.id)}
                        onDragOver={(e) => {
                          if (!isSelect) e.preventDefault();
                        }}
                        onDrop={() => handleColDrop(header.column.id)}
                        style={{ width: header.getSize() }}
                        className={`group relative select-none px-3 text-left text-[12px] font-semibold text-[var(--muted)] border-b border-[var(--hairline)] ${stickyClasses}`}
                      >
                        {isSelect ? (
                          flexRender(header.column.columnDef.header, header.getContext())
                        ) : (
                          <div className="flex items-center justify-between gap-1 min-w-0">
                            <button
                              type="button"
                              disabled={!canSort}
                              onClick={header.column.getToggleSortingHandler()}
                              className={`flex items-center gap-1.5 min-w-0 truncate text-left transition-ui ${
                                canSort ? 'cursor-pointer hover:text-[var(--text)]' : 'cursor-default'
                              }`}
                            >
                              <span className="truncate">
                                {flexRender(header.column.columnDef.header, header.getContext())}
                              </span>
                              {canSort && (
                                <span className="shrink-0">
                                  {sorted === 'asc' ? (
                                    <ArrowUp size={13} strokeWidth={2} className="text-[var(--accent)]" />
                                  ) : sorted === 'desc' ? (
                                    <ArrowDown size={13} strokeWidth={2} className="text-[var(--accent)]" />
                                  ) : (
                                    <ArrowUpDown
                                      size={12}
                                      strokeWidth={1.75}
                                      className="opacity-0 group-hover:opacity-60 transition-ui"
                                    />
                                  )}
                                </span>
                              )}
                            </button>
                          </div>
                        )}

                        {header.column.getCanResize() && (
                          <div
                            onMouseDown={header.getResizeHandler()}
                            onTouchStart={header.getResizeHandler()}
                            onClick={(e) => e.stopPropagation()}
                            className={`absolute right-0 top-1.5 bottom-1.5 w-[3px] rounded-full cursor-col-resize select-none touch-none transition-ui ${
                              header.column.getIsResizing()
                                ? 'bg-[var(--accent)] opacity-100'
                                : 'opacity-0 group-hover:opacity-100 bg-[var(--border-strong)]'
                            }`}
                          />
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>

            <tbody>
              {loading &&
                Array.from({ length: 10 }).map((_, idx) => (
                  <tr
                    key={`sk-${idx}`}
                    style={{ height: rowHeight }}
                    className="border-b border-[var(--hairline)]"
                  >
                    {visibleCols.map((col) => (
                      <td key={`${col.id}-${idx}`} className="px-3">
                        <div className="h-3 w-[68%] rounded bg-[var(--hairline)] animate-pulse" />
                      </td>
                    ))}
                  </tr>
                ))}

              {!loading && error && (
                <tr className="border-b border-[var(--hairline)]">
                  <td colSpan={visibleCols.length} className="px-5 py-6 text-[13px] text-[var(--status-brick)]">
                    <span>{error}</span>
                    {onRetry && (
                      <button
                        type="button"
                        onClick={onRetry}
                        className="ml-3 font-medium underline underline-offset-2 text-[var(--accent)] cursor-pointer"
                      >
                        Retry
                      </button>
                    )}
                  </td>
                </tr>
              )}

              {!loading && !error && rows.length === 0 && (
                <tr>
                  <td colSpan={visibleCols.length} className="px-6 py-14 text-center">
                    <div className="inline-flex flex-col items-center gap-2.5 text-[var(--muted)]">
                      <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--surface-subtle)] text-[var(--muted)]">
                        <Inbox size={18} strokeWidth={1.75} />
                      </span>
                      <span className="text-[13px]">{emptyMessage}</span>
                      {onEmptyAction && emptyActionLabel && (
                        <button
                          type="button"
                          onClick={onEmptyAction}
                          className="mt-1 inline-flex h-8 items-center rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3 text-[12.5px] font-medium text-[var(--accent)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] transition-ui cursor-pointer"
                        >
                          {emptyActionLabel}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )}

              {!loading && !error && rows.length > 0 && (
                <>
                  {paddingTop > 0 && (
                    <tr>
                      <td colSpan={visibleCols.length} style={{ height: paddingTop }} />
                    </tr>
                  )}
                  {virtualItems.map((vRow) => {
                    const row = rows[vRow.index];
                    const isSelected = selectedIds?.has(row.original.id) ?? false;
                    const isActive = activeRowId === row.original.id;
                    const rowBg = isSelected
                      ? 'bg-[var(--surface-selected)]'
                      : isActive
                        ? 'bg-[var(--surface-hover)]'
                        : 'bg-[var(--surface)] hover:bg-[var(--surface-hover)]';

                    return (
                      <tr
                        key={row.id}
                        data-index={vRow.index}
                        data-row-id={row.original.id}
                        style={{ height: rowHeight }}
                        onClick={(e) => {
                          if (enableSelection && e.shiftKey && onSelectedIdsChange) {
                            const next = new Set(selectedIds);
                            const start =
                              lastClickedIndexRef.current !== null
                                ? Math.min(lastClickedIndexRef.current, vRow.index)
                                : vRow.index;
                            const end =
                              lastClickedIndexRef.current !== null
                                ? Math.max(lastClickedIndexRef.current, vRow.index)
                                : vRow.index;
                            for (let i = start; i <= end; i++) {
                              const item = data[i];
                              if (item) next.add(item.id);
                            }
                            lastClickedIndexRef.current = vRow.index;
                            onSelectedIdsChange(next);
                            onActiveRowChange?.(row.original);
                            return;
                          }
                          lastClickedIndexRef.current = vRow.index;
                          onActiveRowChange?.(row.original);
                          onOpenRow?.(row.original);
                        }}
                        className={`group ${onOpenRow ? 'cursor-pointer' : ''} border-b border-[var(--hairline)] last:border-b-0 transition-colors duration-100 ${rowBg}`}
                      >
                        {row.getVisibleCells().map((cell) => {
                          const isSelect = cell.column.id === '__select__';
                          const isFirstData = cell.column.id === firstDataColId;
                          const stickyBg = isSelected
                            ? 'bg-[var(--surface-selected)]'
                            : isActive
                              ? 'bg-[var(--surface-hover)]'
                              : 'bg-[var(--surface)] group-hover:bg-[var(--surface-hover)]';

                          const stickyClasses = isSelect
                            ? `md:sticky md:left-0 lg:static md:z-10 ${stickyBg}`
                            : isFirstData
                              ? `md:sticky ${enableSelection ? 'md:left-[40px]' : 'md:left-0'} lg:static md:z-10 ${stickyBg} md:shadow-[1px_0_0_var(--hairline)] lg:shadow-none`
                              : '';

                          return (
                            <td
                              key={cell.id}
                              style={{ width: cell.column.getSize() }}
                              className={`px-3 align-middle truncate ${stickyClasses}`}
                            >
                              {flexRender(cell.column.columnDef.cell, cell.getContext())}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {paddingBottom > 0 && (
                    <tr>
                      <td colSpan={visibleCols.length} style={{ height: paddingBottom }} />
                    </tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile Two-Line Framed List (< 768px) */}
      <div className="md:hidden flex-1 min-h-0 px-3 pb-2 flex flex-col">
        <div
          className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-[var(--hairline)] bg-[var(--surface)]"
          style={{ boxShadow: 'var(--shadow-xs)' }}
        >
          {loading &&
            Array.from({ length: 8 }).map((_, idx) => (
              <div key={`msk-${idx}`} className="border-b border-[var(--hairline)] px-4 py-3.5 space-y-2">
                <div className="h-3.5 w-[55%] rounded bg-[var(--hairline)] animate-pulse" />
                <div className="h-3 w-[80%] rounded bg-[var(--hairline)] animate-pulse" />
              </div>
            ))}

          {!loading && error && (
            <div className="px-4 py-5 text-[13px] text-[var(--status-brick)]">
              <span>{error}</span>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="ml-2 font-medium underline text-[var(--accent)] min-h-[40px] px-1"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {!loading && !error && data.length === 0 && (
            <div className="px-4 py-10 text-center text-[13px] text-[var(--muted)] space-y-3">
              <div>{emptyMessage}</div>
              {onEmptyAction && emptyActionLabel && (
                <button
                  type="button"
                  onClick={onEmptyAction}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-4 text-[13px] font-medium text-[var(--accent)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  {emptyActionLabel}
                </button>
              )}
            </div>
          )}

          {!loading &&
            !error &&
            data.map((row) => {
              const isSelected = selectedIds?.has(row.id) ?? false;
              return (
                <div
                  key={`mob-${row.id}`}
                  onClick={() => {
                    onActiveRowChange?.(row);
                    onOpenRow?.(row);
                  }}
                  className={`border-b border-[var(--hairline)] last:border-b-0 px-4 py-3 min-h-[58px] ${onOpenRow ? 'cursor-pointer' : ''} transition-colors ${
                    isSelected ? 'bg-[var(--surface-selected)]' : 'active:bg-[var(--surface-hover)]'
                  }`}
                >
                  {renderMobileRow(
                    row,
                    isSelected,
                    enableSelection && onSelectedIdsChange
                      ? (e) => {
                          e.stopPropagation();
                          const next = new Set(selectedIds);
                          if (next.has(row.id)) next.delete(row.id);
                          else next.add(row.id);
                          onSelectedIdsChange(next);
                        }
                      : undefined,
                  )}
                </div>
              );
            })}
        </div>
      </div>
    </Tooltip.Provider>
  );
}

export function TruncatedCell({
  text,
  mono = false,
}: {
  text: string | null | undefined;
  mono?: boolean;
}) {
  const value = text || '—';
  if (value === '—' || value.length < 24) {
    return (
      <span className={`block truncate ${mono ? 'font-mono-tabular text-[12px]' : ''}`}>
        {value}
      </span>
    );
  }

  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <span className={`block truncate ${mono ? 'font-mono-tabular text-[12px]' : ''}`}>
          {value}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="top"
          align="start"
          sideOffset={6}
          className="z-50 max-w-[380px] rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2 text-[12.5px] text-[var(--text)] break-words"
          style={{ boxShadow: 'var(--shadow-float)' }}
        >
          {value}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

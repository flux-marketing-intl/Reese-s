import { useCallback, useState } from 'react';
import type { ColumnOrderState, ColumnSizingState, VisibilityState } from '@tanstack/react-table';

export type GridDensity = 'normal' | 'compact';

export function useGridPreferences(
  storageKey: string,
  defaultOrder: string[],
  defaultVisibility: VisibilityState = {},
) {
  const [density, setDensityState] = useState<GridDensity>(() => {
    try {
      const saved = localStorage.getItem(`reeses.grid.${storageKey}.density`);
      if (saved === 'compact' || saved === 'normal') return saved;
    } catch {
      // Ignore storage access errors
    }
    return 'normal';
  });

  const [columnVisibility, setColumnVisibilityState] = useState<VisibilityState>(() => {
    try {
      const saved = localStorage.getItem(`reeses.grid.${storageKey}.visibility`);
      if (saved) {
        return { ...defaultVisibility, ...(JSON.parse(saved) as VisibilityState) };
      }
    } catch {
      // Ignore storage parse errors
    }
    return defaultVisibility;
  });

  const [columnOrder, setColumnOrder] = useState<ColumnOrderState>(defaultOrder);
  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>({});

  const setDensity = useCallback(
    (next: GridDensity) => {
      setDensityState(next);
      try {
        localStorage.setItem(`reeses.grid.${storageKey}.density`, next);
      } catch {
        // Ignore
      }
    },
    [storageKey],
  );

  const toggleDensity = useCallback(() => {
    setDensity(density === 'normal' ? 'compact' : 'normal');
  }, [density, setDensity]);

  const setColumnVisibility = useCallback(
    (updater: VisibilityState | ((old: VisibilityState) => VisibilityState)) => {
      setColumnVisibilityState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        try {
          localStorage.setItem(`reeses.grid.${storageKey}.visibility`, JSON.stringify(next));
        } catch {
          // Ignore
        }
        return next;
      });
    },
    [storageKey],
  );

  return {
    density,
    setDensity,
    toggleDensity,
    columnVisibility,
    setColumnVisibility,
    columnOrder,
    setColumnOrder,
    columnSizing,
    setColumnSizing,
  };
}

import { useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Copy,
  List,
  Map as MapIcon,
  MapPin,
  Maximize2,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { extractUsStateCode, formatUsStateLabel } from '../lib/geocode';
import { pktDayKey, pktNextMidnight, pktTodayKey } from '../lib/timezone';
import { useToast } from '../contexts/ToastContext';
import type { BrowserProfile, LaunchHistoryEntry } from '../types/database';
import type {
  LatLngBoundsTuple,
  MapRadiusMode,
  PlacedAccount,
} from '../components/map/LeafletMap';
import { Button } from '../components/ui/Primitives';

type LeafletMapComponent = ComponentType<{
  placed: PlacedAccount[];
  visuals: boolean;
  radiusMode: MapRadiusMode;
  tempPin?: { lat: number; lng: number } | null;
  onMapClick?: (lat: number, lng: number) => void;
  focusBounds?: LatLngBoundsTuple | null;
  focusTrigger?: number;
  fitAllBounds?: LatLngBoundsTuple | null;
  fitAllTrigger?: number;
  visible?: boolean;
  onCopyCoords?: (coords: string) => void;
}>;

const MAP_MODES: Array<{ id: MapRadiusMode; label: string }> = [
  { id: 'first_daily', label: '1st Priority Today' },
  { id: 'second_daily', label: '2nd Priority Today' },
  { id: 'all', label: 'All profiles' },
  { id: 'inactive', label: 'Inactive profiles' },
  { id: 'inactive_daily', label: 'Inactive today' },
];

type AreaFilter = 'all' | 'missing' | 'covered';
type AllProfilesStatusFilter = 'all' | 'active' | 'inactive';

const VISUALS_STORAGE_KEY = 'reeses.map.visuals';
const MODE_STORAGE_KEY = 'reeses.map.radiusMode';

function parseHistory(value: unknown): LaunchHistoryEntry[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is LaunchHistoryEntry => {
    return (
      Boolean(entry) &&
      typeof entry === 'object' &&
      !Array.isArray(entry) &&
      typeof (entry as LaunchHistoryEntry).at === 'string'
    );
  });
}

function countLaunchesOnDay(
  history: LaunchHistoryEntry[],
  targetDay: string,
  lastLaunchedAt: string | null,
): number {
  const historyCount = history.filter((entry) => pktDayKey(entry.at) === targetDay).length;
  if (historyCount > 0) return historyCount;
  if (!lastLaunchedAt) return 0;
  return pktDayKey(lastLaunchedAt) === targetDay ? 1 : 0;
}

function computeBounds(accounts: PlacedAccount[]): LatLngBoundsTuple | null {
  if (accounts.length === 0) return null;
  let minLat = accounts[0].latitude;
  let maxLat = accounts[0].latitude;
  let minLng = accounts[0].longitude;
  let maxLng = accounts[0].longitude;
  for (const a of accounts) {
    if (a.latitude < minLat) minLat = a.latitude;
    if (a.latitude > maxLat) maxLat = a.latitude;
    if (a.longitude < minLng) minLng = a.longitude;
    if (a.longitude > maxLng) maxLng = a.longitude;
  }
  return [
    [minLat, minLng],
    [maxLat, maxLng],
  ];
}

export function MapPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [visuals, setVisuals] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem(VISUALS_STORAGE_KEY);
      return stored === null ? true : stored === '1';
    } catch {
      return true;
    }
  });
  const [radiusMode, setRadiusMode] = useState<MapRadiusMode>(() => {
    try {
      const stored = localStorage.getItem(MODE_STORAGE_KEY);
      if (
        stored === 'first_daily' ||
        stored === 'second_daily' ||
        stored === 'all' ||
        stored === 'inactive' ||
        stored === 'inactive_daily'
      ) {
        return stored;
      }
    } catch {
      // Ignore storage read failure
    }
    return 'first_daily';
  });
  const [LeafletMap, setLeafletMap] = useState<LeafletMapComponent | null>(null);
  const [tempPin, setTempPin] = useState<{ lat: number; lng: number } | null>(null);
  const [todayKey, setTodayKey] = useState(pktTodayKey);

  // Interactive area focus & filtering
  const [selectedArea, setSelectedArea] = useState<string | null>(null);
  const [focusTrigger, setFocusTrigger] = useState(0);
  const [fitAllTrigger, setFitAllTrigger] = useState(0);
  const [areaSearch, setAreaSearch] = useState('');
  const [areaFilter, setAreaFilter] = useState<AreaFilter>('all');
  const [allStatusFilter, setAllStatusFilter] = useState<AllProfilesStatusFilter>('all');
  const [allStateFilter, setAllStateFilter] = useState<string>('all');
  const [mobileTab, setMobileTab] = useState<'map' | 'areas'>('map');

  useEffect(() => {
    void import('../components/map/LeafletMap').then((mod) => {
      setLeafletMap(() => mod.default);
    });
  }, []);

  useEffect(() => {
    let timeout: number;
    const scheduleRollover = () => {
      const delay = Math.max(1_000, pktNextMidnight().getTime() - Date.now() + 250);
      timeout = window.setTimeout(() => {
        setTodayKey(pktTodayKey());
        scheduleRollover();
      }, delay);
    };
    scheduleRollover();
    return () => window.clearTimeout(timeout);
  }, []);

  const toggleVisuals = () => {
    const next = !visuals;
    setVisuals(next);
    try {
      localStorage.setItem(VISUALS_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage write failure
    }
  };

  const changeRadiusMode = (mode: MapRadiusMode) => {
    setRadiusMode(mode);
    setSelectedArea(null);
    try {
      localStorage.setItem(MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage write failure
    }
  };

  const handleCopyCoords = useCallback(
    async (coords: string) => {
      try {
        await navigator.clipboard.writeText(coords);
        toast('Coordinates copied');
      } catch {
        toast('Copy failed', 'error');
      }
    },
    [toast],
  );

  const profilesQuery = useQuery<BrowserProfile[]>({
    queryKey: ['browser_profiles_map'],
    queryFn: async () => {
      const all: BrowserProfile[] = [];
      const pageSize = 1000;
      for (let page = 0; page < 20; page++) {
        const from = page * pageSize;
        const to = from + pageSize - 1;
        const { data, error } = await supabase
          .from('browser_profiles')
          .select(
            'id, profile_name, ix_profile_id, account_area, latitude, longitude, last_launched_at, launch_history, notes, is_active, profile_priority',
          )
          .order('last_launched_at', { ascending: false, nullsFirst: false })
          .range(from, to);
        if (error) throw error;
        const rows = (data ?? []) as BrowserProfile[];
        all.push(...rows);
        if (rows.length < pageSize) break;
      }
      return all;
    },
  });

  useEffect(() => {
    const channel = supabase
      .channel('browser-profiles-map-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'browser_profiles' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['browser_profiles_map'] });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient]);

  const placed = useMemo<PlacedAccount[]>(() => {
    return (profilesQuery.data ?? [])
      .filter(
        (profile): profile is BrowserProfile & { latitude: number; longitude: number } =>
          profile.latitude !== null && profile.longitude !== null,
      )
      .map((profile) => {
        const history = parseHistory(profile.launch_history);
        const todayLaunchCount = countLaunchesOnDay(history, todayKey, profile.last_launched_at);
        return {
          id: profile.id,
          name: profile.profile_name,
          ix_profile_id: profile.ix_profile_id,
          area: profile.account_area,
          latitude: profile.latitude,
          longitude: profile.longitude,
          last_launched_at: profile.last_launched_at,
          launched_today: todayLaunchCount > 0,
          today_launch_count: todayLaunchCount,
          notes: profile.notes,
          is_active: profile.is_active,
          profile_priority: profile.profile_priority,
        };
      });
  }, [profilesQuery.data, todayKey]);

  const statusFilteredAllPlaced = useMemo(() => {
    return placed.filter((p) => {
      if (allStatusFilter === 'active' && !p.is_active) return false;
      if (allStatusFilter === 'inactive' && p.is_active) return false;
      return true;
    });
  }, [placed, allStatusFilter]);

  const availableStates = useMemo(() => {
    const counts = new Map<string, number>();
    for (const profile of statusFilteredAllPlaced) {
      const code = extractUsStateCode(profile.area);
      if (!code) continue;
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, count]) => ({ code, count, label: formatUsStateLabel(code) }));
  }, [statusFilteredAllPlaced]);

  const effectiveAllStateFilter = useMemo(() => {
    if (allStateFilter === 'all') return 'all';
    return availableStates.some((s) => s.code === allStateFilter) ? allStateFilter : 'all';
  }, [allStateFilter, availableStates]);

  const priorityProfiles = useMemo(() => {
    if (radiusMode === 'first_daily') {
      return placed.filter((p) => p.profile_priority === 'first');
    }
    if (radiusMode === 'second_daily') {
      return placed.filter((p) => p.profile_priority === 'second');
    }
    if (radiusMode === 'inactive' || radiusMode === 'inactive_daily') {
      return placed.filter((p) => !p.is_active);
    }
    return statusFilteredAllPlaced.filter((p) => {
      if (effectiveAllStateFilter !== 'all') {
        return extractUsStateCode(p.area) === effectiveAllStateFilter;
      }
      return true;
    });
  }, [placed, radiusMode, statusFilteredAllPlaced, effectiveAllStateFilter]);

  const { coverage, coveredToday } = useMemo(() => {
    const byArea = new Map<string, { total: number; covered: number; launches: number }>();
    let coveredCount = 0;
    for (const profile of priorityProfiles) {
      const key = profile.area?.trim() || 'Unassigned';
      const cur = byArea.get(key) ?? { total: 0, covered: 0, launches: 0 };
      cur.total += 1;
      cur.launches += profile.today_launch_count;
      if (profile.launched_today) {
        cur.covered += 1;
        coveredCount += 1;
      }
      byArea.set(key, cur);
    }
    return {
      coverage: Array.from(byArea.entries()).sort(
        (a, b) => b[1].covered - a[1].covered || b[1].total - a[1].total,
      ),
      coveredToday: coveredCount,
    };
  }, [priorityProfiles]);

  const filteredCoverage = useMemo(() => {
    const needle = areaSearch.trim().toLowerCase();
    return coverage.filter(([area, counts]) => {
      if (areaFilter === 'missing' && counts.covered >= counts.total) return false;
      if (areaFilter === 'covered' && counts.covered === 0) return false;
      if (needle && !area.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [coverage, areaFilter, areaSearch]);

  const focusBounds = useMemo(() => {
    if (!selectedArea) return null;
    const matching = priorityProfiles.filter(
      (p) => (p.area?.trim() || 'Unassigned') === selectedArea,
    );
    return computeBounds(matching);
  }, [priorityProfiles, selectedArea]);

  const fitAllBounds = useMemo(() => computeBounds(priorityProfiles), [priorityProfiles]);

  const missingToday = priorityProfiles.length - coveredToday;
  const fullRadiusCount =
    radiusMode === 'all' || radiusMode === 'inactive' ? priorityProfiles.length : coveredToday;

  const handleSelectArea = (area: string) => {
    setSelectedArea(area);
    setFocusTrigger((n) => n + 1);
    setMobileTab('map');
  };

  const handleFitAll = () => {
    setSelectedArea(null);
    setFitAllTrigger((n) => n + 1);
  };

  const tempCoordsText = tempPin ? `${tempPin.lat.toFixed(5)}, ${tempPin.lng.toFixed(5)}` : '';

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
      {/* Page Header */}
      <div className="shrink-0 px-4 md:px-6 pt-4 md:pt-5 pb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text)] leading-tight">
            Coverage Map
          </h1>
          <div className="mt-1 font-mono-tabular text-[12px] text-[var(--muted)]">
            {`${fullRadiusCount} radii · ${coveredToday} covered today · ${missingToday} missing · ${priorityProfiles.length} profiles (PKT ${todayKey})`}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 md:gap-4 text-[12.5px]">
          <span className="inline-flex items-center gap-1.5 text-[var(--muted)]">
            <span
              aria-hidden="true"
              className="inline-block h-[7px] w-[7px] rounded-full"
              style={{ backgroundColor: 'var(--status-olive)' }}
            />
            <span>Covered today</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[var(--muted)]">
            <span
              aria-hidden="true"
              className="inline-block h-[7px] w-[7px] rounded-full"
              style={{ backgroundColor: 'var(--status-stone)' }}
            />
            <span>Missing today</span>
          </span>
          <label className="inline-flex items-center gap-2 pl-3 md:pl-4 border-l border-[var(--hairline)] text-[var(--text)] font-medium cursor-pointer select-none max-md:min-h-[36px]">
            <input
              type="checkbox"
              checked={visuals}
              onChange={toggleVisuals}
              className="h-3.5 w-3.5 rounded accent-[var(--accent)] cursor-pointer"
            />
            <span>Map visuals</span>
          </label>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="shrink-0 px-4 md:px-6 border-b border-[var(--hairline)] overflow-x-auto no-scrollbar">
        <div role="tablist" aria-label="Map coverage views" className="flex items-center gap-5 min-w-max">
          {MAP_MODES.map((tab) => {
            const isActive = radiusMode === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => changeRadiusMode(tab.id)}
                className={`relative py-2.5 max-md:min-h-[44px] inline-flex items-center text-[13px] font-medium whitespace-nowrap cursor-pointer transition-ui ${
                  isActive
                    ? 'text-[var(--accent)] font-semibold'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                <span>{tab.label}</span>
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[var(--accent)]"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* All Profiles Filter Dropdowns (Status & State) */}
      {radiusMode === 'all' && (
        <div className="shrink-0 px-4 md:px-6 py-2 border-b border-[var(--hairline)] bg-[var(--bg)] flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <label
              htmlFor="map-all-status-filter"
              className="text-[12px] font-medium text-[var(--muted)] whitespace-nowrap"
            >
              Status
            </label>
            <select
              id="map-all-status-filter"
              aria-label="Filter All Profiles by status"
              value={allStatusFilter}
              onChange={(e) => {
                setAllStatusFilter(e.target.value as AllProfilesStatusFilter);
                setSelectedArea(null);
                setFitAllTrigger((n) => n + 1);
              }}
              className="h-8 max-md:h-10 rounded-md border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[12.5px] text-[var(--text)] cursor-pointer transition-ui hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
            >
              <option value="all">All (Active & Inactive)</option>
              <option value="active">Active profiles</option>
              <option value="inactive">Inactive profiles</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <label
              htmlFor="map-all-state-filter"
              className="text-[12px] font-medium text-[var(--muted)] whitespace-nowrap"
            >
              State
            </label>
            <select
              id="map-all-state-filter"
              aria-label="Filter All Profiles by state"
              value={effectiveAllStateFilter}
              onChange={(e) => {
                setAllStateFilter(e.target.value);
                setSelectedArea(null);
                setFitAllTrigger((n) => n + 1);
              }}
              className="h-8 max-md:h-10 rounded-md border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-[12.5px] text-[var(--text)] cursor-pointer transition-ui hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-ring)] focus:outline-none"
            >
              <option value="all">
                All states ({statusFilteredAllPlaced.length})
              </option>
              {availableStates.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.label} ({s.count})
                </option>
              ))}
            </select>
          </div>

          {(allStatusFilter !== 'all' || effectiveAllStateFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setAllStatusFilter('all');
                setAllStateFilter('all');
                setSelectedArea(null);
                setFitAllTrigger((n) => n + 1);
              }}
              className="text-[12px] font-medium text-[var(--accent)] hover:underline cursor-pointer px-1 py-1"
            >
              Reset filters
            </button>
          )}
        </div>
      )}

      {/* Mobile Map / Areas Segmented Switcher */}
      <div className="shrink-0 lg:hidden px-4 pt-3 pb-0">
        <div
          role="tablist"
          aria-label="Coverage view switcher"
          className="grid grid-cols-2 rounded-lg border border-[var(--hairline)] bg-[var(--surface-subtle)] p-1 gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'map'}
            onClick={() => setMobileTab('map')}
            className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-md text-[13px] font-medium cursor-pointer transition-ui ${
              mobileTab === 'map'
                ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs border border-[var(--hairline)]'
                : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            <MapIcon size={14} strokeWidth={1.75} />
            <span>Map</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'areas'}
            onClick={() => setMobileTab('areas')}
            className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-md text-[13px] font-medium cursor-pointer transition-ui ${
              mobileTab === 'areas'
                ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs border border-[var(--hairline)]'
                : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            <List size={14} strokeWidth={1.75} />
            <span>Areas</span>
            <span className="font-mono-tabular text-[11.5px] opacity-70">({coverage.length})</span>
          </button>
        </div>
      </div>

      {/* Framed Main Split Work Surface */}
      <div className="flex-1 min-h-0 p-4 md:p-6 overflow-hidden flex flex-col">
        <div
          className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-5 lg:divide-x divide-[var(--hairline)] rounded-xl border border-[var(--hairline)] bg-[var(--surface)] overflow-hidden"
          style={{ boxShadow: 'var(--shadow-xs)' }}
        >
          {/* Left: Interactive Map */}
          <div
            className={`lg:col-span-3 flex-col flex-1 min-h-0 bg-[var(--surface)] ${
              mobileTab === 'map' ? 'flex' : 'hidden lg:flex'
            }`}
          >
            <div className="flex-1 min-h-0 relative">
              {profilesQuery.isError ? (
                <div className="flex h-full min-h-[300px] flex-col items-center justify-center p-8 text-center bg-[var(--surface-subtle)]/50">
                  <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--surface)] border border-[var(--hairline)] text-[var(--status-brick)] mb-3">
                    <AlertCircle size={18} strokeWidth={1.75} />
                  </span>
                  <div className="text-[14px] font-semibold text-[var(--text)]">
                    Could not load coverage profiles
                  </div>
                  <div className="mt-1 max-w-sm text-[12.5px] text-[var(--muted)]">
                    {(profilesQuery.error as Error)?.message || 'Network or permission error.'}
                  </div>
                  <div className="mt-4">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void profilesQuery.refetch()}
                    >
                      <RotateCcw size={13} strokeWidth={1.75} />
                      <span>Retry</span>
                    </Button>
                  </div>
                </div>
              ) : !visuals ? (
                <div className="flex h-full min-h-[300px] flex-col items-center justify-center p-8 text-center bg-[var(--surface-subtle)]/50">
                  <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--surface)] border border-[var(--hairline)] text-[var(--muted)] mb-3">
                    <MapPin size={18} strokeWidth={1.75} />
                  </span>
                  <div className="text-[14px] font-semibold text-[var(--text)]">
                    Map visuals are paused
                  </div>
                  <div className="mt-1 max-w-sm text-[12.5px] text-[var(--muted)]">
                    Enable &quot;Map visuals&quot; above to load OpenStreetMap tiles and 50-mile coverage
                    radii.
                  </div>
                </div>
              ) : profilesQuery.isLoading || !LeafletMap ? (
                <div className="flex h-full min-h-[300px] items-center justify-center text-[13px] text-[var(--muted)]">
                  Loading map...
                </div>
              ) : (
                <LeafletMap
                  placed={priorityProfiles}
                  visuals={visuals}
                  radiusMode={radiusMode}
                  tempPin={tempPin}
                  onMapClick={(lat, lng) => setTempPin({ lat, lng })}
                  focusBounds={focusBounds}
                  focusTrigger={focusTrigger}
                  fitAllBounds={fitAllBounds}
                  fitAllTrigger={fitAllTrigger}
                  visible={mobileTab === 'map'}
                  onCopyCoords={(coords) => void handleCopyCoords(coords)}
                />
              )}
            </div>

            <div className="shrink-0 border-t border-[var(--hairline)] bg-[var(--surface-subtle)]/60 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--muted)]">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                {selectedArea ? (
                  <span className="text-[var(--text)] font-medium truncate">
                    Focused: {selectedArea}
                  </span>
                ) : (
                  <span>
                    {visuals
                      ? 'Click map to drop a 50-mile pin · Resets at 00:00 PKT.'
                      : 'Turn map visuals on to inspect coverage circles and pins.'}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {tempPin && (
                  <>
                    <span className="font-mono-tabular text-[11.5px] text-[var(--text)]">
                      {tempCoordsText}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyCoords(tempCoordsText)}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--hairline)] bg-[var(--surface)] px-2 py-1 text-[11.5px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
                    >
                      <Copy size={12} strokeWidth={1.75} />
                      <span>Copy</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTempPin(null)}
                      className="font-medium text-[var(--status-brick)] hover:underline cursor-pointer px-1 py-1"
                    >
                      Clear pin
                    </button>
                  </>
                )}

                {visuals && priorityProfiles.length > 0 && (
                  <button
                    type="button"
                    onClick={handleFitAll}
                    title="Fit all visible profiles on map"
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--hairline)] bg-[var(--surface)] px-2 py-1 text-[11.5px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-ui"
                  >
                    <Maximize2 size={12} strokeWidth={1.75} />
                    <span>Fit all</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Right: Coverage by Area */}
          <div
            className={`lg:col-span-2 flex-col flex-1 min-h-0 bg-[var(--surface)] overflow-hidden ${
              mobileTab === 'areas' ? 'flex' : 'hidden lg:flex'
            }`}
          >
            <div className="shrink-0 px-4 py-3 border-b border-[var(--hairline)] bg-[var(--surface-subtle)]/60 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[13.5px] font-semibold text-[var(--text)]">
                    Coverage by area
                  </div>
                  <div className="font-mono-tabular text-[11.5px] text-[var(--muted)] mt-0.5">
                    {coveredToday} covered · {missingToday} missing · {coverage.length} areas
                  </div>
                </div>
                {selectedArea && (
                  <button
                    type="button"
                    onClick={handleFitAll}
                    className="text-[11.5px] font-medium text-[var(--accent)] hover:underline cursor-pointer shrink-0"
                  >
                    Show all
                  </button>
                )}
              </div>

              {coverage.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[140px]">
                    <Search
                      size={13}
                      strokeWidth={1.75}
                      className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
                    />
                    <input
                      type="text"
                      value={areaSearch}
                      onChange={(e) => setAreaSearch(e.target.value)}
                      placeholder="Filter areas..."
                      aria-label="Filter coverage areas"
                      className="h-8 max-md:h-9 w-full rounded-md border border-[var(--hairline)] bg-[var(--surface)] pl-8 pr-7 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none transition-ui"
                    />
                    {areaSearch && (
                      <button
                        type="button"
                        aria-label="Clear area filter"
                        onClick={() => setAreaSearch('')}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-[var(--muted)] hover:text-[var(--text)] cursor-pointer"
                      >
                        <X size={12} strokeWidth={1.75} />
                      </button>
                    )}
                  </div>

                  <div
                    role="group"
                    aria-label="Filter areas by coverage"
                    className="inline-flex rounded-md border border-[var(--hairline)] bg-[var(--surface)] p-0.5"
                  >
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'missing', label: 'Missing' },
                        { id: 'covered', label: 'Covered' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setAreaFilter(opt.id)}
                        className={`px-2 py-1 max-md:py-1.5 text-[11.5px] font-medium rounded-[4px] cursor-pointer transition-ui ${
                          areaFilter === opt.id
                            ? 'bg-[var(--surface-selected)] text-[var(--accent)] font-semibold'
                            : 'text-[var(--muted)] hover:text-[var(--text)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {coverage.length === 0 ? (
              <div className="px-4 py-10 text-center text-[13px] text-[var(--muted)]">
                No profiles with coordinates in this view.
              </div>
            ) : filteredCoverage.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <div className="text-[13px] text-[var(--muted)]">
                  No areas match the current filter.
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAreaSearch('');
                    setAreaFilter('all');
                  }}
                  className="mt-2.5 text-[12.5px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  Reset area filter
                </button>
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex flex-col overflow-y-auto divide-y divide-[var(--hairline)]">
                {filteredCoverage.map(([area, counts]) => {
                  const covered = counts.covered > 0;
                  const percent =
                    counts.total > 0 ? Math.round((counts.covered / counts.total) * 100) : 0;
                  const isSelected = selectedArea === area;
                  return (
                    <button
                      key={area}
                      type="button"
                      onClick={() => handleSelectArea(area)}
                      className={`w-full text-left px-4 py-3 max-md:py-3.5 shrink-0 cursor-pointer transition-ui ${
                        isSelected
                          ? 'bg-[var(--surface-selected)]'
                          : 'hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-semibold text-[13px] truncate ${
                            isSelected ? 'text-[var(--accent)]' : 'text-[var(--text)]'
                          }`}
                          title={area}
                        >
                          {area}
                        </span>
                        <span
                          className="font-mono-tabular text-[12px] font-semibold shrink-0"
                          style={{ color: covered ? 'var(--status-olive)' : 'var(--muted)' }}
                        >
                          {percent}%
                        </span>
                      </div>

                      <div className="mt-2 h-1.5 w-full bg-[var(--hairline)] overflow-hidden rounded-full">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${percent}%`,
                            backgroundColor: covered ? 'var(--status-olive)' : 'var(--status-stone)',
                          }}
                        />
                      </div>

                      <div className="mt-2 flex items-center justify-between font-mono-tabular text-[11.5px] text-[var(--muted)]">
                        <span>
                          {counts.covered}/{counts.total} covered
                        </span>
                        <span>
                          {counts.launches} {counts.launches === 1 ? 'launch' : 'launches'} ·{' '}
                          {counts.total - counts.covered} missing
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, MapPin } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { pktDayKey, pktNextMidnight, pktTodayKey } from '../lib/timezone';
import type { BrowserProfile, LaunchHistoryEntry } from '../types/database';
import type { MapRadiusMode, PlacedAccount } from '../components/map/LeafletMap';
import { Button } from '../components/ui/Primitives';

type LeafletMapComponent = ComponentType<{
  placed: PlacedAccount[];
  visuals: boolean;
  radiusMode: MapRadiusMode;
  tempPin?: { lat: number; lng: number } | null;
  onMapClick?: (lat: number, lng: number) => void;
}>;

const MAP_MODES: Array<{ id: MapRadiusMode; label: string }> = [
  { id: 'first_daily', label: '1st Priority Today' },
  { id: 'second_daily', label: '2nd Priority Today' },
  { id: 'all', label: 'All profiles' },
  { id: 'inactive', label: 'Inactive profiles' },
  { id: 'inactive_daily', label: 'Inactive today' },
];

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

export function MapPage() {
  const queryClient = useQueryClient();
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
  const coverageScrollerRef = useRef<HTMLDivElement | null>(null);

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
    try {
      localStorage.setItem(MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage write failure
    }
  };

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
    return placed;
  }, [placed, radiusMode]);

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

  const missingToday = priorityProfiles.length - coveredToday;
  const fullRadiusCount =
    radiusMode === 'all' || radiusMode === 'inactive' ? priorityProfiles.length : coveredToday;

  const scrollCoverage = (direction: -1 | 1) => {
    const node = coverageScrollerRef.current;
    if (!node) return;
    node.scrollBy({ left: direction * Math.round(node.clientWidth * 0.78), behavior: 'smooth' });
  };

  return (
    <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
      {/* Page Header */}
      <div className="shrink-0 px-4 md:px-6 pt-5 pb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text)] leading-tight">
            Coverage Map
          </h1>
          <div className="mt-1 font-mono-tabular text-[12px] text-[var(--muted)]">
            {`${fullRadiusCount} radii · ${coveredToday} covered today · ${missingToday} missing · ${priorityProfiles.length} profiles (PKT ${todayKey})`}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[12.5px]">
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
          <label className="inline-flex items-center gap-2 pl-4 border-l border-[var(--hairline)] text-[var(--text)] font-medium cursor-pointer select-none">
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
                className={`relative py-2.5 text-[13px] font-medium whitespace-nowrap cursor-pointer transition-ui ${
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

      {/* Framed Main Split Work Surface */}
      <div className="flex-1 min-h-0 p-4 md:p-6 overflow-y-auto lg:overflow-hidden flex flex-col">
        <div
          className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-[var(--hairline)] rounded-xl border border-[var(--hairline)] bg-[var(--surface)] overflow-hidden"
          style={{ boxShadow: 'var(--shadow-xs)' }}
        >
          {/* Left: Interactive Map */}
          <div className="lg:col-span-3 flex flex-col min-h-[380px] lg:min-h-0 bg-[var(--surface)]">
            <div className="flex-1 min-h-0 relative">
              {!visuals ? (
                <div className="flex h-full min-h-[340px] flex-col items-center justify-center p-8 text-center bg-[var(--surface-subtle)]/50">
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
                <div className="flex h-full min-h-[340px] items-center justify-center text-[13px] text-[var(--muted)]">
                  Loading map...
                </div>
              ) : (
                <LeafletMap
                  placed={placed}
                  visuals={visuals}
                  radiusMode={radiusMode}
                  tempPin={tempPin}
                  onMapClick={(lat, lng) => setTempPin({ lat, lng })}
                />
              )}
            </div>

            <div className="shrink-0 border-t border-[var(--hairline)] bg-[var(--surface-subtle)]/60 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--muted)]">
              <span>
                {visuals
                  ? 'Click anywhere on the map to drop a temporary 50-mile radius pin. Resets at 00:00 PKT.'
                  : 'Turn map visuals on to inspect coverage circles and profile pins.'}
              </span>
              {tempPin && (
                <button
                  type="button"
                  onClick={() => setTempPin(null)}
                  className="font-medium text-[var(--status-brick)] hover:underline cursor-pointer"
                >
                  Clear temporary radius
                </button>
              )}
            </div>
          </div>

          {/* Right: Coverage by Area */}
          <div className="lg:col-span-2 flex flex-col min-h-0 bg-[var(--surface)] lg:overflow-hidden">
            <div className="shrink-0 px-4 py-3 border-b border-[var(--hairline)] bg-[var(--surface-subtle)]/60 flex items-center justify-between gap-2">
              <div>
                <div className="text-[13.5px] font-semibold text-[var(--text)]">Coverage by area</div>
                <div className="font-mono-tabular text-[11.5px] text-[var(--muted)] mt-0.5">
                  {coveredToday} covered · {missingToday} missing · {coverage.length} areas
                </div>
              </div>
              {coverage.length > 0 && (
                <div className="flex items-center gap-1 lg:hidden">
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label="Scroll coverage areas left"
                    onClick={() => scrollCoverage(-1)}
                  >
                    <ChevronLeft size={14} strokeWidth={1.75} />
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label="Scroll coverage areas right"
                    onClick={() => scrollCoverage(1)}
                  >
                    <ChevronRight size={14} strokeWidth={1.75} />
                  </Button>
                </div>
              )}
            </div>

            {coverage.length === 0 ? (
              <div className="px-4 py-10 text-center text-[13px] text-[var(--muted)]">
                No profiles with coordinates in this view.
              </div>
            ) : (
              <div
                ref={coverageScrollerRef}
                className="flex-1 min-h-0 flex lg:flex-col overflow-x-auto lg:overflow-x-hidden lg:overflow-y-auto divide-x lg:divide-x-0 lg:divide-y divide-[var(--hairline)]"
              >
                {coverage.map(([area, counts]) => {
                  const covered = counts.covered > 0;
                  const percent =
                    counts.total > 0 ? Math.round((counts.covered / counts.total) * 100) : 0;
                  return (
                    <div
                      key={area}
                      className="min-w-[220px] lg:min-w-0 px-4 py-3 shrink-0 hover:bg-[var(--surface-hover)] transition-ui"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[13px] text-[var(--text)] truncate" title={area}>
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
                    </div>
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

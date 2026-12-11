import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CalendarRange, RefreshCw } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { profilePerformanceRange, type PerformancePreset } from '../../lib/timezone';
import type { BrowserProfilePerformanceRow } from '../../types/database';
import { Button, Input } from '../ui/Primitives';

export function ProfilePerformanceTab({ todayKey }: { todayKey: string }) {
  const [preset, setPreset] = useState<PerformancePreset>('today');
  const [customFrom, setCustomFrom] = useState(todayKey);
  const [customTo, setCustomTo] = useState(todayKey);

  const range = useMemo(
    () => profilePerformanceRange(preset, customFrom, customTo, todayKey),
    [customFrom, customTo, preset, todayKey],
  );

  const reportQuery = useQuery<BrowserProfilePerformanceRow[]>({
    queryKey: ['browser_profile_performance', range?.from, range?.to],
    enabled: Boolean(range),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    queryFn: async () => {
      if (!range) return [];
      const { data, error } = await supabase.rpc('browser_profile_performance', {
        _from: range.from,
        _to: range.to,
      });
      if (error) throw error;
      return (data ?? []) as BrowserProfilePerformanceRow[];
    },
  });

  const rows = reportQuery.data ?? [];
  const totals = useMemo(
    () =>
      rows.reduce(
        (acc, row) => ({
          scraped: acc.scraped + Number(row.scraped_posts),
          initialLeads: acc.initialLeads + Number(row.initial_leads),
          contacted: acc.contacted + Number(row.contacted),
          interested: acc.interested + Number(row.interested),
        }),
        { scraped: 0, initialLeads: 0, contacted: 0, interested: 0 },
      ),
    [rows],
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Controls & Inline Summary */}
      <div className="shrink-0 px-3 md:px-4 py-2.5 border-b border-[var(--hairline)] space-y-2 bg-[var(--bg)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-[12.5px] font-medium text-[var(--text)]">
              Launched profiles in PKT window
            </span>
            <span className="font-mono-tabular text-[12px] text-[var(--muted)]">
              {`${rows.length} launched · ${totals.scraped.toLocaleString()} scraped · ${totals.initialLeads.toLocaleString()} initial leads · ${totals.contacted.toLocaleString()} contacted · ${totals.interested.toLocaleString()} interested`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <CalendarRange size={13} strokeWidth={1.5} className="text-[var(--muted)] mr-0.5" />
            {(
              [
                ['today', 'Today'],
                ['week', '7 days'],
                ['month', '30 days'],
                ['custom', 'Custom'],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant={preset === value ? 'primary' : 'secondary'}
                onClick={() => setPreset(value)}
              >
                {label}
              </Button>
            ))}
            <Button
              size="sm"
              variant="secondary"
              disabled={!range || reportQuery.isFetching}
              onClick={() => void reportQuery.refetch()}
            >
              <RefreshCw
                size={13}
                strokeWidth={1.5}
                className={reportQuery.isFetching ? 'animate-spin' : ''}
              />
              <span>Refresh</span>
            </Button>
          </div>
        </div>

        {preset === 'custom' && (
          <div className="flex flex-wrap items-end gap-3 pt-1">
            <div>
              <label className="mb-1 block text-[11px] text-[var(--muted)]">From (PKT)</label>
              <Input
                type="date"
                value={customFrom}
                max={customTo || todayKey}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="h-7 w-[150px] font-mono-tabular text-[12px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-[var(--muted)]">To (PKT)</label>
              <Input
                type="date"
                value={customTo}
                min={customFrom}
                max={todayKey}
                onChange={(e) => setCustomTo(e.target.value)}
                className="h-7 w-[150px] font-mono-tabular text-[12px]"
              />
            </div>
            {!range && (
              <span className="text-[12px] text-[var(--status-brick)] pb-1">
                Choose a valid start and end date.
              </span>
            )}
          </div>
        )}
      </div>

      {/* Table */}
      <div className="flex-1 min-h-0 overflow-auto bg-[var(--bg)]">
        <table className="w-full border-collapse text-[12.5px] tabular-nums min-w-[820px]">
          <thead className="sticky top-0 z-10 bg-[var(--bg)]">
            <tr className="h-[34px] border-b border-[var(--hairline)] text-left text-[11.5px] font-medium text-[var(--muted)]">
              <th className="px-3">Profile</th>
              <th className="px-3">Area</th>
              <th className="px-3">Priority</th>
              <th className="px-3 text-right">Launches</th>
              <th className="px-3 text-right">Scraped</th>
              <th className="px-3 text-right">Initial Leads</th>
              <th className="px-3 text-right">Contacted</th>
              <th className="px-3 text-right">Interested</th>
              <th className="px-3">Top Service</th>
            </tr>
          </thead>
          <tbody>
            {reportQuery.isLoading && !reportQuery.data && (
              <tr className="h-[36px] border-b border-[var(--hairline)]">
                <td colSpan={9} className="px-3 text-[var(--muted)]">
                  Loading performance...
                </td>
              </tr>
            )}
            {reportQuery.isError && (
              <tr className="h-[36px] border-b border-[var(--hairline)]">
                <td colSpan={9} className="px-3 text-[var(--status-brick)]">
                  {(reportQuery.error as Error).message}
                </td>
              </tr>
            )}
            {!reportQuery.isLoading && !reportQuery.isError && rows.length === 0 && (
              <tr className="h-[36px] border-b border-[var(--hairline)]">
                <td colSpan={9} className="px-3 text-[var(--muted)]">
                  No profiles were launched in this PKT date range.
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr
                key={row.profile_id}
                className="h-[36px] border-b border-[var(--hairline)] hover:bg-[var(--surface-hover)]"
              >
                <td className="px-3">
                  <span className="font-medium text-[var(--text)]">{row.profile_name}</span>
                  <span className="ml-2 font-mono-tabular text-[11px] text-[var(--muted)]">
                    #{row.ix_profile_id}
                  </span>
                </td>
                <td className="px-3 text-[var(--muted)]">{row.account_area || '—'}</td>
                <td className="px-3 text-[12px]">
                  {row.profile_priority === 'first' ? (
                    <span style={{ color: 'var(--status-ochre)' }}>1st Priority</span>
                  ) : row.profile_priority === 'second' ? (
                    <span style={{ color: 'var(--status-slate)' }}>2nd Priority</span>
                  ) : (
                    <span className="text-[var(--muted)]">No priority</span>
                  )}
                </td>
                <td className="px-3 text-right font-mono-tabular">{Number(row.launch_count).toLocaleString()}</td>
                <td className="px-3 text-right font-mono-tabular">{Number(row.scraped_posts).toLocaleString()}</td>
                <td className="px-3 text-right font-mono-tabular">{Number(row.initial_leads).toLocaleString()}</td>
                <td className="px-3 text-right font-mono-tabular">{Number(row.contacted).toLocaleString()}</td>
                <td className="px-3 text-right font-mono-tabular">{Number(row.interested).toLocaleString()}</td>
                <td className="px-3 font-mono-tabular text-[12px]">{row.top_service || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

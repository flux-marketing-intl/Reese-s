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
      <div className="shrink-0 px-4 md:px-6 py-3 space-y-3 bg-[var(--bg)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-[13px] font-semibold text-[var(--text)]">
              Launched profiles in PKT window
            </span>
            <span className="font-mono-tabular text-[12px] text-[var(--muted)]">
              {`${rows.length} launched · ${totals.scraped.toLocaleString()} scraped · ${totals.initialLeads.toLocaleString()} initial leads · ${totals.contacted.toLocaleString()} contacted · ${totals.interested.toLocaleString()} interested`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <CalendarRange size={14} strokeWidth={1.75} className="text-[var(--muted)] mr-1" />
            <div className="inline-flex items-center rounded-lg border border-[var(--hairline)] bg-[var(--surface-subtle)] p-0.5">
              {(
                [
                  ['today', 'Today'],
                  ['week', '7 days'],
                  ['month', '30 days'],
                  ['custom', 'Custom'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setPreset(value)}
                  className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-ui cursor-pointer whitespace-nowrap ${
                    preset === value
                      ? 'bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-xs)]'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <Button
              size="sm"
              variant="secondary"
              disabled={!range || reportQuery.isFetching}
              onClick={() => void reportQuery.refetch()}
            >
              <RefreshCw
                size={13}
                strokeWidth={1.75}
                className={reportQuery.isFetching ? 'animate-spin' : ''}
              />
              <span>Refresh</span>
            </Button>
          </div>
        </div>

        {preset === 'custom' && (
          <div className="flex flex-wrap items-end gap-3 pt-1">
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">
                From (PKT)
              </label>
              <Input
                type="date"
                value={customFrom}
                max={customTo || todayKey}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="h-8 w-[156px] font-mono-tabular text-[12px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--muted)]">
                To (PKT)
              </label>
              <Input
                type="date"
                value={customTo}
                min={customFrom}
                max={todayKey}
                onChange={(e) => setCustomTo(e.target.value)}
                className="h-8 w-[156px] font-mono-tabular text-[12px]"
              />
            </div>
            {!range && (
              <span className="text-[12.5px] text-[var(--status-brick)] pb-1">
                Choose a valid start and end date.
              </span>
            )}
          </div>
        )}
      </div>

      {/* Framed Performance Table */}
      <div className="flex-1 min-h-0 px-4 md:px-6 pb-4 flex flex-col">
        <div
          className="flex-1 min-h-0 overflow-auto rounded-xl border border-[var(--hairline)] bg-[var(--surface)]"
          style={{ boxShadow: 'var(--shadow-xs)' }}
        >
          <table className="w-full border-collapse text-[13px] tabular-nums min-w-[820px]">
            <thead className="sticky top-0 z-10 bg-[var(--surface-subtle)]">
              <tr className="h-[40px] border-b border-[var(--hairline)] text-left text-[12px] font-semibold text-[var(--muted)]">
                <th className="px-3.5">Profile</th>
                <th className="px-3.5">Area</th>
                <th className="px-3.5">Priority</th>
                <th className="px-3.5 text-right">Launches</th>
                <th className="px-3.5 text-right">Scraped</th>
                <th className="px-3.5 text-right">Initial Leads</th>
                <th className="px-3.5 text-right">Contacted</th>
                <th className="px-3.5 text-right">Interested</th>
                <th className="px-3.5">Top Service</th>
              </tr>
            </thead>
            <tbody>
              {reportQuery.isLoading && !reportQuery.data && (
                <tr className="h-[44px] border-b border-[var(--hairline)]">
                  <td colSpan={9} className="px-3.5 text-[var(--muted)]">
                    Loading performance...
                  </td>
                </tr>
              )}
              {reportQuery.isError && (
                <tr className="h-[44px] border-b border-[var(--hairline)]">
                  <td colSpan={9} className="px-3.5 text-[var(--status-brick)]">
                    {(reportQuery.error as Error).message}
                  </td>
                </tr>
              )}
              {!reportQuery.isLoading && !reportQuery.isError && rows.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-[var(--muted)]">
                    No profiles were launched in this PKT date range.
                  </td>
                </tr>
              )}
              {rows.map((row) => (
                <tr
                  key={row.profile_id}
                  className="h-[42px] border-b border-[var(--hairline)] last:border-b-0 hover:bg-[var(--surface-hover)] transition-colors duration-100"
                >
                  <td className="px-3.5">
                    <span className="font-medium text-[var(--text)]">{row.profile_name}</span>
                    <span className="ml-2 font-mono-tabular text-[11.5px] text-[var(--muted)]">
                      #{row.ix_profile_id}
                    </span>
                  </td>
                  <td className="px-3.5 text-[var(--muted)]">{row.account_area || '—'}</td>
                  <td className="px-3.5 text-[12.5px] font-medium">
                    {row.profile_priority === 'first' ? (
                      <span style={{ color: 'var(--status-ochre)' }}>1st Priority</span>
                    ) : row.profile_priority === 'second' ? (
                      <span style={{ color: 'var(--status-slate)' }}>2nd Priority</span>
                    ) : (
                      <span className="text-[var(--muted)]">No priority</span>
                    )}
                  </td>
                  <td className="px-3.5 text-right font-mono-tabular">
                    {Number(row.launch_count).toLocaleString()}
                  </td>
                  <td className="px-3.5 text-right font-mono-tabular">
                    {Number(row.scraped_posts).toLocaleString()}
                  </td>
                  <td className="px-3.5 text-right font-mono-tabular">
                    {Number(row.initial_leads).toLocaleString()}
                  </td>
                  <td className="px-3.5 text-right font-mono-tabular">
                    {Number(row.contacted).toLocaleString()}
                  </td>
                  <td className="px-3.5 text-right font-mono-tabular">
                    {Number(row.interested).toLocaleString()}
                  </td>
                  <td className="px-3.5 font-mono-tabular text-[12px]">{row.top_service || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

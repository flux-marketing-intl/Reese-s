import type { LeadStatus, RawPostStatus } from '../../types/database';

type AnyStatus = RawPostStatus | LeadStatus | string;

const STATUS_COLOR_MAP: Record<string, string> = {
  // Raw Post statuses
  New: 'var(--status-ochre)',
  Qualified: 'var(--status-olive)',
  'Not a lead': 'var(--status-brick)',

  // Initial Lead statuses
  'New to Contact': 'var(--status-ochre)',
  Sent: 'var(--status-slate)',
  'No response back': 'var(--status-stone)',
  Interested: 'var(--status-olive)',
  'Not Interested': 'var(--status-brick)',
  Irrelevant: 'var(--status-stone)',
  'Need Follow Up': 'var(--status-ochre)',
  'Wrong Number': 'var(--status-brick)',
  Duplicate: 'var(--status-stone)',

  // User statuses
  Active: 'var(--status-olive)',
  Inactive: 'var(--status-stone)',

  // Auto AI run outcomes
  started: 'var(--status-ochre)',
  completed: 'var(--status-olive)',
  failed: 'var(--status-brick)',
  stale: 'var(--status-brick)',
};

export function getStatusColor(status: AnyStatus): string {
  return STATUS_COLOR_MAP[status] ?? 'var(--status-stone)';
}

export function StatusDot({
  status,
  className = '',
}: {
  status: AnyStatus;
  className?: string;
}) {
  const color = getStatusColor(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] font-medium text-[var(--text)] ${className}`}
    >
      <span
        aria-hidden="true"
        className="inline-block h-[7px] w-[7px] shrink-0 rounded-full"
        style={{ backgroundColor: color }}
      />
      <span>{status}</span>
    </span>
  );
}

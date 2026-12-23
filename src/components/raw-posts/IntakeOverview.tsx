import {
  ArrowUpRight,
  CircleOff,
  Copy,
  Inbox,
  PhoneOff,
  UserCheck,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { RawPostSection, RawPostSummary } from '../../types/database';

const STAGES = [
  { section: 'All Posts', label: 'Intake', icon: Inbox, tone: 'intake' },
  { section: 'Initial Leads', label: 'Converted', icon: UserCheck, tone: 'converted' },
  { section: 'Duplicate', label: 'Duplicates', icon: Copy, tone: 'duplicate' },
  { section: 'Wrong Posts', label: 'Wrong posts', icon: CircleOff, tone: 'wrong' },
  { section: 'Number Not Found', label: 'No phone', icon: PhoneOff, tone: 'phone' },
] as const;

const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
const fullDayLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

interface IntakeOverviewProps {
  section: RawPostSection;
  onSectionChange: (section: RawPostSection) => void;
  summary?: RawPostSummary;
  summaryError: boolean;
  onRetry: () => void;
  onDaySelect: (date: string) => void;
  selectedDay: string | null;
  status: ReactNode;
}

export function IntakeOverview({
  section,
  onSectionChange,
  summary,
  summaryError,
  onRetry,
  onDaySelect,
  selectedDay,
  status,
}: IntakeOverviewProps) {
  const days = summary?.capture_days ?? [];
  const maxCount = Math.max(1, ...days.map(({ count }) => count));

  return (
    <section className="intake-overview" aria-labelledby="intake-title">
      <div className="intake-masthead">
        <div className="intake-headline min-w-0">
          <h1 id="intake-title">Lead intake</h1>
          <div className="intake-metrics">
            <span><strong>{summary?.captured_today?.toLocaleString() ?? '—'}</strong> captured today</span>
            <span><strong>{summary?.total?.toLocaleString() ?? '—'}</strong> total posts</span>
          </div>
          <div className="intake-status">{status}</div>
          {summaryError && (
            <button type="button" onClick={onRetry} className="intake-retry">
              Counts unavailable. Retry
            </button>
          )}
        </div>
        {days.length > 0 && (
          <div className="intake-cadence">
            <h2>Captures · last 7 days</h2>
            <div className="intake-cadence-bars">
              {days.map(({ date, count }) => {
                const day = new Date(`${date}T00:00:00Z`);
                const label = `${fullDayLabel.format(day)} · ${count.toLocaleString()} captured`;
                return (
                  <button
                    key={date}
                    type="button"
                    aria-label={`Filter posts for ${label}`}
                    aria-pressed={selectedDay === date}
                    title={label}
                    onClick={() => onDaySelect(date)}
                  >
                    <span className="intake-cadence-track" aria-hidden="true">
                      <span style={{ height: `max(2px, ${(count / maxCount) * 100}%)` }} />
                    </span>
                    <span aria-hidden="true">{dayLabel.format(day).slice(0, 2)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <Link to="/initial-leads" className="intake-leads-link">
          Lead register <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </div>
      <div className="intake-stages" role="group" aria-label="Raw post queues">
        {STAGES.map(({ section: stage, label, icon: Icon, tone }) => (
          <button
            key={stage}
            type="button"
            className="intake-stage"
            data-tone={tone}
            title={stage}
            aria-pressed={stage === section}
            onClick={() => onSectionChange(stage)}
          >
            <Icon size={16} strokeWidth={1.7} aria-hidden="true" />
            <span>{label}</span>
            <strong>{summary?.sections?.[stage]?.toLocaleString() ?? '—'}</strong>
          </button>
        ))}
      </div>
    </section>
  );
}

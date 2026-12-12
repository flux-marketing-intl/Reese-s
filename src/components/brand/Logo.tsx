import { WORDMARK_PATH, WORDMARK_VIEWBOX } from './LogoOptions';

const MARK_PATHS = [
  { d: 'M4 4H10V28H4Z', tone: 'ink' as const },
  { d: 'M14 4H22A6 6 0 0 1 22 16H14V12H22A2 2 0 0 0 22 8H14Z', tone: 'ink' as const },
  { d: 'M14 20H22L28 28H20Z', tone: 'accent' as const },
];

export interface LogoProps {
  size?: number;
  className?: string;
  'aria-label'?: string;
}

export function LogoMark({
  size = 24,
  className = '',
  'aria-label': ariaLabel = "Reese's",
}: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      role="img"
      aria-label={ariaLabel}
      className={`shrink-0 ${className}`.trim()}
    >
      {MARK_PATHS.map((p, idx) => (
        <path
          key={idx}
          d={p.d}
          fill={p.tone === 'ink' ? 'currentColor' : 'var(--accent, #2563EB)'}
        />
      ))}
    </svg>
  );
}

export function LogoLockup({
  size = 24,
  className = '',
  'aria-label': ariaLabel = "Reese's",
}: LogoProps) {
  const width = Math.round((size * 122) / 32);
  return (
    <svg
      width={width}
      height={size}
      viewBox={WORDMARK_VIEWBOX}
      fill="none"
      role="img"
      aria-label={ariaLabel}
      className={`shrink-0 ${className}`.trim()}
    >
      {MARK_PATHS.map((p, idx) => (
        <path
          key={idx}
          d={p.d}
          fill={p.tone === 'ink' ? 'currentColor' : 'var(--accent, #2563EB)'}
        />
      ))}
      <path d={WORDMARK_PATH} fill="currentColor" />
    </svg>
  );
}

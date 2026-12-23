import { useLocation } from 'react-router-dom';
import { Menu, Moon, Search, Sun } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { LogoMark } from './brand/Logo';

interface TopBarProps {
  onOpenCommandPalette: () => void;
  onOpenMobileMenu: () => void;
}

const ROUTE_BREADCRUMBS: Record<string, { section: string; label: string }> = {
  '/raw-posts': { section: 'Lead operations', label: 'Raw Posts' },
  '/initial-leads': { section: 'Lead operations', label: 'Initial Leads' },
  '/technicians': { section: 'Lead operations', label: 'Technicians' },
  '/browser-profiles': { section: 'Lead operations', label: 'Browser Profiles' },
  '/map': { section: 'Lead operations', label: 'Coverage Map' },
  '/settings': { section: 'Administration', label: 'Settings' },
};

export function TopBar({ onOpenCommandPalette, onOpenMobileMenu }: TopBarProps) {
  const { theme, toggleTheme } = useTheme();
  const { pathname } = useLocation();
  const crumb = ROUTE_BREADCRUMBS[pathname] ?? { section: 'Workspace', label: "Reese's" };

  return (
    <header className="sticky top-0 z-30 flex h-[56px] w-full shrink-0 items-center justify-between gap-4 border-b border-[var(--hairline)] bg-[var(--surface)]/90 px-4 md:px-6 backdrop-blur-md">
      {/* Left: Mobile Menu + Breadcrumb */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="inline-flex md:hidden h-11 w-11 -ml-2 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-ui cursor-pointer"
        >
          <Menu size={19} strokeWidth={1.75} />
        </button>

        <LogoMark size={22} className="md:hidden text-[var(--text)]" />

        <div className="flex items-center gap-2 min-w-0 text-[13px]">
          <span className="hidden sm:inline text-[var(--muted)] whitespace-nowrap">
            {crumb.section}
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-[var(--border-strong)]">
            /
          </span>
          <span className="font-semibold text-[var(--text)] truncate">{crumb.label}</span>
        </div>
      </div>

      {/* Right: Command Search + Theme Toggle */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Open command palette"
          className="inline-flex h-9 max-md:h-11 max-md:w-11 max-md:px-0 max-md:justify-center items-center gap-3 rounded-lg border border-[var(--hairline)] bg-[var(--bg)] px-3 text-[12.5px] text-[var(--muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)] transition-ui cursor-pointer whitespace-nowrap"
        >
          <span className="inline-flex items-center gap-2">
            <Search size={15} strokeWidth={1.75} />
            <span className="hidden md:inline">Quick search...</span>
          </span>
          <kbd className="hidden md:inline-flex items-center rounded border border-[var(--hairline)] bg-[var(--surface)] px-1.5 py-0.5 font-mono-tabular text-[10.5px] text-[var(--muted)]">
            Ctrl K
          </kbd>
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
          title={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
          className="inline-flex h-9 w-9 max-md:h-11 max-md:w-11 items-center justify-center rounded-lg border border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-ui cursor-pointer"
        >
          {theme === 'light' ? (
            <Moon size={16} strokeWidth={1.75} />
          ) : (
            <Sun size={16} strokeWidth={1.75} />
          )}
        </button>
      </div>
    </header>
  );
}

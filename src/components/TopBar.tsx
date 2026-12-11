import { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Dialog from '@radix-ui/react-dialog';
import { Menu, Moon, Search, Sun, X, ChevronDown, LogOut } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { LogoLockup, LogoMark } from './brand/Logo';

interface TopBarProps {
  onOpenCommandPalette: () => void;
}

export function TopBar({ onOpenCommandPalette }: TopBarProps) {
  const { profile, role, isAdmin, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const navigate = useNavigate();

  const navItems = [
    { to: '/raw-posts', label: 'Raw Posts' },
    { to: '/initial-leads', label: 'Initial Leads' },
    { to: '/technicians', label: 'Technicians' },
    { to: '/browser-profiles', label: 'Browser Profiles' },
    { to: '/map', label: 'Map' },
    ...(isAdmin ? [{ to: '/settings', label: 'Settings' }] : []),
  ];

  const roleLabel = role === 'admin' ? 'Admin' : 'Lead Updater';

  return (
    <header className="sticky top-0 z-30 h-[44px] w-full shrink-0 border-b border-[var(--hairline)] bg-[var(--bg)]">
      <div className="flex h-full items-center justify-between px-3 md:px-4">
        {/* Left: Wordmark + Desktop Nav */}
        <div className="flex items-center gap-5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open navigation menu"
            className="inline-flex md:hidden h-10 w-10 -ml-2 items-center justify-center rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]"
          >
            <Menu size={16} strokeWidth={1.5} />
          </button>

          <NavLink
            to="/raw-posts"
            aria-label="Reese's"
            className="inline-flex items-center text-[var(--text)] no-underline whitespace-nowrap"
          >
            <LogoMark size={24} className="md:hidden" />
            <LogoLockup size={24} className="hidden md:inline-block" />
          </NavLink>

          <nav aria-label="Main navigation" className="hidden md:flex items-center gap-1 h-[44px]">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `relative flex h-[44px] items-center px-2.5 text-[12.5px] font-medium no-underline transition-ui whitespace-nowrap ${
                    isActive
                      ? 'text-[var(--text)]'
                      : 'text-[var(--muted)] hover:text-[var(--text)]'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span>{item.label}</span>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 left-2.5 right-2.5 h-[2px] bg-[var(--accent)]"
                      />
                    )}
                  </>
                )}
              </NavLink>
            ))}
          </nav>
        </div>

        {/* Right: Command Palette, Theme Toggle, User Menu */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            aria-label="Open command palette"
            className="inline-flex h-7 max-md:h-10 max-md:min-w-[40px] max-md:justify-center items-center gap-2 rounded-[4px] border border-[var(--hairline)] bg-[var(--surface)] px-2 max-md:px-2.5 text-[12px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
          >
            <Search size={14} strokeWidth={1.5} />
            <span className="hidden sm:inline">Search</span>
            <kbd className="hidden sm:inline font-mono-tabular text-[11px] text-[var(--muted)]">
              Ctrl K
            </kbd>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
            title={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
            className="inline-flex h-7 w-7 max-md:h-10 max-md:w-10 items-center justify-center rounded-[4px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer"
          >
            {theme === 'light' ? (
              <Moon size={14} strokeWidth={1.5} />
            ) : (
              <Sun size={14} strokeWidth={1.5} />
            )}
          </button>

          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="User menu"
                className="inline-flex h-7 max-md:h-10 items-center gap-1.5 rounded-[4px] px-2 text-[12.5px] text-[var(--text)] hover:bg-[var(--surface-hover)] transition-ui cursor-pointer max-w-[180px]"
              >
                <span className="truncate font-medium">
                  {profile?.full_name || profile?.email || 'Account'}
                </span>
                <ChevronDown size={14} strokeWidth={1.5} className="shrink-0 text-[var(--muted)]" />
              </button>
            </DropdownMenu.Trigger>

            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={6}
                className="z-50 min-w-[200px] rounded-[4px] border border-[var(--hairline)] bg-[var(--surface)] p-1 text-[12.5px] text-[var(--text)]"
                style={{ boxShadow: 'var(--shadow-float)' }}
              >
                <div className="px-2.5 py-2 border-b border-[var(--hairline)]">
                  <div className="font-medium truncate">{profile?.full_name}</div>
                  <div className="font-mono-tabular text-[11px] text-[var(--muted)] truncate">
                    {profile?.email}
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--muted)]">{roleLabel}</div>
                </div>
                <DropdownMenu.Item
                  onSelect={() => {
                    void signOut().then(() => navigate('/login'));
                  }}
                  className="mt-1 flex cursor-pointer items-center gap-2 rounded-[4px] px-2.5 py-1.5 max-md:py-2.5 text-[12.5px] text-[var(--text)] outline-none data-[highlighted]:bg-[var(--surface-hover)]"
                >
                  <LogOut size={14} strokeWidth={1.5} className="text-[var(--muted)]" />
                  <span>Sign out</span>
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>

      {/* Mobile Nav Sheet (< 768px) */}
      <Dialog.Root open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30 md:hidden" />
          <Dialog.Content
            aria-label="Mobile navigation"
            className="fixed inset-y-0 left-0 z-50 w-[260px] border-r border-[var(--hairline)] bg-[var(--surface)] p-3 md:hidden flex flex-col justify-between"
            style={{ boxShadow: 'var(--shadow-float)' }}
          >
            <div>
              <div className="flex items-center justify-between pb-3 border-b border-[var(--hairline)]">
                <LogoLockup size={22} className="text-[var(--text)]" />
                <Dialog.Close asChild>
                  <button
                    type="button"
                    aria-label="Close navigation"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-[4px] text-[var(--muted)] hover:text-[var(--text)]"
                  >
                    <X size={16} strokeWidth={1.5} />
                  </button>
                </Dialog.Close>
              </div>
              <nav className="mt-2 flex flex-col gap-0.5">
                {navItems.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      `flex min-h-[40px] items-center px-2.5 text-[13px] font-medium no-underline rounded-[4px] ${
                        isActive
                          ? 'text-[var(--text)] border-l-2 border-[var(--accent)] bg-[var(--surface-hover)] rounded-l-none'
                          : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]'
                      }`
                    }
                  >
                    {item.label}
                  </NavLink>
                ))}
              </nav>
            </div>
            <div className="border-t border-[var(--hairline)] pt-3 text-[12px] text-[var(--muted)]">
              <div className="font-medium text-[var(--text)]">{profile?.full_name}</div>
              <div>{roleLabel}</div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </header>
  );
}

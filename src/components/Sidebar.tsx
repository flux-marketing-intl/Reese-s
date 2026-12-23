import { NavLink, useNavigate } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Tooltip from '@radix-ui/react-tooltip';
import {
  ChevronsUpDown,
  Globe,
  Inbox,
  LogOut,
  Map as MapIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { LogoLockup, LogoMark } from './brand/Logo';

interface NavItem {
  to: string;
  label: string;
  icon: typeof Inbox;
}

const WORKSPACE_ITEMS: NavItem[] = [
  { to: '/raw-posts', label: 'Raw Posts', icon: Inbox },
  { to: '/initial-leads', label: 'Initial Leads', icon: UserCheck },
  { to: '/technicians', label: 'Technicians', icon: Wrench },
  { to: '/browser-profiles', label: 'Browser Profiles', icon: Globe },
  { to: '/map', label: 'Coverage Map', icon: MapIcon },
];

const ADMIN_ITEMS: NavItem[] = [{ to: '/settings', label: 'Settings', icon: Settings }];

function getInitials(name?: string | null, email?: string | null): string {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  mobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
}

export function Sidebar({
  collapsed,
  onToggleCollapsed,
  mobileOpen,
  onMobileOpenChange,
}: SidebarProps) {
  const { profile, role, isAdmin, signOut } = useAuth();
  const navigate = useNavigate();

  const roleLabel = role === 'admin' ? 'Admin' : 'Lead Updater';
  const displayName = profile?.full_name || profile?.email || 'Account';
  const initials = getInitials(profile?.full_name, profile?.email);

  const renderNavLink = (item: NavItem, isCollapsed: boolean, onClick?: () => void) => {
    const Icon = item.icon;
    const linkEl = (
      <NavLink
        key={item.to}
        to={item.to}
        onClick={onClick}
        className={({ isActive }) =>
          `group flex items-center ${
            isCollapsed
              ? 'justify-center px-0 h-10 w-10 mx-auto'
              : 'gap-2.5 px-3 h-10 max-md:min-h-[44px] w-full'
          } rounded-lg text-[13px] font-medium no-underline transition-ui whitespace-nowrap ${
            isActive
              ? 'nav-current bg-[var(--surface-selected)] text-[var(--accent)] font-semibold'
              : 'text-[var(--text-secondary)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)]'
          }`
        }
      >
        {({ isActive }) => (
          <>
            <Icon
              size={17}
              strokeWidth={isActive ? 2 : 1.75}
              className={`shrink-0 ${
                isActive
                  ? 'text-[var(--accent)]'
                  : 'text-[var(--muted)] group-hover:text-[var(--text)]'
              }`}
            />
            {!isCollapsed && <span className="truncate">{item.label}</span>}
          </>
        )}
      </NavLink>
    );

    if (!isCollapsed) return linkEl;

    return (
      <Tooltip.Root key={item.to}>
        <Tooltip.Trigger asChild>{linkEl}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="right"
            sideOffset={10}
            className="z-50 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--text)]"
            style={{ boxShadow: 'var(--shadow-float)' }}
          >
            {item.label}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    );
  };

  return (
    <Tooltip.Provider delayDuration={200}>
      {/* Desktop Collapsible Sidebar */}
      <aside
        aria-label="Primary sidebar"
        className={`hidden md:flex h-full shrink-0 flex-col border-r border-[var(--hairline)] bg-[var(--sidebar-bg)] transition-[width] duration-200 ease-out select-none ${
          collapsed ? 'w-[68px]' : 'w-[214px]'
        }`}
      >
        {/* Brand & Collapse Header */}
        <div
          className={`flex h-[56px] shrink-0 items-center border-b border-[var(--hairline)] ${
            collapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <NavLink
            to="/raw-posts"
            aria-label="Reese's"
            className="inline-flex items-center text-[var(--text)] no-underline whitespace-nowrap"
          >
            {collapsed ? <LogoMark size={26} /> : <LogoLockup size={25} />}
          </NavLink>

          {!collapsed && (
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-ui cursor-pointer"
            >
              <PanelLeftClose size={16} strokeWidth={1.75} />
            </button>
          )}
        </div>

        {/* Navigation Links */}
        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          <div>
            {!collapsed && (
              <div className="mb-1.5 px-3 text-[11px] font-semibold tracking-wide text-[var(--muted)]">
                Lead operations
              </div>
            )}
            <nav aria-label="Workspace navigation" className="space-y-1">
              {WORKSPACE_ITEMS.map((item) => renderNavLink(item, collapsed))}
            </nav>
          </div>

          {isAdmin && (
            <div>
              {!collapsed ? (
                <div className="mb-1.5 px-3 text-[11px] font-semibold tracking-wide text-[var(--muted)]">
                  Administration
                </div>
              ) : (
                <div className="mx-3 my-2 h-px bg-[var(--hairline)]" />
              )}
              <nav aria-label="Administration navigation" className="space-y-1">
                {ADMIN_ITEMS.map((item) => renderNavLink(item, collapsed))}
              </nav>
            </div>
          )}
        </div>

        {/* Expand button when collapsed */}
        {collapsed && (
          <div className="px-3 pb-2 flex justify-center">
            <Tooltip.Root>
              <Tooltip.Trigger asChild>
                <button
                  type="button"
                  onClick={onToggleCollapsed}
                  aria-label="Expand sidebar"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] transition-ui cursor-pointer"
                >
                  <PanelLeftOpen size={16} strokeWidth={1.75} />
                </button>
              </Tooltip.Trigger>
              <Tooltip.Portal>
                <Tooltip.Content
                  side="right"
                  sideOffset={10}
                  className="z-50 rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--text)]"
                  style={{ boxShadow: 'var(--shadow-float)' }}
                >
                  Expand sidebar
                </Tooltip.Content>
              </Tooltip.Portal>
            </Tooltip.Root>
          </div>
        )}

        {/* User Profile Footer */}
        <div className="shrink-0 border-t border-[var(--hairline)] p-2.5">
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Account menu"
                className={`flex w-full items-center rounded-lg p-1.5 text-left transition-ui hover:bg-[var(--surface-hover)] cursor-pointer ${
                  collapsed ? 'justify-center' : 'gap-2.5'
                }`}
              >
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-subtle)] text-[12px] font-semibold text-[var(--accent)]">
                  {initials}
                </span>
                {!collapsed && (
                  <>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] font-semibold text-[var(--text)] leading-tight">
                        {displayName}
                      </div>
                      <div className="truncate text-[11px] text-[var(--muted)] leading-tight mt-0.5">
                        {roleLabel}
                      </div>
                    </div>
                    <ChevronsUpDown
                      size={14}
                      strokeWidth={1.75}
                      className="shrink-0 text-[var(--muted)]"
                    />
                  </>
                )}
              </button>
            </DropdownMenu.Trigger>

            <DropdownMenu.Portal>
              <DropdownMenu.Content
                side={collapsed ? 'right' : 'top'}
                align={collapsed ? 'end' : 'start'}
                sideOffset={8}
                className="z-50 min-w-[224px] rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-1.5 text-[13px] text-[var(--text)]"
                style={{ boxShadow: 'var(--shadow-float)' }}
              >
                <div className="px-2.5 py-2 border-b border-[var(--hairline)]">
                  <div className="font-semibold text-[13px] truncate">{displayName}</div>
                  {profile?.email && (
                    <div className="font-mono-tabular text-[11px] text-[var(--muted)] truncate mt-0.5">
                      {profile.email}
                    </div>
                  )}
                  <div className="mt-1 text-[11px] font-medium text-[var(--accent)]">
                    {roleLabel}
                  </div>
                </div>
                <DropdownMenu.Item
                  onSelect={() => {
                    void signOut().then(() => navigate('/login'));
                  }}
                  className="mt-1 flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[12.5px] font-medium text-[var(--status-brick)] outline-none data-[highlighted]:bg-[var(--surface-hover)]"
                >
                  <LogOut size={14} strokeWidth={1.75} />
                  <span>Sign out</span>
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </aside>

      {/* Mobile Navigation Sheet (< 768px) */}
      <Dialog.Root open={mobileOpen} onOpenChange={onMobileOpenChange}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px] md:hidden" />
          <Dialog.Content
            aria-label="Mobile navigation"
            className="fixed inset-y-0 left-0 z-50 flex w-[276px] flex-col justify-between border-r border-[var(--hairline)] bg-[var(--sidebar-bg)] p-4 md:hidden"
            style={{ boxShadow: 'var(--shadow-float)' }}
          >
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-[var(--hairline)]">
                <LogoLockup size={24} className="text-[var(--text)]" />
                <Dialog.Close asChild>
                  <button
                    type="button"
                    aria-label="Close navigation"
                    className="inline-flex h-11 w-11 -mr-1 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] cursor-pointer"
                  >
                    <X size={18} strokeWidth={1.75} />
                  </button>
                </Dialog.Close>
              </div>

              <div className="mt-4 space-y-5">
                <div>
                  <div className="mb-1.5 px-3 text-[11px] font-semibold tracking-wide text-[var(--muted)]">
                    Lead operations
                  </div>
                  <nav className="space-y-1">
                    {WORKSPACE_ITEMS.map((item) =>
                      renderNavLink(item, false, () => onMobileOpenChange(false)),
                    )}
                  </nav>
                </div>

                {isAdmin && (
                  <div>
                    <div className="mb-1.5 px-3 text-[11px] font-semibold tracking-wide text-[var(--muted)]">
                      Administration
                    </div>
                    <nav className="space-y-1">
                      {ADMIN_ITEMS.map((item) =>
                        renderNavLink(item, false, () => onMobileOpenChange(false)),
                      )}
                    </nav>
                  </div>
                )}
              </div>
            </div>

            <div className="border-t border-[var(--hairline)] pt-3 space-y-2">
              <div className="flex items-center gap-2.5 px-1">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-subtle)] text-[12px] font-semibold text-[var(--accent)]">
                  {initials}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-[var(--text)]">
                    {displayName}
                  </div>
                  <div className="truncate text-[11.5px] text-[var(--muted)]">{roleLabel}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onMobileOpenChange(false);
                  void signOut().then(() => navigate('/login'));
                }}
                className="flex w-full min-h-[44px] items-center gap-2 rounded-lg px-3 text-[13px] font-medium text-[var(--status-brick)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <LogOut size={15} strokeWidth={1.75} />
                <span>Sign out</span>
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </Tooltip.Provider>
  );
}

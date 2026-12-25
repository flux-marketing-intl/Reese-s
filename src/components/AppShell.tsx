import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { ChatProvider } from '../contexts/ChatContext';
import { ProfileBatchProvider } from '../contexts/ProfileBatchContext';

const CommandPalette = lazy(() =>
  import('./CommandPalette').then((module) => ({ default: module.CommandPalette })),
);

const SIDEBAR_STORAGE_KEY = 'reeses.ui.sidebarCollapsed';

export function AppShell() {
  const { user, role, loading } = useAuth();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--bg)] text-[13px] text-[var(--muted)]">
        <div className="flex items-center gap-2.5">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--hairline)] border-t-[var(--accent)]" />
          <span>Loading workspace...</span>
        </div>
      </div>
    );
  }

  if (!user || !role) {
    return <Navigate to="/login" replace />;
  }

  return (
    <ChatProvider>
      <ProfileBatchProvider>
        <div className="flex h-full w-full overflow-hidden bg-[var(--bg)] text-[var(--text)]">
          <Sidebar
            collapsed={sidebarCollapsed}
            onToggleCollapsed={toggleSidebar}
            mobileOpen={mobileMenuOpen}
            onMobileOpenChange={setMobileMenuOpen}
          />
          <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
            <TopBar
              onOpenCommandPalette={() => setCmdOpen(true)}
              onOpenMobileMenu={() => setMobileMenuOpen(true)}
            />
            <main className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden bg-[var(--bg)]">
              <Outlet />
            </main>
          </div>
          {cmdOpen && (
            <Suspense fallback={null}>
              <CommandPalette open={cmdOpen} onOpenChange={setCmdOpen} />
            </Suspense>
          )}
        </div>
      </ProfileBatchProvider>
    </ChatProvider>
  );
}

export function AdminRoute({ children }: { children: React.ReactNode }) {
  const { isAdmin, loading } = useAuth();
  if (loading) return null;
  if (!isAdmin) return <Navigate to="/raw-posts" replace />;
  return <>{children}</>;
}

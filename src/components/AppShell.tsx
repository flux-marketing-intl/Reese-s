import React, { useEffect, useState } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { TopBar } from './TopBar';
import { CommandPalette } from './CommandPalette';
import { ChatProvider } from '../contexts/ChatContext';

export function AppShell() {
  const { user, role, loading } = useAuth();
  const [cmdOpen, setCmdOpen] = useState(false);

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
      <div className="flex h-full items-center justify-center bg-[var(--bg)] text-[12.5px] text-[var(--muted)]">
        Loading workspace...
      </div>
    );
  }

  if (!user || !role) {
    return <Navigate to="/login" replace />;
  }

  return (
    <ChatProvider>
      <div className="flex h-full flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)]">
        <TopBar onOpenCommandPalette={() => setCmdOpen(true)} />
        <main className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden">
          <Outlet />
        </main>
        <CommandPalette open={cmdOpen} onOpenChange={setCmdOpen} />
      </div>
    </ChatProvider>
  );
}

export function AdminRoute({ children }: { children: React.ReactNode }) {
  const { isAdmin, loading } = useAuth();
  if (loading) return null;
  if (!isAdmin) return <Navigate to="/raw-posts" replace />;
  return <>{children}</>;
}

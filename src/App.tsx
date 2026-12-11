import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider } from './contexts/AuthContext';
import { ToastProvider } from './contexts/ToastContext';
import { AppShell, AdminRoute } from './components/AppShell';
import { LoginPage } from './pages/LoginPage';

const RawPostsPage = lazy(() =>
  import('./pages/RawPostsPage').then((m) => ({ default: m.RawPostsPage })),
);
const InitialLeadsPage = lazy(() =>
  import('./pages/InitialLeadsPage').then((m) => ({ default: m.InitialLeadsPage })),
);
const TechniciansPage = lazy(() =>
  import('./pages/TechniciansPage').then((m) => ({ default: m.TechniciansPage })),
);
const BrowserProfilesPage = lazy(() =>
  import('./pages/BrowserProfilesPage').then((m) => ({ default: m.BrowserProfilesPage })),
);
const MapPage = lazy(() =>
  import('./pages/MapPage').then((m) => ({ default: m.MapPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

const DevLogoOptionsPage = import.meta.env.DEV
  ? lazy(() => import('./pages/DevLogoOptionsPage'))
  : null;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 10 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const PAGE_TITLES: Record<string, string> = {
  '/raw-posts': "Raw Posts · Reese's",
  '/initial-leads': "Initial Leads · Reese's",
  '/technicians': "Technicians · Reese's",
  '/browser-profiles': "Browser Profiles · Reese's",
  '/map': "Map · Reese's",
  '/settings': "Settings · Reese's",
  '/dev/logo-options': "Logo Options · Reese's",
};

function RouteTitleSync() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = PAGE_TITLES[pathname] ?? "Reese's";
  }, [pathname]);
  return null;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <BrowserRouter>
              <RouteTitleSync />
              <Routes>
                <Route path="/login" element={<LoginPage />} />
                {import.meta.env.DEV && DevLogoOptionsPage && (
                  <Route
                    path="/dev/logo-options"
                    element={
                      <Suspense fallback={null}>
                        <DevLogoOptionsPage />
                      </Suspense>
                    }
                  />
                )}
                <Route element={<AppShell />}>
                  <Route index element={<Navigate to="/raw-posts" replace />} />
                  <Route
                    path="/raw-posts"
                    element={
                      <Suspense fallback={<div className="p-4 text-[12.5px] text-[var(--muted)]">Loading...</div>}>
                        <RawPostsPage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/initial-leads"
                    element={
                      <Suspense fallback={<div className="p-4 text-[12.5px] text-[var(--muted)]">Loading...</div>}>
                        <InitialLeadsPage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/technicians"
                    element={
                      <Suspense fallback={<div className="p-4 text-[12.5px] text-[var(--muted)]">Loading...</div>}>
                        <TechniciansPage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/browser-profiles"
                    element={
                      <Suspense fallback={<div className="p-4 text-[12.5px] text-[var(--muted)]">Loading...</div>}>
                        <BrowserProfilesPage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/map"
                    element={
                      <Suspense fallback={<div className="p-4 text-[12.5px] text-[var(--muted)]">Loading...</div>}>
                        <MapPage />
                      </Suspense>
                    }
                  />
                  <Route
                    path="/settings"
                    element={
                      <AdminRoute>
                        <Suspense fallback={<div className="p-4 text-[12.5px] text-[var(--muted)]">Loading...</div>}>
                          <SettingsPage />
                        </Suspense>
                      </AdminRoute>
                    }
                  />
                </Route>
                <Route path="*" element={<Navigate to="/raw-posts" replace />} />
              </Routes>
            </BrowserRouter>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;

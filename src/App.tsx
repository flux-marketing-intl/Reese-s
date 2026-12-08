import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthProvider } from './contexts/AuthContext';
import { ToastProvider } from './contexts/ToastContext';
import { AppShell, AdminRoute } from './components/AppShell';
import { LoginPage } from './pages/LoginPage';
import { RawPostsPage } from './pages/RawPostsPage';
import { InitialLeadsPage } from './pages/InitialLeadsPage';
import { TechniciansPage } from './pages/TechniciansPage';
import { SettingsPage } from './pages/SettingsPage';

const DevLogoOptionsPage = import.meta.env.DEV
  ? lazy(() => import('./pages/DevLogoOptionsPage'))
  : null;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const PAGE_TITLES: Record<string, string> = {
  '/raw-posts': "Raw Posts · Reese's",
  '/initial-leads': "Initial Leads · Reese's",
  '/technicians': "Technicians · Reese's",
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
                  <Route path="/raw-posts" element={<RawPostsPage />} />
                  <Route path="/initial-leads" element={<InitialLeadsPage />} />
                  <Route path="/technicians" element={<TechniciansPage />} />
                  <Route
                    path="/settings"
                    element={
                      <AdminRoute>
                        <SettingsPage />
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

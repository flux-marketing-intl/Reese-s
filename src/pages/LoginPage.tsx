import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { AlertCircle, Moon, Sun } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { Button, Input } from '../components/ui/Primitives';
import { LogoLockup, LogoMark } from '../components/brand/Logo';

export function LoginPage() {
  const { user, role, loading, signIn, authError } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!loading && user && role) {
    return <Navigate to="/raw-posts" replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const err = await signIn(email, password);
    setSubmitting(false);
    if (err) {
      setError(err);
    }
  };

  const displayError = error || authError;

  return (
    <main className="relative flex min-h-full w-full bg-[var(--bg)] text-[var(--text)]">
      <section className="login-brand hidden lg:flex lg:w-[45%] flex-col justify-between overflow-hidden p-12">
        <LogoLockup size={31} />
        <div aria-hidden="true" className="login-brand-mark">
          <LogoMark size={390} />
        </div>
        <p className="relative text-[clamp(30px,4.4vw,64px)] font-bold leading-none tracking-[-0.065em]">
          Lead operations
        </p>
      </section>

      {/* Right Sign-In Panel */}
      <section className="relative flex flex-1 flex-col items-center justify-center px-5 py-10">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
          title={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
          className="absolute right-5 top-5 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)] transition-ui cursor-pointer"
        >
          {theme === 'light' ? <Moon size={15} strokeWidth={1.75} /> : <Sun size={15} strokeWidth={1.75} />}
        </button>

        <div className="w-full max-w-[400px]">
          <div className="mb-8 lg:hidden">
            <LogoLockup size={32} className="text-[var(--text)]" />
          </div>

          <div className="border-t border-[var(--border-strong)] pt-6">
            <h1 className="mb-7 text-[40px] font-bold leading-none tracking-[-0.06em]">Sign in</h1>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="mb-1.5 block text-[12.5px] font-medium text-[var(--text-secondary)]"
                >
                  Email address
                </label>
                <Input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="email"
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                />
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="mb-1.5 block text-[12.5px] font-medium text-[var(--text-secondary)]"
                >
                  Password
                </label>
                <Input
                  id="login-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                />
              </div>

              {displayError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-[var(--status-brick)]/30 bg-[var(--status-brick)]/8 px-3 py-2.5 text-[12.5px] text-[var(--status-brick)]"
                >
                  <AlertCircle size={15} strokeWidth={2} className="mt-0.5 shrink-0" />
                  <span>{displayError}</span>
                </div>
              )}

              <div className="pt-1">
                <Button
                  type="submit"
                  variant="primary"
                  disabled={submitting}
                  className="w-full h-10 text-[13.5px]"
                >
                  {submitting ? 'Signing in...' : 'Sign in'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      </section>
    </main>
  );
}

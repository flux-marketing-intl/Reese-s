import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { AlertCircle, Moon, Sun } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { Button, Input } from '../components/ui/Primitives';
import { LogoLockup } from '../components/brand/Logo';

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
      {/* Left Architectural Brand Panel (Desktop) */}
      <section className="relative hidden lg:flex lg:w-[46%] xl:w-[44%] flex-col justify-between overflow-hidden bg-[#0F172A] p-12 text-[#F8FAFC]">
        {/* Crisp Architectural Grid Backdrop */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.07]"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <pattern id="login-grid" width="48" height="48" patternUnits="userSpaceOnUse">
              <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#94A3B8" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#login-grid)" />
        </svg>

        <div className="relative z-10">
          <LogoLockup size={32} className="text-white" />
        </div>

        <div className="relative z-10 max-w-md space-y-6">
          <h1 className="text-[32px] font-semibold leading-[1.2] tracking-[-0.025em] text-white [text-wrap:balance]">
            Operations dispatch, built for speed and precision.
          </h1>
          <p className="text-[14.5px] leading-relaxed text-[#94A3B8]">
            Triage inbound posts, convert qualified leads, coordinate regional technicians, and
            monitor browser coverage from one unified workspace.
          </p>

          <div className="grid grid-cols-2 gap-x-8 gap-y-4 border-t border-white/10 pt-6 text-[13px]">
            <div>
              <div className="font-semibold text-white">Raw Posts &amp; AI Triage</div>
              <div className="mt-0.5 text-[12px] text-[#94A3B8]">
                Duplicate detection &amp; rapid lead conversion
              </div>
            </div>
            <div>
              <div className="font-semibold text-white">Regional Coverage</div>
              <div className="mt-0.5 text-[12px] text-[#94A3B8]">
                50-mile profile radius &amp; live PKT tracking
              </div>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-[12px] text-[#64748B]">
          Reese&apos;s Internal Operations Platform
        </div>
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

          <div
            className="rounded-2xl border border-[var(--hairline)] bg-[var(--surface)] p-7 sm:p-8"
            style={{ boxShadow: 'var(--shadow-sm)' }}
          >
            <div className="mb-6">
              <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-[var(--text)]">
                Sign in to your workspace
              </h2>
              <p className="mt-1 text-[13px] text-[var(--muted)]">
                Enter your team credentials to continue.
              </p>
            </div>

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

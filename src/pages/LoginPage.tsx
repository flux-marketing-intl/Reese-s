import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { Button, Input } from '../components/ui/Primitives';
import { LogoLockup } from '../components/brand/Logo';

export function LoginPage() {
  const { user, role, loading, signIn, authError } = useAuth();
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
    <main className="flex min-h-full w-full items-center justify-center bg-[var(--bg)] px-4 py-8">
      <div className="w-full max-w-[360px]">
        <h1 className="mb-5 text-[var(--text)]">
          <LogoLockup size={37} />
        </h1>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="login-email"
              className="mb-1 block text-[12px] font-medium text-[var(--muted)]"
            >
              Email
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
              className="mb-1 block text-[12px] font-medium text-[var(--muted)]"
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
              placeholder="••••••••"
            />
          </div>

          {displayError && (
            <p role="alert" className="text-[12px] text-[var(--status-brick)]">
              {displayError}
            </p>
          )}

          <div className="pt-1">
            <Button type="submit" variant="primary" disabled={submitting} className="w-full">
              {submitting ? 'Signing in...' : 'Sign in'}
            </Button>
          </div>
        </form>
      </div>
    </main>
  );
}

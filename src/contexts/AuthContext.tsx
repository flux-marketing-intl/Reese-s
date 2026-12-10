import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { AppRole, Profile } from '../types/database';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  role: AppRole | null;
  isAdmin: boolean;
  loading: boolean;
  authError: string | null;
  signIn: (email: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [role, setRole] = useState<AppRole | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const loadedUserIdRef = useRef<string | null>(null);

  const loadUserDetails = useCallback(async (userId: string) => {
    const [{ data: prof, error: profErr }, { data: roleRow, error: roleErr }] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
      supabase.from('user_roles').select('role').eq('user_id', userId).maybeSingle(),
    ]);

    if (profErr || roleErr || !prof || !roleRow) {
      loadedUserIdRef.current = null;
      setProfile(null);
      setRole(null);
      setAuthError('Your account does not have an active workspace role.');
      await supabase.auth.signOut();
      return;
    }

    if (!prof.is_active) {
      loadedUserIdRef.current = null;
      setProfile(null);
      setRole(null);
      setAuthError('Your account has been deactivated. Contact an administrator.');
      await supabase.auth.signOut();
      return;
    }

    loadedUserIdRef.current = userId;
    setAuthError(null);
    setProfile(prof as Profile);
    setRole(roleRow.role as AppRole);
  }, []);

  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(async ({ data: { session: initialSession } }) => {
      if (!mounted) return;
      setSession(initialSession);
      if (initialSession?.user) {
        await loadUserDetails(initialSession.user.id);
      }
      if (mounted) setLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      if (!nextSession?.user) {
        loadedUserIdRef.current = null;
        setProfile(null);
        setRole(null);
        setLoading(false);
        return;
      }

      // Supabase emits TOKEN_REFRESHED / SIGNED_IN on browser tab focus for the active user.
      // Never flip `loading` back to true for the already-loaded user, or AppShell will unmount the page.
      if (event === 'TOKEN_REFRESHED' || loadedUserIdRef.current === nextSession.user.id) {
        return;
      }

      setLoading(true);
      loadUserDetails(nextSession.user.id).finally(() => {
        if (mounted) setLoading(false);
      });
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadUserDetails]);

  const signIn = async (email: string, password: string): Promise<string | null> => {
    setAuthError(null);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) {
      return error.message;
    }
    if (data.user) {
      await loadUserDetails(data.user.id);
    }
    return null;
  };

  const signOut = async () => {
    setAuthError(null);
    loadedUserIdRef.current = null;
    await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
    setRole(null);
  };

  const refreshProfile = async () => {
    if (session?.user) {
      await loadUserDetails(session.user.id);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        profile,
        role,
        isAdmin: role === 'admin',
        loading,
        authError,
        signIn,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

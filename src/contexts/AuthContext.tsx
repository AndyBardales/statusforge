import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AuthUser, insforge } from '../lib/insforge';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signUp: (email: string, password: string, name: string) => Promise<{ error?: string }>;
  signInAsDemo: () => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const DEMO_EMAIL = 'demo@statusforge.local';
const DEMO_PASS = 'StatusForge2026!';

function normalizeUser(raw: unknown): AuthUser | null {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as Record<string, unknown>;
  if (typeof u.id !== 'string' || typeof u.email !== 'string') return null;
  const profile =
    u.profile && typeof u.profile === 'object'
      ? (u.profile as { name?: string; avatar_url?: string })
      : undefined;
  return { id: u.id, email: u.email, profile };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function hydrate() {
      try {
        const { data, error } = await insforge.auth.getCurrentUser();
        if (!active) return;
        setUser(error ? null : normalizeUser(data?.user));
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    }
    void hydrate();
    return () => {
      active = false;
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { data, error } = await insforge.auth.signInWithPassword({ email, password });
    if (error) return { error: error.message || 'Credenciales inválidas' };
    setUser(normalizeUser(data?.user));
    return {};
  }, []);

  const signUp = useCallback(async (email: string, password: string, name: string) => {
    const { data, error } = await insforge.auth.signUp({ email, password, name });
    if (error) return { error: error.message || 'No se pudo crear la cuenta' };
    setUser(normalizeUser(data?.user));
    return {};
  }, []);

  const signInAsDemo = useCallback(async () => {
    // Try signing into existing demo account first; create it if first run
    let authedUser: AuthUser | null = null;
    const signInRes = await insforge.auth.signInWithPassword({
      email: DEMO_EMAIL,
      password: DEMO_PASS,
    });

    if (!signInRes.error && signInRes.data?.user) {
      authedUser = normalizeUser(signInRes.data.user);
    } else {
      const signUpRes = await insforge.auth.signUp({
        email: DEMO_EMAIL,
        password: DEMO_PASS,
        name: 'Demo SRE',
      });
      if (signUpRes.error || !signUpRes.data?.user) {
        return { error: signUpRes.error?.message || 'No se pudo iniciar la sesión demo' };
      }
      authedUser = normalizeUser(signUpRes.data.user);
    }

    // Seed realistic monitors + historical telemetry if empty
    await insforge.functions.invoke('demo-seeder', { body: {} });
    setUser(authedUser);
    return {};
  }, []);

  const signOut = useCallback(async () => {
    await insforge.auth.signOut();
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, signIn, signUp, signInAsDemo, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

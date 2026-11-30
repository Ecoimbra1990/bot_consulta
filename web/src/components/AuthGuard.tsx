import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Navigate, useLocation } from 'react-router-dom';
import { AdminContext } from '../lib/admin-context';
import { getErrorMessage, invokeAdmin } from '../lib/api';
import { supabase } from '../lib/supabase';

export function AuthGuard({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [bootstrappedAdminKey, setBootstrappedAdminKey] = useState('');
  const location = useLocation();
  const adminRole = session?.user.app_metadata?.role === 'admin';
  const adminUserId = session?.user.id ?? '';
  const adminKey = `${adminUserId}:${adminRole ? 'admin' : 'other'}:${retry}`;

  useEffect(() => {
    let active = true;

    void supabase.auth.getSession()
      .then(({ data, error }) => {
        if (error) {
          throw error;
        }
        if (!active) {
          return;
        }

        setSession(data.session);
        setAuthError(null);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setAuthError(getErrorMessage(error));
        setLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) {
        return;
      }

      setSession(nextSession);
      if (event !== 'INITIAL_SESSION') {
        setAuthError(null);
      }
      setLoading(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [retry]);

  useEffect(() => {
    if (!adminUserId || !adminRole) {
      return;
    }
    let active = true;
    void invokeAdmin('admin.bootstrap')
      .then(() => {
        if (active) {
          setBootstrappedAdminKey(adminKey);
          setAuthError(null);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setAuthError(getErrorMessage(error));
        }
      });

    return () => {
      active = false;
    };
  }, [adminKey, adminRole, adminUserId]);

  const signOut = useCallback(async () => {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        throw error;
      }
    } catch (error) {
      setAuthError(getErrorMessage(error));
    }
  }, []);

  if (loading || (adminRole && bootstrappedAdminKey !== adminKey)) {
    return <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-300">Carregando...</div>;
  }

  if (authError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-950 px-6 text-center">
        <p className="max-w-lg text-sm text-red-300">{authError}</p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setAuthError(null);
            setRetry((current) => current + 1);
          }}
          className="rounded-md bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-white"
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (!adminRole) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-950 px-6 text-center">
        <p className="text-lg font-semibold text-white">Acesso restrito a administradores</p>
        <button
          type="button"
          onClick={() => void signOut()}
          className="rounded-md bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-white"
        >
          Sair
        </button>
      </div>
    );
  }

  return <AdminContext.Provider value={{ session, user: session.user, signOut }}>{children}</AdminContext.Provider>;
}

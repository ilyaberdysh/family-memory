import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, UNAUTHORIZED_EVENT } from './api';
import { resetGreeting } from './greetings';

export type User = { id: string; email: string; name: string | null; role: 'user' | 'admin' };
export type Totals = { requests: number; inputTokens: number; cachedInputTokens: number; outputTokens: number; costUsd: number };
export type Account = {
  user: User;
  usage: { today: Totals; month: Totals };
  limits: { dailyRequests: number | null; dailyUsd: number | null; monthlyUsd: number | null } | null;
  agent: { ok: true } | { ok: false; message: string };
};

export type Session = {
  status: 'loading' | 'signed-out' | 'signed-in' | 'error';
  account: Account | null;
  refresh: () => Promise<void>;
  signIn: (mode: 'login' | 'register', form: { email: string; password: string; name?: string; invite?: string }) => Promise<void>;
  signOut: () => Promise<void>;
};

export function useSession(): Session {
  const [status, setStatus] = useState<Session['status']>('loading');
  const [account, setAccount] = useState<Account | null>(null);

  const refresh = useCallback(async () => {
    try {
      setAccount(await api<Account>('/api/auth/me'));
      setStatus('signed-in');
    } catch (error) {
      setAccount(null);
      setStatus(error instanceof ApiError && error.status === 401 ? 'signed-out' : 'error');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onUnauthorized = () => { setAccount(null); setStatus('signed-out'); };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [refresh]);

  const signIn = useCallback<Session['signIn']>(async (mode, form) => {
    await api(mode === 'login' ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body: form });
    resetGreeting();
    await refresh();
  }, [refresh]);

  const signOut = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    setAccount(null);
    setStatus('signed-out');
  }, []);

  return { status, account, refresh, signIn, signOut };
}

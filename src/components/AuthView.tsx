import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Session } from '../session';
import { Logo } from './Logo';

type Mode = 'login' | 'register';
type Config = { registration: 'open' | 'closed'; invite: boolean };

export function AuthView({ signIn }: { signIn: Session['signIn'] }) {
  const [mode, setMode] = useState<Mode>('login');
  const [config, setConfig] = useState<Config | null>(null);
  const [form, setForm] = useState({ email: '', password: '', name: '', invite: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Config>('/api/auth/config').then(setConfig).catch(() => setConfig({ registration: 'open', invite: false }));
  }, []);

  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => setForm(current => ({ ...current, [key]: event.target.value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(mode, mode === 'login' ? { email: form.email, password: form.password } : form);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const registration = config?.registration !== 'closed';

  return (
    <main className="auth">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand"><Logo /><span>Корни</span></div>
        <h1>{mode === 'login' ? 'Вход' : 'Регистрация'}</h1>
        <p className="auth-lede">
          {mode === 'login' ? 'Ваше древо и исследование видите только вы.' : 'Аккаунт хранит ваше древо и исследование. Другие пользователи их не видят.'}
        </p>
        {mode === 'register' && (
          <label className="field">
            <span>Как к вам обращаться</span>
            <input value={form.name} onChange={set('name')} autoComplete="name" maxLength={80} />
          </label>
        )}
        <label className="field">
          <span>Почта</span>
          <input type="email" value={form.email} onChange={set('email')} autoComplete="email" inputMode="email" autoCapitalize="none" required autoFocus={!window.matchMedia('(pointer: coarse)').matches} />
        </label>
        <label className="field">
          <span>Пароль</span>
          <input type="password" value={form.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 10 : undefined} required />
          {mode === 'register' && <small>Не короче 10 символов.</small>}
        </label>
        {mode === 'register' && config?.invite && (
          <label className="field">
            <span>Код приглашения</span>
            <input value={form.invite} onChange={set('invite')} autoComplete="off" />
          </label>
        )}
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="primary-button auth-submit" type="submit" disabled={busy}>
          {busy ? 'Секунду…' : mode === 'login' ? 'Войти' : 'Создать аккаунт'}
        </button>
        {mode === 'login' && <p className="auth-note">Забыли пароль? Напишите администратору: восстановление по почте пока не сделано.</p>}
        {registration && (
          <button type="button" className="auth-switch" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); }}>
            {mode === 'login' ? 'Нет аккаунта? Зарегистрироваться' : 'Уже есть аккаунт? Войти'}
          </button>
        )}
      </form>
    </main>
  );
}

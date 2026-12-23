import { useEffect, useState } from 'react';
import { api } from '../api';
import { plural } from '../plural';
import type { Totals, User } from '../session';

type Limits = { userDailyRequests: number | null; userDailyUsd: number | null; userMonthlyUsd: number | null; globalDailyUsd: number | null };
type Overview = {
  model: { ready: true; provider: string; model: string } | { ready: false; reason: string };
  price: { input: number; cachedInput: number; output: number; known: boolean } | null;
  limits: Limits;
  global: { today: Totals; month: Totals };
  users: (User & { createdAt: string; lastLoginAt: string | null; usage: { today: Totals; month: Totals } })[];
};

const usd = (value: number) => `$${value.toFixed(value < 1 ? 3 : 2)}`;
const tokens = (value: number) => value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)} млн` : value >= 1000 ? `${Math.round(value / 1000)} тыс.` : String(value);
const date = (value: string | null) => value ? new Date(value).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) : '—';
const off = (value: number | null, format: (value: number) => string) => value === null ? 'без лимита' : format(value);

export function AdminView() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Overview>('/api/admin/users').then(setData).catch(failure => setError((failure as Error).message));
  }, []);

  if (error) return <section className="admin"><p className="auth-error">{error}</p></section>;
  if (!data) return <section className="admin"><div className="thinking"><i /><i /><i /></div></section>;

  return (
    <section className="admin">
      <h1>Пользователи и расход</h1>
      <p className="admin-sub">
        Модель: {data.model.ready ? data.model.model : data.model.reason}
        {data.price && <> · ${data.price.input} / ${data.price.output} за 1 млн токенов (вход / выход){!data.price.known && ' — цена неизвестна, считаем по самой дорогой'}</>}
      </p>
      <div className="admin-stats">
        <div><small>Сегодня, все</small><strong>{usd(data.global.today.costUsd)}</strong><span>потолок {off(data.limits.globalDailyUsd, usd)}</span></div>
        <div><small>Этот месяц</small><strong>{usd(data.global.month.costUsd)}</strong><span>{plural(data.global.month.requests, ['сообщение', 'сообщения', 'сообщений'])}</span></div>
        <div><small>Лимит на человека</small><strong>{off(data.limits.userDailyRequests, String)}</strong><span>сообщений в день · {off(data.limits.userDailyUsd, usd)} в день · {off(data.limits.userMonthlyUsd, usd)} в месяц</span></div>
      </div>
      <p className="admin-note">Расход — оценка по токенам и прайсу модели. Счёт провайдера смотрите в его кабинете. Сутки считаются по UTC.</p>
      <div className="admin-table" role="table">
        <div className="admin-row head" role="row">
          <span>Пользователь</span><span>Сегодня</span><span>Месяц</span><span>Токены за месяц</span><span>Вход</span>
        </div>
        {data.users.map(user => (
          <div className="admin-row" role="row" key={user.id}>
            <span className="admin-user"><strong>{user.name || user.email}</strong><small>{user.email}{user.role === 'admin' ? ' · админ' : ''}</small></span>
            <span data-label="Сегодня">{user.usage.today.requests} · {usd(user.usage.today.costUsd)}</span>
            <span data-label="Месяц">{user.usage.month.requests} · {usd(user.usage.month.costUsd)}</span>
            <span data-label="Токены">{tokens(user.usage.month.inputTokens)} / {tokens(user.usage.month.outputTokens)}</span>
            <span data-label="Вход">{date(user.lastLoginAt ?? user.createdAt)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

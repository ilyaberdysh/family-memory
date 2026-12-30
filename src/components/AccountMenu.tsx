import { useEffect, useRef, useState } from 'react';
import { FileText, Link2, LogOut, Users } from 'lucide-react';
import type { Account } from '../session';

type Props = { account: Account; onSignOut: () => void; onOpenAdmin: () => void; onOpenShares: () => void; onOpenCase: () => void; onOpen: () => void };

export function AccountMenu({ account, onSignOut, onOpenAdmin, onOpenShares, onOpenCase, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const { user, usage, limits } = account;
  const initial = (user.name || user.email).trim().charAt(0).toUpperCase();

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  return (
    <div className="account" ref={root}>
      <button className="avatar" aria-haspopup="menu" aria-expanded={open} aria-label="Аккаунт" title={user.email} onClick={() => { if (!open) onOpen(); setOpen(!open); }}>
        {initial}
      </button>
      {open && (
        <div className="account-menu" role="menu">
          <div className="account-who">
            <strong>{user.name || user.email}</strong>
            {user.name && <small>{user.email}</small>}
          </div>
          <div className="account-usage">
            {limits?.dailyRequests
              ? <span>Сообщений агенту сегодня: {usage.today.requests} из {limits.dailyRequests}</span>
              : <span>Сообщений агенту сегодня: {usage.today.requests}</span>}
            {!account.agent.ok && <span className="account-limit">{account.agent.message}</span>}
          </div>
          <button role="menuitem" className="menu-item" onClick={() => { setOpen(false); onOpenShares(); }}>
            <Link2 aria-hidden />Ссылки на древо
          </button>
          <button role="menuitem" className="menu-item" onClick={() => { setOpen(false); onOpenCase(); }}>
            <FileText aria-hidden />Всё дело
          </button>
          {user.role === 'admin' && (
            <button role="menuitem" className="menu-item" onClick={() => { setOpen(false); onOpenAdmin(); }}>
              <Users aria-hidden />Пользователи и расход
            </button>
          )}
          <button role="menuitem" className="menu-item" onClick={() => { setOpen(false); onSignOut(); }}>
            <LogOut aria-hidden />Выйти
          </button>
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Copy, Link2, RefreshCw, X } from 'lucide-react';
import { api } from '../api';

type Link = { id: string; label: string | null; showLiving: boolean; includeMedia: boolean; createdAt: string; revokedAt: string | null; lastUsedAt: string | null };

const date = (value: string | null) => value ? new Date(value).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

/** Owner page: create, copy, rotate and revoke read-only links to the tree. */
export function SharesView() {
  const [links, setLinks] = useState<Link[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ id: string; url: string } | null>(null);
  const [label, setLabel] = useState('');
  const [showLiving, setShowLiving] = useState(false);
  const [includeMedia, setIncludeMedia] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = () => api<{ links: Link[] }>('/api/shares').then(body => setLinks(body.links)).catch(failure => setError((failure as Error).message));
  useEffect(() => { void load(); }, []);

  const run = async (work: () => Promise<{ link: Link; url?: string }>) => {
    setError(null);
    setCopied(false);
    try {
      const result = await work();
      if (result.url) setFresh({ id: result.link.id, url: result.url });
      await load();
    } catch (failure) {
      setError((failure as Error).message);
    }
  };

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError('Не получилось скопировать. Нажмите на ссылку, выделите её и скопируйте.');
    }
  };

  return (
    <section className="admin shares">
      <h1>Ссылки на древо</h1>
      <p className="admin-sub">По ссылке открываются древо и карточки людей, только для чтения. Без чата с агентом и без правок. Поисковики ссылку не индексируют.</p>

      <form className="share-form" onSubmit={event => { event.preventDefault(); void run(() => api('/api/shares', { method: 'POST', body: { label, showLiving, includeMedia } })); setLabel(''); }}>
        <input className="share-input" value={label} onChange={event => setLabel(event.target.value)} placeholder="Для кого ссылка, например «для тёти»" maxLength={80} />
        <label className="share-check"><input type="checkbox" checked={showLiving} onChange={event => setShowLiving(event.target.checked)} />Показывать живых родственников</label>
        <label className="share-check"><input type="checkbox" checked={showLiving && includeMedia} disabled={!showLiving} onChange={event => setIncludeMedia(event.target.checked)} />Показывать сканы (только вместе с живыми)</label>
        <button className="primary-button" type="submit"><Link2 aria-hidden />Создать ссылку</button>
      </form>

      {fresh && (
        <div className="share-fresh" role="status">
          <p>Ссылка показывается один раз. Скопируйте её сейчас.</p>
          <code>{fresh.url}</code>
          <button className="ghost-button" onClick={() => void copy(fresh.url)}><Copy aria-hidden />{copied ? 'Скопировано' : 'Копировать'}</button>
        </div>
      )}
      {error && <p className="auth-error">{error}</p>}

      <div className="admin-table" role="table">
        <div className="admin-row head share-row" role="row"><span>Ссылка</span><span>Что видно</span><span>Создана</span><span>Открывали</span><span /></div>
        {links?.map(link => (
          <div className="admin-row share-row" role="row" key={link.id} data-revoked={Boolean(link.revokedAt)}>
            <span className="admin-user"><strong>{link.label || 'Без названия'}</strong><small>{link.revokedAt ? 'отозвана ' + date(link.revokedAt) : 'активна'}</small></span>
            <span data-label="Видно">{link.showLiving ? 'все люди' : 'живые скрыты'} · {link.includeMedia ? 'со сканами' : 'без сканов'}</span>
            <span data-label="Создана">{date(link.createdAt)}</span>
            <span data-label="Открывали">{date(link.lastUsedAt)}</span>
            <span className="share-actions">
              {!link.revokedAt && (
                <>
                  <button className="ghost-button" title="Новая ссылка с теми же настройками; старая перестанет работать" onClick={() => void run(() => api('/api/shares/' + link.id + '/rotate', { method: 'POST' }))}><RefreshCw aria-hidden />Перевыпустить</button>
                  <button className="ghost-button" onClick={() => { if (confirm('Отозвать ссылку? Она сразу перестанет открываться.')) void run(() => api('/api/shares/' + link.id + '/revoke', { method: 'POST' })); }}><X aria-hidden />Отозвать</button>
                </>
              )}
            </span>
          </div>
        ))}
      </div>
      {links?.length === 0 && <p className="admin-note">Ссылок пока нет.</p>}
    </section>
  );
}

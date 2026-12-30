import { useEffect, useState } from 'react';
import { Images, MessageCircle, Network, SquarePen } from 'lucide-react';
import { AgentView, clearConversation } from './components/AgentView';
import { AccountMenu } from './components/AccountMenu';
import { AdminView } from './components/AdminView';
import { AlbumView } from './components/AlbumView';
import { AuthView } from './components/AuthView';
import { CaseView } from './components/CaseView';
import { SharesView } from './components/SharesView';
import { Logo } from './components/Logo';
import { TreeView } from './components/TreeView';
import { ReportView } from './components/ReportView';
import { navigateHash } from './back-layer';
import { useModelStatus } from './model-status';
import { useSession, type Account } from './session';
import { useTree } from './tree-state';
import { usePhone } from './use-phone';

export type Tab = 'agent' | 'tree' | 'album' | 'admin' | 'shares' | 'case' | 'report';

const TABS: { id: Tab; label: string; icon: typeof Network }[] = [
  { id: 'agent', label: 'Агент', icon: MessageCircle },
  { id: 'tree', label: 'Древо', icon: Network },
  { id: 'album', label: 'Альбом', icon: Images },
];

function tabFromHash(): Tab {
  const hash = window.location.hash.slice(1);
  return hash === 'admin' || hash === 'shares' || hash === 'case' || hash === 'report' || TABS.some(tab => tab.id === hash) ? (hash as Tab) : 'agent';
}

export function App() {
  const session = useSession();
  if (session.status === 'loading') return <div className="app" />;
  if (session.status === 'error') {
    return (
      <main className="auth">
        <div className="auth-card">
          <h1>Сервер недоступен</h1>
          <p className="auth-lede">Не получилось связаться с сервером. Проверьте интернет и повторите.</p>
          <button className="primary-button auth-submit" onClick={() => void session.refresh()}>Повторить</button>
        </div>
      </main>
    );
  }
  if (!session.account) return <AuthView signIn={session.signIn} />;
  return <Shell key={session.account.user.id} account={session.account} onRefreshAccount={session.refresh} onSignOut={session.signOut} />;
}

type ShellProps = { account: Account; onRefreshAccount: () => Promise<void>; onSignOut: () => Promise<void> };

function Shell({ account, onRefreshAccount, onSignOut }: ShellProps) {
  const userId = account.user.id;
  const [requestedTab, setTab] = useState<Tab>(tabFromHash);
  const tab: Tab = requestedTab === 'admin' && account.user.role !== 'admin' ? 'agent' : requestedTab;
  const [scrolled, setScrolled] = useState(false);
  const [conversationKey, setConversationKey] = useState(0);
  const [hasConversation, setHasConversation] = useState(false);
  const phone = usePhone();
  const model = useModelStatus();
  const treeApi = useTree();
  const { refresh: refreshTree } = treeApi;

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    const onScroll = () => setScrolled(window.scrollY > 4);
    window.addEventListener('hashchange', onHash);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  const go = (next: Tab) => {
    navigateHash(next === 'agent' ? '' : next);
    setTab(next);
    window.scrollTo({ top: 0 });
  };

  const index = Math.max(0, TABS.findIndex(item => item.id === tab));
  const showAdmin = tab === 'admin' || tab === 'shares' || tab === 'case' || tab === 'report';

  return (
    <div className="app">
      <header className="header" data-scrolled={scrolled}>
        <a className="brand" href="#" aria-label="Корни" onClick={event => { event.preventDefault(); go('agent'); }}>
          <Logo />
          <span>Корни</span>
        </a>

        <nav className="segmented" role="tablist" aria-label="Разделы" style={{ '--index': index } as React.CSSProperties}>
          {!showAdmin && <span className="segmented-thumb" aria-hidden />}
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} className="segment" role="tab" aria-selected={!showAdmin && tab === id} onClick={() => go(id)}>
              <Icon aria-hidden />
              {label}
              {id === 'tree' && treeApi.tree.people.length > 0 && <span className="count">{treeApi.tree.people.length}</span>}
            </button>
          ))}
        </nav>

        <div className="header-end">
          {tab === 'agent' && hasConversation && (
            <button className="ghost-button" onClick={() => { if (phone && !confirm('Начать новый разговор? Этот сотрётся, древо останется.')) return; clearConversation(userId); setConversationKey(key => key + 1); }} title="Новый разговор" aria-label="Новый разговор">
              <SquarePen aria-hidden />
              <span className="label">Новый разговор</span>
            </button>
          )}
          <AccountMenu account={account} onSignOut={() => { clearConversation(userId); void onSignOut(); }} onOpenAdmin={() => go('admin')} onOpenShares={() => go('shares')} onOpenCase={() => go('case')} onOpen={() => void onRefreshAccount()} />
          <span
            className="status-dot"
            data-ready={model === null ? undefined : model.ready}
            title={model === null ? 'Проверяем модель…' : model.ready ? `Модель: ${model.model}` : model.reason}
          />
        </div>
      </header>

      <main className="main">
        {tab === 'agent' && <AgentView key={conversationKey} userId={userId} tree={treeApi.tree} onTreeChanged={refreshTree} onOpenTree={() => go('tree')} onActiveChange={setHasConversation} onTurnFinished={() => void onRefreshAccount()} />}
        {tab === 'tree' && <TreeView api={treeApi} onStart={() => go('agent')} />}
        {tab === 'album' && <AlbumView />}
        {tab === 'admin' && <AdminView />}
        {tab === 'shares' && <SharesView />}
        {tab === 'case' && <CaseView onOpenReport={() => go('report')} />}
        {tab === 'report' && <ReportView onBack={() => go('case')} />}
      </main>
    </div>
  );
}

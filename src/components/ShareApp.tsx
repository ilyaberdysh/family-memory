import { Logo } from './Logo';
import { TreeView } from './TreeView';
import { useSharedTree } from '../tree-state';

/** Read-only page behind /share/<token>: the tree and person cards, nothing else. */
export function ShareApp({ token }: { token: string }) {
  const api = useSharedTree(token);
  if (api.missing) {
    return (
      <main className="auth">
        <div className="auth-card">
          <h1>Ссылка не работает</h1>
          <p className="auth-lede">Её отозвали или в ней ошибка. Попросите новую у того, кто ею поделился.</p>
        </div>
      </main>
    );
  }
  return (
    <div className="app share-app">
      <header className="header">
        <span className="brand"><Logo /><span>Корни</span></span>
        <span className="share-title">{api.label ?? 'Семейное древо'}</span>
      </header>
      <main className="main">
        <TreeView api={api} onStart={() => undefined} />
        {api.error && <div className="tree-error" role="alert">{api.error}</div>}
      </main>
    </div>
  );
}

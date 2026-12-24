import { useCallback, useEffect, useState } from 'react';
import type { Dossier, TreeState } from '../shared/types';
import { api } from './api';

const EMPTY: TreeState = { people: [], relations: [], canUndo: false };

function call(path: string, method = 'GET'): Promise<TreeState> {
  return api<TreeState>(path, { method });
}

export type TreeApi = {
  tree: TreeState;
  error: string | null;
  /** No undo, clear or delete: a synced copy or a share link. */
  readOnly: boolean;
  /** Shown above the tree when it cannot be edited. */
  notice?: string;
  refresh: () => void;
  undo: () => void;
  reset: () => void;
  remove: (id: string) => void;
  loadDossier: (id: string) => Promise<Dossier>;
};

const ownDossier = (id: string) => api<Dossier>(`/api/tree/people/${encodeURIComponent(id)}/dossier`);

export function useTree(): TreeApi {
  const [tree, setTree] = useState<TreeState>(EMPTY);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback((path: string, method?: string) => {
    call(path, method).then(next => { setTree(next); setError(null); }).catch(e => setError((e as Error).message));
  }, []);

  useEffect(() => { run('/api/tree'); }, [run]);

  const synced = tree.readOnly;
  return {
    tree,
    error,
    readOnly: Boolean(synced),
    notice: synced ? `Из Personal OS · версия ${synced.version} · ${new Date(synced.importedAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}` : undefined,
    refresh: () => run('/api/tree'),
    undo: () => run('/api/tree/undo', 'POST'),
    reset: () => run('/api/tree/reset', 'POST'),
    remove: id => run(`/api/tree/people/${encodeURIComponent(id)}`, 'DELETE'),
    loadDossier: ownDossier,
  };
}

/** Read-only tree behind a share link. The token never leaves this origin: Referrer-Policy is no-referrer. */
export function useSharedTree(token: string): TreeApi & { label: string | null; missing: boolean } {
  const [tree, setTree] = useState<TreeState>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const base = `/api/public/${encodeURIComponent(token)}`;

  const load = useCallback(() => {
    fetch(`${base}/tree`, { credentials: 'omit' })
      .then(async response => {
        const body = await response.json().catch(() => ({}));
        if (response.status === 404) { setMissing(true); return; }
        if (!response.ok) throw new Error(body.error ?? 'Не получилось открыть древо.');
        setTree({ people: body.people, relations: body.relations, canUndo: false });
        setLabel(body.label ?? null);
        setError(null);
      })
      .catch(failure => setError((failure as Error).message));
  }, [base]);

  useEffect(() => { load(); }, [load]);

  const loadDossier = useCallback(async (id: string) => {
    const response = await fetch(`${base}/people/${encodeURIComponent(id)}`, { credentials: 'omit' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'Не получилось открыть карточку.');
    return body as Dossier;
  }, [base]);

  const noop = () => undefined;
  return { tree, error, readOnly: true, notice: 'Только просмотр', refresh: load, undo: noop, reset: noop, remove: noop, loadDossier, label, missing };
}

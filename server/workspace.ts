import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';

/**
 * Per-request data workspace. Every signed-in request runs inside runInWorkspace,
 * so the JSON stores read and write only that user's folder.
 */
const storage = new AsyncLocalStorage<{ userId: string; dir: string }>();

export function dataRoot(): string {
  return path.resolve(process.env.DATA_DIR ?? 'data');
}

export function userWorkspaceDir(userId: string): string {
  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(userId)) throw new Error('Некорректный id пользователя.');
  return path.join(dataRoot(), 'users', userId);
}

export function runInWorkspace<T>(userId: string, work: () => T): T {
  return storage.run({ userId, dir: userWorkspaceDir(userId) }, work);
}

/** Folder of the current user. Without a user context (tests, CLI) it is the data root. */
export function workspaceDir(): string {
  return storage.getStore()?.dir ?? dataRoot();
}

export function currentUserId(): string | undefined {
  return storage.getStore()?.userId;
}

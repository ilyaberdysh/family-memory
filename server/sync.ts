import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ResearchCase, Tree, TreeState } from '../shared/types.js';
import { dataRoot, workspaceDir } from './workspace.js';

/**
 * One-way sync from an outside source of truth (Personal OS) into one user's workspace.
 * After the first sync the workspace is locked: the UI and the agent cannot edit it,
 * so the next sync never overwrites edits made on the server.
 */
export type SyncState = {
  locked: boolean;
  source: string;
  version: string;
  contentHash: string;
  /** Hash of tree.json and research-case.json exactly as the last sync wrote them. */
  appliedHash: string;
  importedAt: string;
};

export class SyncError extends Error {
  constructor(message: string, readonly status = 400, readonly details?: unknown) {
    super(message);
  }
}

export const LOCKED_MESSAGE = 'Это древо ведётся в Personal OS и обновляется синхронизацией. Правки здесь отключены, чтобы следующая синхронизация их не стёрла.';
const MEDIA_NAME = /^[a-f0-9]{64}\.(jpg|jpeg|png|webp|gif|pdf)$/;
export const MEDIA_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf' };
const BACKUPS_KEPT = 20;

const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');

function stateFile(dir = workspaceDir()): string {
  return path.join(dir, 'sync.json');
}

export function mediaDir(dir = workspaceDir()): string {
  return path.join(dir, 'media');
}

export function syncState(dir = workspaceDir()): SyncState | null {
  try {
    return JSON.parse(fs.readFileSync(stateFile(dir), 'utf8')) as SyncState;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function isSyncLocked(dir = workspaceDir()): boolean {
  return Boolean(syncState(dir)?.locked);
}

/** Every store write goes through here. Throws when the workspace is a locked synced copy. */
export function assertWritable(dir = workspaceDir()): void {
  if (isSyncLocked(dir)) throw new SyncError(LOCKED_MESSAGE, 409);
}

export function readOnlyInfo(dir = workspaceDir()): TreeState['readOnly'] {
  const state = syncState(dir);
  return state?.locked ? { reason: 'synced', source: state.source, version: state.version, importedAt: state.importedAt } : undefined;
}

function readIfExists(file: string): Buffer | null {
  try {
    return fs.readFileSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Hash of the two data files as they are now on disk. Empty workspace hashes to ''. */
export function workspaceHash(dir = workspaceDir()): string {
  const tree = readIfExists(path.join(dir, 'tree.json'));
  const research = readIfExists(path.join(dir, 'research-case.json'));
  if (!tree && !research) return '';
  return sha256(Buffer.concat([tree ?? Buffer.alloc(0), Buffer.from('\0'), research ?? Buffer.alloc(0)]));
}

export function canonicalHash(value: unknown): string {
  return sha256(JSON.stringify(value));
}

/** Constant-time check of a bearer token against SYNC_TOKEN_SHA256. */
export function syncTokenValid(authorization: string | undefined): boolean {
  return bearerMatches(authorization, process.env.SYNC_TOKEN_SHA256);
}

/** Constant-time check of a bearer token against BACKUP_PULL_TOKEN_SHA256. A separate token: it reads every account's encrypted archive. */
export function backupTokenValid(authorization: string | undefined): boolean {
  return bearerMatches(authorization, process.env.BACKUP_PULL_TOKEN_SHA256);
}

function bearerMatches(authorization: string | undefined, expectedHash: string | undefined): boolean {
  const expected = expectedHash?.trim().toLowerCase();
  if (!expected || !/^[a-f0-9]{64}$/.test(expected)) return false;
  const match = /^Bearer\s+(\S{32,512})$/.exec(authorization ?? '');
  if (!match) return false;
  return timingSafeEqual(Buffer.from(sha256(match[1]), 'hex'), Buffer.from(expected, 'hex'));
}

export function mediaInventory(dir = workspaceDir()): { file: string; bytes: number }[] {
  try {
    return fs.readdirSync(mediaDir(dir)).filter(name => MEDIA_NAME.test(name)).map(file => ({ file, bytes: fs.statSync(path.join(mediaDir(dir), file)).size }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/** Content-addressed upload: the file name is the SHA-256 of the bytes, so a repeat upload is a no-op. */
export function putMedia(name: string, bytes: Buffer, dir = workspaceDir()): { file: string; created: boolean } {
  if (!MEDIA_NAME.test(name)) throw new SyncError('Имя файла должно быть <sha256>.<jpg|jpeg|png|webp|gif|pdf>.');
  if (sha256(bytes) !== name.split('.')[0]) throw new SyncError('Содержимое файла не совпадает с его SHA-256.', 422);
  const target = path.join(mediaDir(dir), name);
  if (fs.existsSync(target)) return { file: name, created: false };
  fs.mkdirSync(mediaDir(dir), { recursive: true });
  const temp = path.join(mediaDir(dir), '.' + name + '.' + process.pid + '.tmp');
  fs.writeFileSync(temp, bytes);
  fs.renameSync(temp, target);
  return { file: name, created: true };
}

export function mediaPath(file: string, dir = workspaceDir()): string | null {
  if (!MEDIA_NAME.test(file)) return null;
  const target = path.join(mediaDir(dir), file);
  return fs.existsSync(target) ? target : null;
}

function validateTree(value: unknown): Tree {
  const tree = value as Tree;
  if (!tree || !Array.isArray(tree.people) || !Array.isArray(tree.relations)) throw new SyncError('tree: нужны списки people и relations.');
  const ids = new Set(tree.people.map(person => person.id));
  for (const person of tree.people) if (!person.id || !person.name || !['told', 'document', 'hypothesis'].includes(person.provenance)) throw new SyncError('tree: у человека нет id, имени или provenance.');
  for (const relation of tree.relations) {
    if (!['parent', 'spouse'].includes(relation.type) || !ids.has(relation.fromId) || !ids.has(relation.toId)) throw new SyncError('tree: связь ссылается на неизвестного человека: ' + relation.id);
  }
  return tree;
}

function validateCase(value: unknown, dir: string): ResearchCase {
  const researchCase = value as ResearchCase;
  if (!researchCase || researchCase.schemaVersion !== 1) throw new SyncError('case: нужна schemaVersion 1.');
  for (const key of ['people', 'artifacts', 'claims', 'relationships', 'searches'] as const) {
    if (!Array.isArray(researchCase[key])) throw new SyncError('case: поле ' + key + ' должно быть списком.');
  }
  const missing = researchCase.artifacts.filter(artifact => artifact.media && !mediaPath(artifact.media.file, dir)).map(artifact => artifact.media!.file);
  if (missing.length) throw new SyncError('Сначала загрузите файлы: ' + missing.length + ' шт.', 422, { missingMedia: missing });
  return researchCase;
}

export type ImportInput = { source: string; version: string; baseVersion: string | null; case: unknown; tree: unknown; replaceExisting?: boolean };
export type ImportResult = { status: 'imported' | 'unchanged'; version: string; backup?: string; counts: Record<string, number> };

export function importSnapshot(input: ImportInput, dir = workspaceDir(), now = new Date()): ImportResult {
  const version = String(input.version ?? '').trim();
  if (!/^[\w.:-]{1,80}$/.test(version)) throw new SyncError('Нужна версия: буквы, цифры, точка, дефис, двоеточие.');
  const source = String(input.source ?? '').trim().slice(0, 200) || 'outside source';
  const tree = validateTree(input.tree);
  const researchCase = validateCase(input.case, dir);
  const counts = { people: researchCase.people.length, artifacts: researchCase.artifacts.length, claims: researchCase.claims.length, relationships: researchCase.relationships.length, searches: researchCase.searches.length, tasks: researchCase.tasks?.length ?? 0, treePeople: tree.people.length };
  const contentHash = canonicalHash({ tree: { people: tree.people, relations: tree.relations }, case: researchCase });
  const state = syncState(dir);
  const current = workspaceHash(dir);

  if (state) {
    if ((input.baseVersion ?? null) !== state.version && !(state.contentHash === contentHash)) {
      throw new SyncError('На сервере версия ' + state.version + ', а синхронизация собрана от ' + (input.baseVersion ?? 'пустой') + '. Обновите базовую версию и повторите.', 409, { serverVersion: state.version });
    }
    if (current !== state.appliedHash && !input.replaceExisting) {
      throw new SyncError('Данные на сервере изменились после прошлой синхронизации. Сохраните их и повторите с replaceExisting.', 409, { drift: true });
    }
    if (state.contentHash === contentHash && current === state.appliedHash) return { status: 'unchanged', version: state.version, counts };
  } else if (current && !input.replaceExisting) {
    throw new SyncError('В аккаунте уже есть древо, созданное на сервере. Первая синхронизация заменит его: повторите с replaceExisting. Копия сохранится.', 409, { existing: true });
  }

  let backup: string | undefined;
  if (current) {
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    const backupDir = path.join(dir, 'sync-backups', stamp);
    fs.mkdirSync(backupDir, { recursive: true });
    for (const name of ['tree.json', 'research-case.json', 'sync.json']) {
      const from = path.join(dir, name);
      if (fs.existsSync(from)) fs.copyFileSync(from, path.join(backupDir, name));
    }
    backup = path.relative(dataRoot(), backupDir);
    const all = fs.readdirSync(path.join(dir, 'sync-backups')).sort();
    for (const old of all.slice(0, Math.max(0, all.length - BACKUPS_KEPT))) fs.rmSync(path.join(dir, 'sync-backups', old), { recursive: true, force: true });
  }

  const stamp = now.toISOString();
  const caseToWrite: ResearchCase = { ...researchCase, updatedAt: stamp };
  writeAtomic(path.join(dir, 'tree.json'), JSON.stringify({ people: tree.people, relations: tree.relations, history: [] }, null, 2));
  writeAtomic(path.join(dir, 'research-case.json'), JSON.stringify(caseToWrite, null, 2));
  const next: SyncState = { locked: true, source, version, contentHash, appliedHash: workspaceHash(dir), importedAt: stamp };
  writeAtomic(stateFile(dir), JSON.stringify(next, null, 2));
  return { status: 'imported', version, backup, counts };
}

function writeAtomic(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.' + process.pid + '.sync.tmp';
  fs.writeFileSync(temp, content);
  fs.renameSync(temp, file);
}

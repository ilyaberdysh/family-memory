import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { db } from './db.js';

/**
 * Read-only links to one user's tree. The token is shown once; only its hash is stored.
 * A link can be revoked or rotated (revoke + new token with the same settings).
 */
export type ShareLink = { id: string; label: string | null; showLiving: boolean; includeMedia: boolean; createdAt: string; revokedAt: string | null; lastUsedAt: string | null };
type Row = { id: string; user_id: string; token_hash: string; label: string | null; show_living: number; include_media: number; created_at: string; revoked_at: string | null; last_used_at: string | null };

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MAX_ACTIVE = 20;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const toLink = (row: Row): ShareLink => ({ id: row.id, label: row.label, showLiving: Boolean(row.show_living), includeMedia: Boolean(row.include_media), createdAt: row.created_at, revokedAt: row.revoked_at, lastUsedAt: row.last_used_at });

export function listShares(userId: string): ShareLink[] {
  return (db().prepare('SELECT * FROM share_links WHERE user_id = ? ORDER BY created_at DESC').all(userId) as Row[]).map(toLink);
}

/** How the account is exposed through links right now: active links, and how many show living relatives or scans. */
export function shareExposure(userId: string): { active: number; showLiving: number; includeMedia: number } {
  const row = db().prepare('SELECT COUNT(*) AS active, COALESCE(SUM(show_living), 0) AS showLiving, COALESCE(SUM(include_media), 0) AS includeMedia FROM share_links WHERE user_id = ? AND revoked_at IS NULL').get(userId) as { active: number; showLiving: number; includeMedia: number };
  return { active: row.active, showLiving: row.showLiving, includeMedia: row.includeMedia };
}

export function createShare(userId: string, input: { label?: unknown; showLiving?: unknown; includeMedia?: unknown }): { link: ShareLink; token: string } {
  const active = db().prepare('SELECT COUNT(*) AS n FROM share_links WHERE user_id = ? AND revoked_at IS NULL').get(userId) as { n: number };
  if (active.n >= MAX_ACTIVE) throw new Error('Слишком много активных ссылок. Отзовите ненужные.');
  const token = randomBytes(32).toString('base64url');
  const id = randomUUID();
  const label = String(input.label ?? '').trim().slice(0, 80) || null;
  db().prepare('INSERT INTO share_links (id, user_id, token_hash, label, show_living, include_media, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, userId, hashToken(token), label, input.showLiving === true ? 1 : 0, input.includeMedia === true && input.showLiving === true ? 1 : 0, new Date().toISOString());
  return { link: toLink(db().prepare('SELECT * FROM share_links WHERE id = ?').get(id) as Row), token };
}

function ownRow(userId: string, id: string): Row {
  const row = db().prepare('SELECT * FROM share_links WHERE id = ? AND user_id = ?').get(id, userId) as Row | undefined;
  if (!row) throw new Error('Ссылка не найдена.');
  return row;
}

export function revokeShare(userId: string, id: string): ShareLink {
  const row = ownRow(userId, id);
  if (!row.revoked_at) db().prepare('UPDATE share_links SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  return toLink(ownRow(userId, id));
}

export function rotateShare(userId: string, id: string): { link: ShareLink; token: string } {
  const row = ownRow(userId, id);
  revokeShare(userId, id);
  return createShare(userId, { label: row.label, showLiving: Boolean(row.show_living), includeMedia: Boolean(row.include_media) });
}

/** Resolves an active link. Unknown, malformed and revoked tokens look the same to the caller. */
export function shareForToken(token: string | undefined): (ShareLink & { userId: string }) | null {
  if (!token || !TOKEN.test(token)) return null;
  const row = db().prepare('SELECT * FROM share_links WHERE token_hash = ? AND revoked_at IS NULL').get(hashToken(token)) as Row | undefined;
  if (!row) return null;
  const now = new Date().toISOString();
  if (!row.last_used_at || row.last_used_at.slice(0, 13) !== now.slice(0, 13)) db().prepare('UPDATE share_links SET last_used_at = ? WHERE id = ?').run(now, row.id);
  return { ...toLink(row), userId: row.user_id };
}

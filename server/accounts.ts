import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { db } from './db.js';
import { dataRoot, userWorkspaceDir } from './workspace.js';

export type Role = 'user' | 'admin';
export type User = { id: string; email: string; name: string | null; role: Role; createdAt: string; lastLoginAt: string | null };

type UserRow = { id: string; email: string; name: string | null; password_hash: string; role: Role; created_at: string; last_login_at: string | null };

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, keylen: 64 };
const SESSION_DAYS = 30;
export const PASSWORD_MIN = 10;
const PASSWORD_MAX = 200;
const LEGACY_FILES = ['tree.json', 'research-case.json'];

export class AccountError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 128 * SCRYPT.N * SCRYPT.r * 2 });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const N = Number(n);
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64'), expected.length, { N, r: Number(r), p: Number(p), maxmem: 128 * N * Number(r) * 2 });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Spent on unknown emails so a login response time does not reveal registered addresses. */
const DUMMY_HASH = hashPassword(randomUUID());

export function normalizeEmail(value: unknown): string {
  const email = String(value ?? '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AccountError('Проверьте адрес почты.');
  return email;
}

function validatePassword(value: unknown): string {
  const password = String(value ?? '');
  if (password.length < PASSWORD_MIN) throw new AccountError(`Пароль — не короче ${PASSWORD_MIN} символов.`);
  if (password.length > PASSWORD_MAX) throw new AccountError('Слишком длинный пароль.');
  return password;
}

export function adminEmails(): Set<string> {
  return new Set((process.env.ADMIN_EMAILS ?? '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean));
}

function toUser(row: UserRow): User {
  return { id: row.id, email: row.email, name: row.name, role: row.role, createdAt: row.created_at, lastLoginAt: row.last_login_at };
}

function findRowByEmail(email: string): UserRow | undefined {
  return db().prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
}

export function getUser(id: string): User | null {
  const row = db().prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  return row ? toUser(row) : null;
}

export function getUserByEmail(email: string): User | null {
  const row = findRowByEmail(email.trim().toLowerCase());
  return row ? toUser(row) : null;
}

export function listUsers(): User[] {
  return (db().prepare('SELECT * FROM users ORDER BY created_at').all() as UserRow[]).map(toUser);
}

export function registrationOpen(): boolean {
  return (process.env.REGISTRATION ?? 'open').toLowerCase() !== 'closed';
}

export async function registerUser(input: { email: unknown; password: unknown; name?: unknown; invite?: unknown }): Promise<User> {
  const email = normalizeEmail(input.email);
  const password = validatePassword(input.password);
  const isAdmin = adminEmails().has(email);
  if (!isAdmin && !registrationOpen()) throw new AccountError('Регистрация закрыта.', 403);
  const invite = process.env.INVITE_CODE?.trim();
  if (!isAdmin && invite && String(input.invite ?? '').trim() !== invite) throw new AccountError('Нужен код приглашения.', 403);
  const name = String(input.name ?? '').trim().slice(0, 80) || null;
  const passwordHash = await hashPassword(password);
  if (findRowByEmail(email)) throw new AccountError('Такой адрес уже зарегистрирован. Войдите.', 409);
  const id = randomUUID();
  try {
    db().prepare('INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, email, name, passwordHash, isAdmin ? 'admin' : 'user', new Date().toISOString());
  } catch (error) {
    if (/UNIQUE/i.test((error as Error).message)) throw new AccountError('Такой адрес уже зарегистрирован. Войдите.', 409);
    throw error;
  }
  fs.mkdirSync(userWorkspaceDir(id), { recursive: true });
  if (isAdmin) claimLegacyData(id);
  return getUser(id)!;
}

export async function authenticate(emailValue: unknown, passwordValue: unknown): Promise<User> {
  let email = '';
  try {
    email = normalizeEmail(emailValue);
  } catch {
    await verifyPassword(String(passwordValue ?? ''), await DUMMY_HASH);
    throw new AccountError('Неверная почта или пароль.', 401);
  }
  const row = findRowByEmail(email);
  const ok = await verifyPassword(String(passwordValue ?? '').slice(0, PASSWORD_MAX), row?.password_hash ?? await DUMMY_HASH);
  if (!row || !ok) throw new AccountError('Неверная почта или пароль.', 401);
  const role: Role = adminEmails().has(row.email) ? 'admin' : row.role;
  db().prepare('UPDATE users SET last_login_at = ?, role = ? WHERE id = ?').run(new Date().toISOString(), role, row.id);
  if (role === 'admin') claimLegacyData(row.id);
  return getUser(row.id)!;
}

export async function setPassword(emailValue: unknown, passwordValue: unknown): Promise<void> {
  const email = normalizeEmail(emailValue);
  const row = findRowByEmail(email);
  if (!row) throw new AccountError('Пользователь не найден.', 404);
  const passwordHash = await hashPassword(validatePassword(passwordValue));
  db().prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, row.id);
  db().prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id);
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string): { token: string; maxAgeMs: number } {
  const token = randomBytes(32).toString('base64url');
  const maxAgeMs = SESSION_DAYS * 24 * 60 * 60 * 1000;
  const now = Date.now();
  db().prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date(now).toISOString());
  db().prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(tokenHash(token), userId, new Date(now).toISOString(), new Date(now + maxAgeMs).toISOString());
  return { token, maxAgeMs };
}

export function userForSession(token: string | undefined): User | null {
  if (!token) return null;
  const row = db().prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?').get(tokenHash(token)) as { user_id: string; expires_at: string } | undefined;
  if (!row || row.expires_at < new Date().toISOString()) return null;
  return getUser(row.user_id);
}

export function deleteSession(token: string | undefined): void {
  if (token) db().prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
}

/**
 * Before accounts, one shared tree.json and research-case.json lived in DATA_DIR.
 * The first admin from ADMIN_EMAILS receives them. A copy stays in legacy-backup-*.
 */
export function claimLegacyData(userId: string): string[] {
  const rootDir = dataRoot();
  const present = LEGACY_FILES.filter(name => fs.existsSync(path.join(rootDir, name)));
  if (!present.length) return [];
  const target = userWorkspaceDir(userId);
  fs.mkdirSync(target, { recursive: true });
  if (present.some(name => fs.existsSync(path.join(target, name)))) {
    console.warn('[accounts] legacy data not moved: the admin workspace already has its own files.');
    return [];
  }
  const backup = path.join(rootDir, `legacy-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(backup, { recursive: true });
  for (const name of present) fs.copyFileSync(path.join(rootDir, name), path.join(backup, name));
  for (const name of present) fs.renameSync(path.join(rootDir, name), path.join(target, name));
  console.log(`[accounts] legacy data moved to the admin workspace: ${present.join(', ')}; backup in ${path.basename(backup)}`);
  return present;
}

/** Fixed-window limiter in memory: enough for one container. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly limit: number, private readonly windowMs: number) {}

  /** Returns seconds to wait, or 0 if the attempt is allowed. Records the attempt. */
  take(key: string, now = Date.now()): number {
    const recent = (this.hits.get(key) ?? []).filter(time => now - time < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return Math.ceil((recent[0] + this.windowMs - now) / 1000);
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.prune(now);
    return 0;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private prune(now: number) {
    for (const [key, times] of this.hits) if (times.every(time => now - time >= this.windowMs)) this.hits.delete(key);
  }
}

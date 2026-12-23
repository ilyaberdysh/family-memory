import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import type { UIMessage } from 'ai';
import { AccountError, RateLimiter, authenticate, createSession, deleteSession, hashPassword, registerUser, setPassword, userForSession, verifyPassword } from '../server/accounts.js';
import { trimHistory } from '../server/agent.js';
import { closeDb } from '../server/db.js';
import { getResearchCase } from '../server/research-store.js';
import { change, getTree, resetTree } from '../server/tree-store.js';
import { checkLimits, costUsd, recordRequest, recordTokens, userUsage } from '../server/usage.js';
import { runInWorkspace, userWorkspaceDir } from '../server/workspace.js';

let dataDir = '';
const ENV_KEYS = ['DATA_DIR', 'ADMIN_EMAILS', 'REGISTRATION', 'INVITE_CODE', 'AI_LIMIT_USER_DAILY_REQUESTS', 'AI_LIMIT_USER_DAILY_USD', 'AI_LIMIT_USER_MONTHLY_USD', 'AI_LIMIT_GLOBAL_DAILY_USD'];
const savedEnv = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-roots-accounts-'));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.DATA_DIR = dataDir;
});

afterEach(() => {
  closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

const PASSWORD = 'correct horse battery';

test('password hashes are salted scrypt and verify only the right password', async () => {
  const first = await hashPassword(PASSWORD);
  const second = await hashPassword(PASSWORD);
  assert.match(first, /^scrypt\$32768\$8\$1\$/);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(PASSWORD, first), true);
  assert.equal(await verifyPassword('wrong password!', first), false);
});

test('registration validates input, rejects duplicates and signs in with the right password only', async () => {
  await assert.rejects(registerUser({ email: 'not-an-email', password: PASSWORD }), AccountError);
  await assert.rejects(registerUser({ email: 'a@example.test', password: 'short' }), /не короче 10/);
  const user = await registerUser({ email: ' Anna@Example.test ', password: PASSWORD, name: 'Анна' });
  assert.equal(user.email, 'anna@example.test');
  assert.equal(user.role, 'user');
  await assert.rejects(registerUser({ email: 'anna@example.test', password: PASSWORD }), /уже зарегистрирован/);
  assert.equal((await authenticate('ANNA@example.test', PASSWORD)).id, user.id);
  await assert.rejects(authenticate('anna@example.test', 'wrong password!'), /Неверная почта или пароль/);
  await assert.rejects(authenticate('nobody@example.test', PASSWORD), /Неверная почта или пароль/);
});

test('closed registration and invite codes stop strangers but not the admin', async () => {
  process.env.ADMIN_EMAILS = 'owner@example.test';
  process.env.REGISTRATION = 'closed';
  await assert.rejects(registerUser({ email: 'guest@example.test', password: PASSWORD }), /закрыта/);
  assert.equal((await registerUser({ email: 'owner@example.test', password: PASSWORD })).role, 'admin');
  process.env.REGISTRATION = 'open';
  process.env.INVITE_CODE = 'roots-2027';
  await assert.rejects(registerUser({ email: 'guest@example.test', password: PASSWORD, invite: 'nope' }), /приглашения/);
  assert.ok(await registerUser({ email: 'guest@example.test', password: PASSWORD, invite: 'roots-2027' }));
});

test('sessions resolve to their user, expire on logout and on password change', async () => {
  const user = await registerUser({ email: 'b@example.test', password: PASSWORD });
  const { token } = createSession(user.id);
  assert.equal(userForSession(token)?.id, user.id);
  assert.equal(userForSession('forged-token'), null);
  deleteSession(token);
  assert.equal(userForSession(token), null);
  const second = createSession(user.id);
  await setPassword('b@example.test', 'another long password');
  assert.equal(userForSession(second.token), null);
  assert.ok(await authenticate('b@example.test', 'another long password'));
});

test('each user works in an isolated workspace: tree, research case and reset', async () => {
  const anna = await registerUser({ email: 'anna@example.test', password: PASSWORD });
  const boris = await registerUser({ email: 'boris@example.test', password: PASSWORD });
  runInWorkspace(anna.id, () => change('add', tree => { tree.people.push({ id: 'p1', name: 'Вымышленный Предок', provenance: 'told', createdAt: new Date().toISOString() }); }));
  assert.equal(runInWorkspace(anna.id, () => getTree().people.length), 1);
  assert.equal(runInWorkspace(boris.id, () => getTree().people.length), 0);
  runInWorkspace(boris.id, () => resetTree());
  assert.equal(runInWorkspace(anna.id, () => getTree().people.length), 1, 'reset by another user must not touch this tree');
  assert.equal(runInWorkspace(boris.id, () => getResearchCase().people.length), 0);
  assert.ok(fs.existsSync(path.join(userWorkspaceDir(anna.id), 'tree.json')));
  assert.equal(fs.existsSync(path.join(dataDir, 'tree.json')), false);
});

test('workspace ids cannot escape the data folder', () => {
  assert.throws(() => userWorkspaceDir('../../etc'), /Некорректный/);
});

test('the admin from ADMIN_EMAILS receives the pre-accounts data, with a backup kept', async () => {
  const legacyTree = { people: [{ id: 'x1', name: 'Старый Предок', provenance: 'told', createdAt: '2026-01-01T00:00:00.000Z' }], relations: [], history: [] };
  fs.writeFileSync(path.join(dataDir, 'tree.json'), JSON.stringify(legacyTree));
  fs.writeFileSync(path.join(dataDir, 'research-case.json'), JSON.stringify({ schemaVersion: 1, people: [], artifacts: [], claims: [], relationships: [], searches: [] }));
  process.env.ADMIN_EMAILS = 'owner@example.test';

  const guest = await registerUser({ email: 'guest@example.test', password: PASSWORD });
  assert.equal(runInWorkspace(guest.id, () => getTree().people.length), 0, 'a regular user must not receive the legacy data');
  assert.ok(fs.existsSync(path.join(dataDir, 'tree.json')));

  const owner = await registerUser({ email: 'Owner@example.test', password: PASSWORD });
  assert.equal(owner.role, 'admin');
  assert.equal(runInWorkspace(owner.id, () => getTree().people[0]?.name), 'Старый Предок');
  assert.equal(fs.existsSync(path.join(dataDir, 'tree.json')), false);
  const backups = fs.readdirSync(dataDir).filter(name => name.startsWith('legacy-backup-'));
  assert.equal(backups.length, 1);
  assert.deepEqual(fs.readdirSync(path.join(dataDir, backups[0])).sort(), ['research-case.json', 'tree.json']);
});

test('an admin added to ADMIN_EMAILS later receives the legacy data on next login', async () => {
  const owner = await registerUser({ email: 'owner@example.test', password: PASSWORD });
  fs.writeFileSync(path.join(dataDir, 'tree.json'), JSON.stringify({ people: [], relations: [], history: [] }));
  process.env.ADMIN_EMAILS = 'owner@example.test';
  assert.equal((await authenticate('owner@example.test', PASSWORD)).role, 'admin');
  assert.ok(fs.existsSync(path.join(userWorkspaceDir(owner.id), 'tree.json')));
});

test('cost estimate uses the model price and cached input rate', () => {
  const cost = costUsd('gpt-6.1-terra', { inputTokens: 1_000_000, cachedInputTokens: 500_000, outputTokens: 100_000 });
  assert.ok(Math.abs(cost - (0.5 * 1 + 0.5 * 0.05 + 0.1 * 5)) < 1e-9);
  assert.ok(costUsd('unknown-model', { inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0 }) >= 5, 'unknown models are priced conservatively');
});

test('per-user limits stop the agent with an honest message; admins only face the global ceiling', async () => {
  process.env.AI_LIMIT_USER_DAILY_REQUESTS = '2';
  process.env.AI_LIMIT_USER_DAILY_USD = '0.5';
  process.env.AI_LIMIT_GLOBAL_DAILY_USD = '3';
  process.env.ADMIN_EMAILS = 'owner@example.test';
  const user = await registerUser({ email: 'c@example.test', password: PASSWORD });
  const owner = await registerUser({ email: 'owner@example.test', password: PASSWORD });

  recordRequest(user.id);
  recordRequest(user.id);
  const byCount = checkLimits(user.id, false, { newRequest: true });
  assert.equal(byCount.ok, false);
  assert.match(!byCount.ok ? byCount.message : '', /лимит сообщений/);
  assert.equal(checkLimits(user.id, false, { newRequest: false }).ok, true, 'a running answer may finish its steps under the request limit');

  recordTokens(user.id, 'gpt-5.5', { inputTokens: 100_000, cachedInputTokens: 0, outputTokens: 0 });
  assert.equal(userUsage(user.id).today.costUsd, 0.5);
  assert.equal(checkLimits(user.id, false, { newRequest: false }).ok, false, 'the daily spend limit stops further steps');

  assert.equal(checkLimits(owner.id, true, { newRequest: true }).ok, true);
  recordTokens(owner.id, 'gpt-5.5', { inputTokens: 500_000, cachedInputTokens: 0, outputTokens: 0 });
  const global = checkLimits(owner.id, true, { newRequest: true });
  assert.equal(global.ok, false);
  assert.equal(!global.ok && global.scope, 'global');
});

test('a limit of 0 turns that limit off', async () => {
  process.env.AI_LIMIT_USER_DAILY_REQUESTS = '0';
  const user = await registerUser({ email: 'd@example.test', password: PASSWORD });
  for (let index = 0; index < 60; index += 1) recordRequest(user.id);
  assert.equal(checkLimits(user.id, false, { newRequest: true }).ok, true);
});

test('login rate limiter blocks after the limit within the window', () => {
  const limiter = new RateLimiter(3, 60_000);
  assert.equal(limiter.take('ip', 0), 0);
  assert.equal(limiter.take('ip', 1), 0);
  assert.equal(limiter.take('ip', 2), 0);
  assert.ok(limiter.take('ip', 3) > 0);
  assert.equal(limiter.take('ip', 60_001), 0);
});

test('long conversations are trimmed to recent messages starting with a user turn', () => {
  const messages = Array.from({ length: 50 }, (_, index) => ({ id: String(index), role: index % 2 ? 'assistant' : 'user', parts: [{ type: 'text', text: String(index) }] })) as UIMessage[];
  const trimmed = trimHistory(messages, 9);
  assert.equal(trimmed[0].role, 'user');
  assert.ok(trimmed.length <= 9);
  assert.equal(trimmed.at(-1)?.id, '49');
  assert.equal(trimHistory(messages.slice(0, 3), 9).length, 3);
});

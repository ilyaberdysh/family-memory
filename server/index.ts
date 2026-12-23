import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { UIMessage } from 'ai';
import { AccountError, RateLimiter, authenticate, createSession, deleteSession, listUsers, registerUser, registrationOpen, userForSession, type User } from './accounts.js';
import { streamAgentReply } from './agent.js';
import { db } from './db.js';
import { resolveModel } from './model.js';
import { auditEvidence, backfillTreeEvidence, getResearchCase, reconcileResearchWithTree } from './research-store.js';
import { renderResearchReport } from './research-report.js';
import { deletePerson, getTree, resetTree, undo } from './tree-store.js';
import { withPersistenceTransaction } from './persistence-transaction.js';
import { checkLimits, globalUsage, limits, priceFor, userUsage } from './usage.js';
import { runInWorkspace } from './workspace.js';

const app = express();
const server = http.createServer(app);
const port = Number(process.env.PORT ?? 4310);
const production = process.env.NODE_ENV === 'production';
const SESSION_COOKIE = 'roots_session';
const CSRF_HEADER = 'x-roots-request';

db();

// Behind Coolify's proxy the client address is in X-Forwarded-For. TRUST_PROXY=1 trusts one hop.
const trustProxy = process.env.TRUST_PROXY?.trim();
if (trustProxy) app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy === 'true' ? 1 : trustProxy);

app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

declare module 'express-serve-static-core' {
  interface Request { user?: User }
}

function readCookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

function secureCookies(request: Request): boolean {
  return production || request.secure;
}

function setSessionCookie(request: Request, response: Response, userId: string) {
  const { token, maxAgeMs } = createSession(userId);
  response.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: secureCookies(request), path: '/', maxAge: maxAgeMs });
}

/**
 * CSRF: the session cookie is SameSite=Lax, and every state change needs a custom header.
 * A cross-site form cannot set it, and a cross-site fetch with it needs CORS, which the server does not allow.
 */
app.use('/api', (request, response, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return next();
  if (request.get(CSRF_HEADER) !== '1') {
    response.status(403).json({ error: 'Запрос отклонён: нет заголовка приложения.' });
    return;
  }
  const origin = request.get('origin');
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch { /* invalid origin */ }
    if (host !== request.get('host')) {
      response.status(403).json({ error: 'Запрос с другого сайта отклонён.' });
      return;
    }
  }
  next();
});

app.use('/api', (request, _response, next) => {
  const user = userForSession(readCookie(request, SESSION_COOKIE));
  if (user) request.user = user;
  next();
});

function sendAccountError(response: Response, error: unknown) {
  if (error instanceof AccountError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  console.error('[accounts] error:', (error as Error).message);
  response.status(500).json({ error: 'Не получилось. Повторите попытку.' });
}

const loginByIp = new RateLimiter(20, 15 * 60_000);
const loginByEmail = new RateLimiter(8, 15 * 60_000);
const registerByIp = new RateLimiter(5, 60 * 60_000);

function limited(response: Response, seconds: number): boolean {
  if (!seconds) return false;
  response.set('Retry-After', String(seconds));
  response.status(429).json({ error: `Слишком много попыток. Подождите ${Math.ceil(seconds / 60)} мин.` });
  return true;
}

app.get('/api/health', (_request, response) => {
  response.json({ model: resolveModel().status });
});

app.post('/api/auth/register', async (request, response) => {
  if (limited(response, registerByIp.take(request.ip ?? 'unknown'))) return;
  try {
    const user = await registerUser(request.body ?? {});
    setSessionCookie(request, response, user.id);
    response.status(201).json({ user });
  } catch (error) {
    sendAccountError(response, error);
  }
});

app.post('/api/auth/login', async (request, response) => {
  const emailKey = String(request.body?.email ?? '').trim().toLowerCase().slice(0, 254);
  if (limited(response, loginByIp.take(request.ip ?? 'unknown'))) return;
  if (limited(response, loginByEmail.take(emailKey))) return;
  try {
    const user = await authenticate(request.body?.email, request.body?.password);
    loginByEmail.reset(emailKey);
    setSessionCookie(request, response, user.id);
    response.json({ user });
  } catch (error) {
    sendAccountError(response, error);
  }
});

app.post('/api/auth/logout', (request, response) => {
  deleteSession(readCookie(request, SESSION_COOKIE));
  response.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: secureCookies(request), path: '/' });
  response.json({ ok: true });
});

app.get('/api/auth/config', (_request, response) => {
  response.json({ registration: registrationOpen() ? 'open' : 'closed', invite: Boolean(process.env.INVITE_CODE?.trim()) });
});

function accountView(user: User) {
  const current = limits();
  const usage = userUsage(user.id);
  return {
    user,
    usage: { today: usage.today, month: usage.month },
    limits: user.role === 'admin' ? null : { dailyRequests: current.userDailyRequests, dailyUsd: current.userDailyUsd, monthlyUsd: current.userMonthlyUsd },
    agent: checkLimits(user.id, user.role === 'admin', { newRequest: true }),
  };
}

/** Everything below needs a signed-in user and works only inside that user's workspace. */
const evidenceBackfilled = new Set<string>();
app.use('/api', (request, response, next) => {
  const user = request.user;
  if (!user) {
    response.status(401).json({ error: 'Нужно войти.' });
    return;
  }
  runInWorkspace(user.id, () => {
    if (!evidenceBackfilled.has(user.id)) {
      backfillTreeEvidence(getTree());
      evidenceBackfilled.add(user.id);
    }
    next();
  });
});

app.get('/api/auth/me', (request, response) => {
  response.json(accountView(request.user!));
});

function requireAdmin(request: Request, response: Response, next: NextFunction) {
  if (request.user?.role !== 'admin') {
    response.status(403).json({ error: 'Только для администратора.' });
    return;
  }
  next();
}

app.get('/api/admin/users', requireAdmin, (_request, response) => {
  const model = resolveModel();
  response.json({
    model: model.status,
    price: model.model ? priceFor(model.modelId) : null,
    limits: limits(),
    global: globalUsage(),
    users: listUsers().map(user => ({ ...user, usage: userUsage(user.id) })),
  });
});

app.get('/api/tree', (_request, response) => {
  response.json(getTree());
});

app.get('/api/research', (_request, response) => {
  response.json(getResearchCase());
});

app.get('/api/research/audit', (_request, response) => {
  response.json(auditEvidence(getResearchCase(), getTree()));
});

app.get('/api/research/report', (request, response) => {
  const redactLivingPeople = request.query.redact !== 'false';
  response.type('text/markdown; charset=utf-8').send(renderResearchReport({ redactLivingPeople }));
});

app.post('/api/tree/undo', (_request, response) => {
  const tree = withPersistenceTransaction(() => {
    const next = undo();
    reconcileResearchWithTree(next);
    return next;
  });
  response.json(tree);
});

app.post('/api/tree/reset', (_request, response) => {
  const tree = withPersistenceTransaction(() => {
    const next = resetTree();
    reconcileResearchWithTree(next);
    return next;
  });
  response.json(tree);
});

app.delete('/api/tree/people/:id', (request, response) => {
  try {
    const tree = withPersistenceTransaction(() => {
      const next = deletePerson(request.params.id);
      reconcileResearchWithTree(next);
      return next;
    });
    response.json(tree);
  } catch (error) {
    response.status(404).json({ error: (error as Error).message });
  }
});

app.post('/api/chat', async (request, response) => {
  const messages = request.body?.messages as UIMessage[] | undefined;
  if (!Array.isArray(messages)) {
    response.status(400).json({ error: 'Нужен список сообщений.' });
    return;
  }
  const user = request.user!;
  await streamAgentReply(messages, response, { id: user.id, isAdmin: user.role === 'admin' });
});

app.use('/api', (_request, response) => {
  response.status(404).json({ error: 'Нет такого адреса.' });
});

if (production) {
  const dist = path.resolve('dist');
  app.use(express.static(dist));
  app.get('/{*path}', (_request, response) => response.sendFile(path.join(dist, 'index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
  app.use(vite.middlewares);
}

// HOST=0.0.0.0 inside the container; loopback by default for the local stand.
server.listen(port, process.env.HOST ?? '127.0.0.1', () => {
  console.log(`Корни: http://localhost:${port}`);
});

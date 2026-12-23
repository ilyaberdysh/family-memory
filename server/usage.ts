import type { LanguageModelUsage } from 'ai';
import { db } from './db.js';

/**
 * USD per 1M tokens, Standard tier, prompts up to 272K tokens.
 * Source: developers.openai.com/api/docs/pricing and model pages, checked 2026-12-23.
 */
export const MODEL_PRICES: Record<string, { input: number; cachedInput: number; output: number }> = {
  'gpt-6.3-astra': { input: 8, cachedInput: 0.4, output: 40 },
  'gpt-6.2-sol': { input: 2, cachedInput: 0.1, output: 10 },
  'gpt-6.1-terra': { input: 1, cachedInput: 0.05, output: 5 },
  'gpt-6-luna': { input: 0.1, cachedInput: 0.01, output: 0.5 },
  'gpt-5.5': { input: 5, cachedInput: 0.5, output: 30 },
  'gpt-5.4': { input: 2.5, cachedInput: 0.25, output: 15 },
  'gpt-5.4-mini': { input: 0.75, cachedInput: 0.075, output: 4.5 },
};

/** Unknown models are priced like the most expensive one so limits stay conservative. */
const FALLBACK_PRICE = MODEL_PRICES['gpt-6.3-astra'];

export function priceFor(modelId: string): { input: number; cachedInput: number; output: number; known: boolean } {
  const override = {
    input: envNumber('AI_PRICE_INPUT_PER_1M'),
    cachedInput: envNumber('AI_PRICE_CACHED_INPUT_PER_1M'),
    output: envNumber('AI_PRICE_OUTPUT_PER_1M'),
  };
  const base = MODEL_PRICES[modelId] ?? MODEL_PRICES[modelId.replace(/-\d{4}-\d{2}-\d{2}$/, '')];
  const price = base ?? FALLBACK_PRICE;
  return {
    input: override.input ?? price.input,
    cachedInput: override.cachedInput ?? override.input ?? price.cachedInput,
    output: override.output ?? price.output,
    known: Boolean(base) || (override.input !== undefined && override.output !== undefined),
  };
}

export type TokenUsage = { inputTokens: number; cachedInputTokens: number; outputTokens: number };

export function tokensOf(usage: LanguageModelUsage): TokenUsage {
  const input = usage.inputTokens ?? 0;
  const cached = usage.inputTokenDetails?.cacheReadTokens ?? 0;
  return { inputTokens: input, cachedInputTokens: Math.min(cached, input), outputTokens: usage.outputTokens ?? 0 };
}

/** Cache writes are billed at or above the input rate; counting them as input keeps the estimate close. */
export function costUsd(modelId: string, usage: TokenUsage): number {
  const price = priceFor(modelId);
  const uncached = usage.inputTokens - usage.cachedInputTokens;
  return (uncached * price.input + usage.cachedInputTokens * price.cachedInput + usage.outputTokens * price.output) / 1_000_000;
}

function envNumber(name: string): number | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** A limit of 0 turns that limit off. An unset variable uses the default. */
function limit(name: string, fallback: number): number | null {
  const value = envNumber(name) ?? fallback;
  return value === 0 ? null : value;
}

export type Limits = {
  userDailyRequests: number | null;
  userDailyUsd: number | null;
  userMonthlyUsd: number | null;
  globalDailyUsd: number | null;
};

export function limits(): Limits {
  return {
    userDailyRequests: limit('AI_LIMIT_USER_DAILY_REQUESTS', 40),
    userDailyUsd: limit('AI_LIMIT_USER_DAILY_USD', 1),
    userMonthlyUsd: limit('AI_LIMIT_USER_MONTHLY_USD', 5),
    globalDailyUsd: limit('AI_LIMIT_GLOBAL_DAILY_USD', 10),
  };
}

/** Days and months are counted in UTC. */
export function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export type UsageTotals = { requests: number; inputTokens: number; cachedInputTokens: number; outputTokens: number; costUsd: number };

const TOTALS_SQL = 'COALESCE(SUM(requests), 0) AS requests, COALESCE(SUM(input_tokens), 0) AS inputTokens, COALESCE(SUM(cached_input_tokens), 0) AS cachedInputTokens, COALESCE(SUM(output_tokens), 0) AS outputTokens, COALESCE(SUM(cost_usd), 0) AS costUsd';

export function userUsage(userId: string, date = new Date()): { today: UsageTotals; month: UsageTotals } {
  const day = utcDay(date);
  return {
    today: db().prepare(`SELECT ${TOTALS_SQL} FROM usage_daily WHERE user_id = ? AND day = ?`).get(userId, day) as UsageTotals,
    month: db().prepare(`SELECT ${TOTALS_SQL} FROM usage_daily WHERE user_id = ? AND day LIKE ?`).get(userId, `${day.slice(0, 7)}-%`) as UsageTotals,
  };
}

export function globalUsage(date = new Date()): { today: UsageTotals; month: UsageTotals } {
  const day = utcDay(date);
  return {
    today: db().prepare(`SELECT ${TOTALS_SQL} FROM usage_daily WHERE day = ?`).get(day) as UsageTotals,
    month: db().prepare(`SELECT ${TOTALS_SQL} FROM usage_daily WHERE day LIKE ?`).get(`${day.slice(0, 7)}-%`) as UsageTotals,
  };
}

function upsert(userId: string, day: string, delta: { requests?: number; tokens?: TokenUsage; costUsd?: number }) {
  db().prepare(`INSERT INTO usage_daily (user_id, day, requests, input_tokens, cached_input_tokens, output_tokens, cost_usd)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, day) DO UPDATE SET
      requests = requests + excluded.requests,
      input_tokens = input_tokens + excluded.input_tokens,
      cached_input_tokens = cached_input_tokens + excluded.cached_input_tokens,
      output_tokens = output_tokens + excluded.output_tokens,
      cost_usd = cost_usd + excluded.cost_usd`)
    .run(userId, day, delta.requests ?? 0, delta.tokens?.inputTokens ?? 0, delta.tokens?.cachedInputTokens ?? 0, delta.tokens?.outputTokens ?? 0, delta.costUsd ?? 0);
}

export function recordRequest(userId: string, date = new Date()): void {
  upsert(userId, utcDay(date), { requests: 1 });
}

export function recordTokens(userId: string, modelId: string, tokens: TokenUsage, date = new Date()): number {
  const cost = costUsd(modelId, tokens);
  upsert(userId, utcDay(date), { tokens, costUsd: cost });
  return cost;
}

export type LimitCheck = { ok: true } | { ok: false; scope: 'user' | 'global'; message: string };

/** Admins skip personal limits; the global ceiling applies to everyone. */
export function checkLimits(userId: string, isAdmin: boolean, options: { newRequest: boolean }, date = new Date()): LimitCheck {
  const current = limits();
  const global = globalUsage(date);
  if (current.globalDailyUsd !== null && global.today.costUsd >= current.globalDailyUsd) {
    return { ok: false, scope: 'global', message: 'Сегодня сервис исчерпал общий бюджет на модель. Попробуйте завтра: древо и материалы доступны и без агента.' };
  }
  if (isAdmin) return { ok: true };
  const mine = userUsage(userId, date);
  if (options.newRequest && current.userDailyRequests !== null && mine.today.requests >= current.userDailyRequests) {
    return { ok: false, scope: 'user', message: `На сегодня лимит сообщений агенту исчерпан (${current.userDailyRequests} в день). Он обновится в 03:00 по Москве.` };
  }
  if (current.userDailyUsd !== null && mine.today.costUsd >= current.userDailyUsd) {
    return { ok: false, scope: 'user', message: 'На сегодня лимит работы агента исчерпан. Он обновится в 03:00 по Москве.' };
  }
  if (current.userMonthlyUsd !== null && mine.month.costUsd >= current.userMonthlyUsd) {
    return { ok: false, scope: 'user', message: 'Месячный лимит работы агента исчерпан. Он обновится первого числа.' };
  }
  return { ok: true };
}

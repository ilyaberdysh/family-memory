import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';

export type ModelStatus = { ready: true; provider: string; model: string } | { ready: false; reason: string };
type ProviderOptions = Record<string, Record<string, string>>;

const DEFAULT_MODELS: Record<string, string> = {
  openai: 'gpt-6.1-terra',
  anthropic: 'claude-opus-5-5',
};

const REASONING_EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

/** Provider, model and reasoning effort come from env: AI_PROVIDER, AI_MODEL, AI_REASONING_EFFORT. */
export function resolveModel(): { model: LanguageModel; modelId: string; providerOptions?: ProviderOptions; status: ModelStatus } | { model: null; status: ModelStatus } {
  const provider = (process.env.AI_PROVIDER ?? 'openai').toLowerCase();
  const modelId = process.env.AI_MODEL || DEFAULT_MODELS[provider];
  const effort = process.env.AI_REASONING_EFFORT?.trim().toLowerCase();
  if (provider === 'openai') {
    if (!process.env.OPENAI_API_KEY) return { model: null, status: { ready: false, reason: 'Не задан OPENAI_API_KEY.' } };
    const providerOptions = effort && REASONING_EFFORTS.has(effort) ? { openai: { reasoningEffort: effort } } : undefined;
    return { model: createOpenAI()(modelId), modelId, providerOptions, status: { ready: true, provider, model: modelId } };
  }
  if (provider === 'anthropic') {
    if (!process.env.ANTHROPIC_API_KEY) return { model: null, status: { ready: false, reason: 'Не задан ANTHROPIC_API_KEY.' } };
    return { model: createAnthropic()(modelId), modelId, status: { ready: true, provider, model: modelId } };
  }
  return { model: null, status: { ready: false, reason: `Неизвестный AI_PROVIDER: ${provider}.` } };
}

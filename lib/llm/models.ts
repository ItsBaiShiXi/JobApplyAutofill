// 答题用的 Claude 模型：设置页里可以换，默认 Opus 5.5（2026-12-19 决定）。
// fallbacks：模型出于安全原因拒答时，API 在服务器端换一个模型重答（"default" 由 Anthropic 按拒答类别挑）；
// Haiku 5.5 没有服务器端的备用模型，不发这个参数。
// 只在 background 和设置页读：content script 不需要知道用的是哪个模型。

import { storage } from 'wxt/utils/storage';

export const LLM_MODELS = [
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', price: '$4 / $20', perPage: 'about $0.08', fallbacks: true },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', price: '$2 / $10', perPage: 'about $0.04', fallbacks: true },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', price: '$0.10 / $0.50', perPage: 'about $0.002', fallbacks: false },
] as const;

export type LlmModel = (typeof LLM_MODELS)[number]['id'];

export const DEFAULT_LLM_MODEL: LlmModel = 'claude-opus-5-5';

export function isLlmModel(value: unknown): value is LlmModel {
  return LLM_MODELS.some((m) => m.id === value);
}

export function modelInfo(id: LlmModel): (typeof LLM_MODELS)[number] {
  return LLM_MODELS.find((m) => m.id === id) ?? LLM_MODELS[0];
}

const modelItem = storage.defineItem<string>('local:llmModel', { fallback: DEFAULT_LLM_MODEL });

/** 设置页选的模型；存的值不认识（比如以后下架了）就用默认的 */
export async function getLlmModel(): Promise<LlmModel> {
  const stored = await modelItem.getValue();
  return isLlmModel(stored) ? stored : DEFAULT_LLM_MODEL;
}

export async function setLlmModel(model: LlmModel): Promise<void> {
  await modelItem.setValue(model);
}

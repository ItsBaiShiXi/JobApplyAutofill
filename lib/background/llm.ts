// 调 Claude 答题。只在 background 跑：API key 只在这里读，content script 只拿到答案。
// - 一页的题分两次调用、并行：普通题附 profile、简历、岗位；敏感题只附固定事实（lib/llm/prompt.ts）
// - 流式调用：响应头几秒内就到（Chrome 规定 fetch 的响应 30 秒内要到，不然回收后台）；收到的字数经 onProgress 报出去
// - 结构化输出（betaZodOutputFormat）保证返回合法 JSON，不用“解析失败再重试”
// - 模型出于安全原因拒答：Opus / Sonnet 在服务器端换模型重答（fallbacks: "default"）；整条链都拒了才算失败
// - 答过的题进缓存（llmCache.ts），一次调用失败时另一次的结果照样缓存，重试不重复花钱

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { modelInfo, type LlmModel } from '@/lib/llm/models';
import {
  AnswersSchema,
  checkAnswers,
  factsForLlm,
  GENERAL_SYSTEM,
  generalPrompt,
  profileForLlm,
  SENSITIVE_SYSTEM,
  sensitivePrompt,
  sortQuestions,
  type ModelAnswers,
  type Prompt,
} from '@/lib/llm/prompt';
import { normLabel } from '@/lib/mapping/rules';
import type { AnswerCandidate, AnswerReply, AnswerRequest, LlmQuestion } from '@/utils/messages';
import type { Profile } from '@/utils/profile';
import { readCache, sha256, writeCache, type CachedAnswer } from './llmCache';

/** 只用到 SDK 的这一个方法：测试里换成假的 */
export type LlmClient = { beta: { messages: Pick<Anthropic['beta']['messages'], 'stream'> } };

export function createClient(apiKey: string): LlmClient {
  // dangerouslyAllowBrowser 让 SDK 带上 anthropic-dangerous-direct-browser-access 头：扩展后台发出的请求带着
  // chrome-extension:// 的 Origin，API 要这个头才收。key 存在扩展自己的 IndexedDB，只有 background 和设置页读得到
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
}

export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
export const MAX_TOKENS = 16_000;

/** 给我看的错误（模型拒答、被截断、格式不对） */
export class LlmError extends Error {}

export type AnswerInputs = {
  model: LlmModel;
  profile: Profile;
  resumeText: string;
  client: LlmClient;
  /** 到目前为止收到的字数（两次调用加起来） */
  onProgress?: (chars: number) => void;
  signal?: AbortSignal;
  now?: number;
};

async function ask(
  client: LlmClient,
  model: LlmModel,
  prompt: Prompt,
  onChars: (n: number) => void,
  signal: AbortSignal | undefined,
): Promise<ModelAnswers> {
  const stream = client.beta.messages.stream(
    {
      model,
      max_tokens: MAX_TOKENS,
      system: prompt.system,
      messages: [
        {
          role: 'user',
          content: prompt.blocks.map((block) => ({
            type: 'text' as const,
            text: block.text,
            ...(block.cache ? { cache_control: { type: 'ephemeral' as const } } : {}),
          })),
        },
      ],
      output_config: { effort: 'medium', format: betaZodOutputFormat(AnswersSchema) },
      ...(modelInfo(model).fallbacks ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
    },
    { signal },
  );
  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') onChars(event.delta.text.length);
  }
  const message = await stream.finalMessage();
  const { usage } = message;
  console.log('[autofill] llm call', {
    model: message.model,
    stop: message.stop_reason,
    input: usage.input_tokens,
    cacheRead: usage.cache_read_input_tokens,
    cacheWrite: usage.cache_creation_input_tokens,
    output: usage.output_tokens,
  });
  if (message.stop_reason === 'refusal') {
    const category = message.stop_details?.category;
    throw new LlmError(`Claude declined to answer these questions${category ? ` (${category})` : ''}.`);
  }
  if (message.stop_reason === 'max_tokens') throw new LlmError('Claude’s answer was cut off before it finished.');
  if (!message.parsed_output) throw new LlmError('Claude’s answer was not in the expected format.');
  return message.parsed_output;
}

/** 给我看的错误说明：SDK 的错误按类型认，不看文字 */
export function describeError(err: unknown): string {
  if (err instanceof LlmError) return err.message;
  if (err instanceof Anthropic.APIUserAbortError) return 'Cancelled.';
  if (err instanceof Anthropic.AuthenticationError) return 'The Claude API key was rejected: check it on the Settings page.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'This API key may not use this model: check it on the Settings page.';
  if (err instanceof Anthropic.RateLimitError) return 'The Claude API is rate limiting this key: try again in a minute.';
  if (err instanceof Anthropic.OverloadedError) return 'The Claude API is overloaded: try again in a minute.';
  if (err instanceof Anthropic.APIConnectionError) return 'Could not reach the Claude API: check the network.';
  if (err instanceof Anthropic.APIError) return `Claude API error${err.status ? ` ${err.status}` : ''}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

type Candidate = Omit<AnswerCandidate, 'cached'>;

/** 一页的题：先查缓存，没缓存的交给 Claude（普通题和敏感题各一次，并行），再按原来的顺序拼回去 */
export async function answerQuestions(request: AnswerRequest, inputs: AnswerInputs): Promise<AnswerReply> {
  const { model, profile, resumeText, client, signal } = inputs;
  const now = inputs.now ?? Date.now();
  const { general, sensitive, skipped } = sortQuestions(request.questions);

  const { job } = request;
  // 系统提示词也算进 key：提示词改了（比如 Why 题改成起草），旧的答案不再用
  const generalContext = await sha256(
    JSON.stringify([
      'general',
      model,
      GENERAL_SYSTEM,
      profileForLlm(profile),
      resumeText,
      job.company,
      job.title,
      (job.jdText ?? '').slice(0, 1000),
    ]),
  );
  const sensitiveContext = await sha256(JSON.stringify(['sensitive', model, SENSITIVE_SYSTEM, factsForLlm(profile)]));
  const keyOf = (context: string, q: LlmQuestion) =>
    sha256(JSON.stringify([context, normLabel(q.label), q.description ?? '', q.kind, q.options ?? []]));
  const generalKeys = await Promise.all(general.map((q) => keyOf(generalContext, q)));
  const sensitiveKeys = await Promise.all(sensitive.map((q) => keyOf(sensitiveContext, q)));
  const keyById = new Map<string, string>();
  general.forEach((q, i) => keyById.set(q.id, generalKeys[i] ?? ''));
  sensitive.forEach((q, i) => keyById.set(q.id, sensitiveKeys[i] ?? ''));
  const hits = await readCache([...keyById.values()], now);
  const isMiss = (q: LlmQuestion) => !hits.has(keyById.get(q.id) ?? '');
  const askGeneral = general.filter(isMiss);
  const askSensitive = sensitive.filter(isMiss);

  let chars = 0;
  const onChars = (n: number) => {
    chars += n;
    inputs.onProgress?.(chars);
  };
  const [generalResult, sensitiveResult] = await Promise.allSettled([
    askGeneral.length > 0 ? ask(client, model, generalPrompt(profile, resumeText, job, askGeneral), onChars, signal) : undefined,
    askSensitive.length > 0 ? ask(client, model, sensitivePrompt(profile, askSensitive), onChars, signal) : undefined,
  ]);

  const fresh: Candidate[] = [];
  if (generalResult.status === 'fulfilled' && generalResult.value) fresh.push(...checkAnswers(askGeneral, generalResult.value));
  if (sensitiveResult.status === 'fulfilled' && sensitiveResult.value) {
    fresh.push(...checkAnswers(askSensitive, sensitiveResult.value));
  }
  const toCache = new Map<string, Omit<CachedAnswer, 'at'>>();
  for (const { id, ...answer } of fresh) toCache.set(keyById.get(id) ?? '', answer);
  await writeCache(toCache, now);

  const failed = [generalResult, sensitiveResult].find((r) => r.status === 'rejected');
  if (failed?.status === 'rejected') return { ok: false, error: describeError(failed.reason) };

  const freshById = new Map(fresh.map((a) => [a.id, a]));
  const answers: AnswerCandidate[] = [];
  for (const q of request.questions) {
    const key = keyById.get(q.id);
    if (key === undefined) continue; // 没交给 LLM 的题（在 skipped 里）
    const hit = hits.get(key);
    if (hit) {
      const { at: _at, ...cached } = hit;
      answers.push({ id: q.id, ...cached, cached: true });
      continue;
    }
    const answer = freshById.get(q.id);
    if (answer) answers.push({ ...answer, cached: false });
  }
  return { ok: true, model, answers, skipped };
}

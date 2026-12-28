// 调 Claude 答题。只在 background 跑：API key 只在这里读，content script 只拿到答案。
// - 一页的题分两次调用、并行：普通题附 profile、简历、岗位；敏感题只附固定事实（lib/llm/prompt.ts）
// - 怎么调 API（流式、结构化输出、拒答时换模型）在 lib/llm/call.ts
// - 答过的题进缓存（llmCache.ts），一次调用失败时另一次的结果照样缓存，重试不重复花钱

import { askClaude, describeError, type LlmClient } from '@/lib/llm/call';
import type { LlmModel } from '@/lib/llm/models';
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
  type Prompt,
} from '@/lib/llm/prompt';
import { normLabel } from '@/lib/mapping/rules';
import type { AnswerCandidate, AnswerReply, AnswerRequest, LlmQuestion } from '@/utils/messages';
import type { Profile } from '@/utils/profile';
import { readCache, sha256, writeCache, type CachedAnswer } from './llmCache';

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
  const ask = (prompt: Prompt) => askClaude({ client, model, prompt, schema: AnswersSchema, task: 'answer these questions', onChars, signal });
  const [generalResult, sensitiveResult] = await Promise.allSettled([
    askGeneral.length > 0 ? ask(generalPrompt(profile, resumeText, job, askGeneral)) : undefined,
    askSensitive.length > 0 ? ask(sensitivePrompt(profile, askSensitive)) : undefined,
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

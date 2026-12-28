// background 调 Claude 答题（lib/background/llm.ts），SDK 换成假的，不真的调 API：
// 普通题、敏感题分两次调用、各带什么；Opus / Sonnet 才开服务器端换模型；结果按原来的题序拼回；
// 缓存（一次失败另一次照样缓存，敏感题的缓存不受简历影响，提示词改了就不再用旧答案）；拒答、截断、格式不对和 SDK 错误给我看的说明。
import Anthropic from '@anthropic-ai/sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { answerQuestions, type AnswerInputs } from '@/lib/background/llm';
import { CACHE_LIMIT, CACHE_TTL_MS, readCache, writeCache } from '@/lib/background/llmCache';
import { describeError, FALLBACK_BETA, MAX_TOKENS, type LlmClient } from '@/lib/llm/call';
import type { LlmModel } from '@/lib/llm/models';
import { GENERAL_SYSTEM, SENSITIVE_SYSTEM, type ModelAnswers } from '@/lib/llm/prompt';
import type { AnswerRequest, LlmQuestion } from '@/utils/messages';
import type { Profile } from '@/utils/profile';
import { testProfile } from './testProfile';

// 系统提示词可以在测试里换掉（看缓存认不认提示词）；默认就是真的提示词
const prompts = vi.hoisted(() => ({ general: '', sensitive: '' }));
vi.mock('@/lib/llm/prompt', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/llm/prompt')>();
  return {
    ...actual,
    get GENERAL_SYSTEM() {
      return prompts.general || actual.GENERAL_SYSTEM;
    },
    get SENSITIVE_SYSTEM() {
      return prompts.sensitive || actual.SENSITIVE_SYSTEM;
    },
  };
});

type StreamParams = Parameters<LlmClient['beta']['messages']['stream']>[0];
type FakeMessage = {
  stop_reason: 'end_turn' | 'refusal' | 'max_tokens';
  stop_details?: { category: string } | null;
  parsed_output: ModelAnswers | null;
};
type SentQuestion = { id: string; question: string; options?: string[] };
type Call = { params: StreamParams; texts: string[]; questions: SentQuestion[]; sensitive: boolean; signal: AbortSignal | undefined };
type Responder = (call: Call) => FakeMessage | Error;

const answered = (answers: ModelAnswers['answers']): FakeMessage => ({ stop_reason: 'end_turn', parsed_output: { answers } });

/** 默认：每道题都答，选择题选第一个选项 */
const answerAll: Responder = (call) =>
  answered(
    call.questions.map((q) => ({
      id: q.id,
      answer: q.options?.[0] ?? `Answer to ${q.id}`,
      needs_input: false,
      confidence: 'high',
      type: 'other',
    })),
  );

function fakeClient(respond: Responder = answerAll) {
  const calls: Call[] = [];
  const stream = vi.fn((params: StreamParams, options?: { signal?: AbortSignal }) => {
    const content = params.messages[0]?.content ?? [];
    const texts = typeof content === 'string' ? [content] : content.map((block) => (block.type === 'text' ? block.text : ''));
    const json = /<questions>\n([\s\S]*)\n<\/questions>/.exec(texts.at(-1) ?? '')?.[1] ?? '[]';
    const questions: SentQuestion[] = JSON.parse(json);
    const call: Call = { params, texts, questions, sensitive: (texts[0] ?? '').startsWith('<facts>'), signal: options?.signal };
    calls.push(call);
    const result = respond(call);
    return {
      async *[Symbol.asyncIterator]() {
        if (result instanceof Error) throw result;
        yield { type: 'message_start' };
        yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: JSON.stringify(result.parsed_output) } };
      },
      async finalMessage() {
        if (result instanceof Error) throw result;
        return {
          model: params.model,
          stop_details: null,
          usage: { input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 50 },
          ...result,
        };
      },
    };
  });
  return { client: { beta: { messages: { stream } } } as unknown as LlmClient, calls };
}

const q = (id: string, label: string, extra: Partial<LlmQuestion> = {}): LlmQuestion => ({
  id,
  label,
  kind: 'textarea',
  required: true,
  ...extra,
});

const QUESTIONS: LlmQuestion[] = [
  q('why', 'Why do you want to work at Acme?'),
  q('sponsor', 'Will you now or in the future require visa sponsorship?', { kind: 'select', options: ['Yes', 'No'] }),
  q('terms', 'I have read and agree to the AI usage policy', { kind: 'checkbox', options: ['I agree'] }),
  q('office', 'Which office would you prefer?', { kind: 'select', options: ['New York', 'Remote'] }),
  q('salary', 'Desired salary', { kind: 'text' }),
];

const request = (questions: LlmQuestion[] = QUESTIONS): AnswerRequest => ({
  job: { url: 'https://job-boards.greenhouse.io/acme/jobs/1', company: 'Acme', title: 'Robotics Engineer', jdText: 'Robots.' },
  questions,
});

const T0 = Date.UTC(2026, 11, 19);

function inputs(client: LlmClient, extra: Partial<AnswerInputs> = {}): AnswerInputs {
  return { model: 'claude-opus-5-5', profile: testProfile(), resumeText: 'RESUME', client, now: T0, ...extra };
}

beforeEach(() => {
  fakeBrowser.reset();
  prompts.general = '';
  prompts.sensitive = '';
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('answerQuestions: what goes to Claude', () => {
  it('one call for ordinary questions and one for sensitive ones; consent and salary are never sent', async () => {
    const { client, calls } = fakeClient();
    await answerQuestions(request(), inputs(client));
    expect(calls).toHaveLength(2);
    const general = calls.find((c) => !c.sensitive);
    const sensitive = calls.find((c) => c.sensitive);
    expect(general?.questions.map((x) => x.id)).toEqual(['why', 'office']);
    expect(sensitive?.questions.map((x) => x.id)).toEqual(['sponsor']);
    const everything = calls.flatMap((c) => c.texts).join('\n');
    expect(everything).not.toContain('AI usage policy');
    expect(everything).not.toContain('Desired salary');
  });

  it('request settings: model, structured output, prompt caching on the profile+resume block, the abort signal', async () => {
    const { client, calls } = fakeClient();
    const controller = new AbortController();
    await answerQuestions(request(), inputs(client, { signal: controller.signal }));
    const general = calls.find((c) => !c.sensitive);
    const sensitive = calls.find((c) => c.sensitive);
    expect(general?.params).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: MAX_TOKENS,
      system: GENERAL_SYSTEM,
      output_config: { effort: 'medium', format: { type: 'json_schema' } },
    });
    expect(general?.params).not.toHaveProperty('thinking');
    const generalBlocks = general?.params.messages[0]?.content;
    expect(Array.isArray(generalBlocks) && generalBlocks.map((b) => 'cache_control' in b)).toEqual([true, false]);
    expect(sensitive?.params.system).toBe(SENSITIVE_SYSTEM);
    const sensitiveBlocks = sensitive?.params.messages[0]?.content;
    expect(Array.isArray(sensitiveBlocks) && sensitiveBlocks.map((b) => 'cache_control' in b)).toEqual([false]);
    expect(calls.map((c) => c.signal)).toEqual([controller.signal, controller.signal]);
  });

  it.each<[LlmModel, boolean]>([
    ['claude-opus-5-5', true],
    ['claude-sonnet-5-5', true],
    ['claude-haiku-5-5', false],
  ])('%s: server-side refusal fallback = %s', async (model, fallbacks) => {
    const { client, calls } = fakeClient();
    await answerQuestions(request(), inputs(client, { model }));
    for (const { params } of calls) {
      if (fallbacks) expect(params).toMatchObject({ betas: [FALLBACK_BETA], fallbacks: 'default' });
      else {
        expect(params).not.toHaveProperty('betas');
        expect(params).not.toHaveProperty('fallbacks');
      }
    }
  });

  it('no call at all when every question is skipped; one call when there is nothing sensitive', async () => {
    const none = fakeClient();
    expect(await answerQuestions(request([QUESTIONS[2], QUESTIONS[4]].filter((x) => x !== undefined)), inputs(none.client))).toEqual({
      ok: true,
      model: 'claude-opus-5-5',
      answers: [],
      skipped: [
        { id: 'terms', reason: 'needs your confirmation' },
        { id: 'salary', reason: 'salary: fill in yourself' },
      ],
    });
    expect(none.calls).toHaveLength(0);

    const one = fakeClient();
    await answerQuestions(request([q('why', 'Why Acme?')]), inputs(one.client));
    expect(one.calls.map((c) => c.sensitive)).toEqual([false]);
  });
});

describe('answerQuestions: the reply', () => {
  it('answers come back in page order with skipped questions listed apart; sensitive ones are flagged', async () => {
    const { client } = fakeClient();
    expect(await answerQuestions(request(), inputs(client))).toEqual({
      ok: true,
      model: 'claude-opus-5-5',
      answers: [
        { id: 'why', answer: 'Answer to why', needsInput: false, confidence: 'high', type: 'other', cached: false },
        { id: 'sponsor', answer: 'Yes', needsInput: false, confidence: 'high', type: 'other', sensitive: 'work_auth', cached: false },
        { id: 'office', answer: 'New York', needsInput: false, confidence: 'high', type: 'other', cached: false },
      ],
      skipped: [
        { id: 'terms', reason: 'needs your confirmation' },
        { id: 'salary', reason: 'salary: fill in yourself' },
      ],
    });
  });

  it('reports progress as the running total of both calls', async () => {
    const { client } = fakeClient();
    const progress: number[] = [];
    await answerQuestions(request(), inputs(client, { onProgress: (n) => progress.push(n) }));
    expect(progress).toHaveLength(2);
    expect(progress[1]).toBeGreaterThan(progress[0] ?? Infinity);
  });
});

describe('answerQuestions: cache', () => {
  it('asking again costs nothing: every answer comes from the cache', async () => {
    const first = fakeClient();
    await answerQuestions(request(), inputs(first.client));
    const again = fakeClient();
    const reply = await answerQuestions(request(), inputs(again.client, { now: T0 + 60_000 }));
    expect(again.calls).toHaveLength(0);
    expect(reply.ok && reply.answers.map((a) => [a.id, a.cached])).toEqual([
      ['why', true],
      ['sponsor', true],
      ['office', true],
    ]);
    expect(reply.ok && reply.answers[1]).toMatchObject({ answer: 'Yes', sensitive: 'work_auth' });
  });

  it('a different resume asks the ordinary questions again but not the sensitive ones; different facts ask those again', async () => {
    await answerQuestions(request(), inputs(fakeClient().client));
    const newResume = fakeClient();
    await answerQuestions(request(), inputs(newResume.client, { resumeText: 'ANOTHER RESUME' }));
    expect(newResume.calls.map((c) => c.sensitive)).toEqual([false]);

    const newFacts = fakeClient();
    const profile: Profile = testProfile((p) => (p.eeo = { ...p.eeo, gender: 'Male' }));
    await answerQuestions(request(), inputs(newFacts.client, { profile }));
    expect(newFacts.calls.map((c) => c.sensitive)).toEqual([true]);
  });

  it('a different model or an expired entry asks again', async () => {
    await answerQuestions(request(), inputs(fakeClient().client));
    const sonnet = fakeClient();
    await answerQuestions(request(), inputs(sonnet.client, { model: 'claude-sonnet-5-5' }));
    expect(sonnet.calls).toHaveLength(2);
    const later = fakeClient();
    await answerQuestions(request(), inputs(later.client, { now: T0 + CACHE_TTL_MS }));
    expect(later.calls).toHaveLength(2);
  });

  it('a changed system prompt asks again: old answers were written under the old instructions', async () => {
    await answerQuestions(request(), inputs(fakeClient().client));
    prompts.general = 'Draft answers to why questions.';
    const newGeneral = fakeClient();
    await answerQuestions(request(), inputs(newGeneral.client));
    expect(newGeneral.calls.map((c) => c.sensitive)).toEqual([false]);

    prompts.sensitive = 'Match facts more carefully.';
    const newSensitive = fakeClient();
    await answerQuestions(request(), inputs(newSensitive.client));
    expect(newSensitive.calls.map((c) => c.sensitive)).toEqual([true]);
  });

  it('when one call fails the other one is still cached, so retrying only pays for the failed half', async () => {
    const failing = fakeClient((call) => (call.sensitive ? answerAll(call) : new Anthropic.APIConnectionError({ message: 'offline' })));
    expect(await answerQuestions(request(), inputs(failing.client))).toEqual({
      ok: false,
      error: 'Could not reach the Claude API: check the network.',
    });
    const retry = fakeClient();
    const reply = await answerQuestions(request(), inputs(retry.client));
    expect(retry.calls.map((c) => c.sensitive)).toEqual([false]);
    expect(reply.ok && reply.answers.map((a) => [a.id, a.cached])).toEqual([
      ['why', false],
      ['sponsor', true],
      ['office', false],
    ]);
  });

  it('keeps only the newest entries and drops expired ones', async () => {
    const entry = { answer: 'x', needsInput: false, confidence: 'high', type: 'other' } as const;
    await writeCache(new Map([['old', entry]]), T0 - CACHE_TTL_MS);
    await writeCache(new Map(Array.from({ length: CACHE_LIMIT + 5 }, (_, i) => [`k${i}`, entry] as const)), T0);
    await writeCache(new Map([['newest', entry]]), T0 + 1);
    const keys = ['old', 'newest', ...Array.from({ length: CACHE_LIMIT + 5 }, (_, i) => `k${i}`)];
    const hits = await readCache(keys, T0 + 2);
    expect(hits.size).toBe(CACHE_LIMIT);
    expect(hits.has('newest')).toBe(true);
    expect(hits.has('old')).toBe(false);
  });
});

describe('answerQuestions: failures', () => {
  const failWith = (message: FakeMessage) => fakeClient((call) => (call.sensitive ? answerAll(call) : message));

  it.each<[string, FakeMessage, string]>([
    [
      'refusal',
      { stop_reason: 'refusal', stop_details: { category: 'cyber' }, parsed_output: null },
      'Claude declined to answer these questions (cyber).',
    ],
    ['refusal without a category', { stop_reason: 'refusal', parsed_output: null }, 'Claude declined to answer these questions.'],
    ['cut off', { stop_reason: 'max_tokens', parsed_output: null }, 'Claude’s answer was cut off before it finished.'],
    ['no parsed output', { stop_reason: 'end_turn', parsed_output: null }, 'Claude’s answer was not in the expected format.'],
  ])('%s', async (_name, message, error) => {
    expect(await answerQuestions(request(), inputs(failWith(message).client))).toEqual({ ok: false, error });
  });
});

describe('describeError', () => {
  const headers = new Headers();
  it.each<[string, unknown, string]>([
    ['abort', new Anthropic.APIUserAbortError(), 'Cancelled.'],
    [
      'bad key',
      new Anthropic.AuthenticationError(401, undefined, 'invalid x-api-key', headers),
      'The Claude API key was rejected: check it on the Settings page.',
    ],
    [
      'no access to the model',
      new Anthropic.PermissionDeniedError(403, undefined, 'forbidden', headers),
      'This API key may not use this model: check it on the Settings page.',
    ],
    [
      'rate limit',
      new Anthropic.RateLimitError(429, undefined, 'slow down', headers),
      'The Claude API is rate limiting this key: try again in a minute.',
    ],
    ['overloaded', new Anthropic.OverloadedError(529, undefined, 'overloaded', headers), 'The Claude API is overloaded: try again in a minute.'],
    ['network', new Anthropic.APIConnectionError({ message: 'offline' }), 'Could not reach the Claude API: check the network.'],
    ['something else', new Error('boom'), 'boom'],
    ['not an Error', 'weird', 'weird'],
  ])('%s', (_name, err, message) => {
    expect(describeError(err)).toBe(message);
  });

  it('other API errors show the status', () => {
    expect(describeError(new Anthropic.BadRequestError(400, undefined, 'bad request', headers))).toMatch(/^Claude API error 400: /);
  });
});

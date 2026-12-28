// 答题端口（ANSWER_PORT）：content script 连上来发一个请求，background 调 Claude，最后发回结果并断开。
// - 等待时发进度：收到字就发（最多每秒一次），没动静也每 10 秒发一次。Chrome 114 起端口上的消息让后台保持活着，
//   不然空闲 30 秒就会被回收（模型思考时可能很久没有输出）
// - 页面关掉或换页（端口断开）就取消这次调用，不再花钱
// - 只替岗位所在的页面办事（sender.ts，和投递记录同一条规则）；请求按 AnswerRequestSchema 校验

import type { Browser } from 'wxt/browser';
import { createClient, describeError } from '@/lib/llm/call';
import { getLlmModel } from '@/lib/llm/models';
import { trustedTypes } from '@/lib/llm/trust';
import { getApiKey, listApplications } from '@/utils/db';
import { ANSWER_PORT, AnswerRequestSchema, type AnsweredType, type AnswerPortMessage, type AnswerReply, type AnswerRequest } from '@/utils/messages';
import { parseProfile } from '@/utils/profile';
import { getAutomation, getDoc, profileItem } from '@/utils/storage';
import { answerQuestions, type AnswerInputs } from './llm';
import { speaksForJob } from './sender';

type Inputs = Omit<AnswerInputs, 'onProgress' | 'signal' | 'now'>;

export type AnswerPortDeps = {
  /** 读 API key、模型、profile、简历文字；缺了就返回给我看的原因 */
  loadInputs(request: AnswerRequest): Promise<{ ok: true; inputs: Inputs } | { ok: false; error: string }>;
  answer: typeof answerQuestions;
  /** 哪些题型可以不经 Review 直接写（设置里关了就没有） */
  trusted(): Promise<AnsweredType[]>;
  heartbeatMs: number;
};

async function loadInputs(request: AnswerRequest): Promise<{ ok: true; inputs: Inputs } | { ok: false; error: string }> {
  const apiKey = await getApiKey();
  if (!apiKey) return { ok: false, error: 'No Claude API key yet: add one on the Settings page.' };
  const raw = await profileItem.getValue();
  const parsed = raw === null ? undefined : parseProfile(raw);
  if (!parsed?.ok) return { ok: false, error: 'No valid profile yet: fill it in on the Settings page.' };
  const doc = request.resumeId ? await getDoc(request.resumeId) : null;
  return {
    ok: true,
    inputs: { model: await getLlmModel(), profile: parsed.profile, resumeText: doc?.text ?? '', client: createClient(apiKey) },
  };
}

async function trusted(): Promise<AnsweredType[]> {
  return (await getAutomation()).applyTrusted ? trustedTypes(await listApplications()) : [];
}

const DEFAULT_DEPS: AnswerPortDeps = { loadInputs, answer: answerQuestions, trusted, heartbeatMs: 10_000 };

export function handleAnswerPort(port: Browser.runtime.Port, deps: AnswerPortDeps = DEFAULT_DEPS): void {
  if (port.name !== ANSWER_PORT) return;
  const controller = new AbortController();
  let open = true;
  let started = false;
  let chars = 0;
  let lastProgress = 0;
  const post = (message: AnswerPortMessage) => {
    if (open) port.postMessage(message);
  };
  port.onDisconnect.addListener(() => {
    open = false;
    controller.abort();
  });

  async function respond(raw: unknown): Promise<AnswerReply> {
    const parsed = AnswerRequestSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, error: 'malformed request' };
    const request = parsed.data;
    if (!(await speaksForJob(port.sender, request.job.url))) {
      return { ok: false, error: 'the request does not belong to the page that sent it' };
    }
    const loaded = await deps.loadInputs(request);
    if (!loaded.ok) return loaded;
    const reply = await deps.answer(request, {
      ...loaded.inputs,
      signal: controller.signal,
      onProgress: (total) => {
        chars = total;
        if (Date.now() - lastProgress < 1000) return;
        lastProgress = Date.now();
        post({ type: 'progress', chars });
      },
    });
    if (!reply.ok) return reply;
    const types = await deps.trusted().catch(() => []); // 读不出来就全部进 Review
    return types.length > 0 ? { ...reply, trusted: types } : reply;
  }

  port.onMessage.addListener((raw: unknown) => {
    if (started) return; // 一个端口只答一次
    started = true;
    const heartbeat = setInterval(() => post({ type: 'progress', chars }), deps.heartbeatMs);
    respond(raw)
      .catch((err: unknown): AnswerReply => {
        console.error('[autofill] answering failed', err);
        return { ok: false, error: describeError(err) };
      })
      .then((reply) => {
        clearInterval(heartbeat);
        post({ type: 'done', reply });
        if (open) port.disconnect();
        open = false;
      });
  });
}

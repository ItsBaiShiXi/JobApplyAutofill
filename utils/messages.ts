// content script ↔ background 的消息。content script 不能用扩展的 IndexedDB（它打开的是招聘网站的），
// 投递记录经 background 写入；也不能调 runtime.openOptionsPage。
// background 收到后按 MessageSchema 校验：页面所在的渲染进程被攻破时，消息内容不可信。

import { browser } from 'wxt/browser';
import { z } from 'zod';

const LlmAnswerSchema = z.object({
  question: z.string(),
  answer: z.string(),
  type: z.enum(['why_company', 'why_role', 'experience_with_x', 'availability', 'sensitive', 'other']),
  confidence: z.number().min(0).max(1),
  edited: z.boolean(),
});

/** 一次 Fill 的结果。content script 只能记成 filled；submitted 由我在扩展页面里标 */
const FillRecordSchema = z.object({
  url: z.url(),
  company: z.string().max(300),
  title: z.string().max(300),
  ats: z.string().max(40),
  resumeId: z.string().max(100),
  filledFields: z.number().int().min(0),
  unfilledLabels: z.array(z.string().max(2000)).max(500),
  llmAnswers: z.array(LlmAnswerSchema).max(200),
  status: z.literal('filled'),
});

export type FillRecord = z.infer<typeof FillRecordSchema>;

export const MessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('recordFill'), record: FillRecordSchema }),
  z.object({ type: z.literal('openOptions') }),
]);

export type Message = z.infer<typeof MessageSchema>;
export type Reply = { ok: true } | { ok: false; error: string };

export async function sendMessage(message: Message): Promise<Reply> {
  const reply = (await browser.runtime.sendMessage(message)) as Reply | undefined;
  return reply ?? { ok: false, error: 'no reply from the background script' };
}

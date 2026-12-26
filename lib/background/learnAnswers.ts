// 记下我自己填的答案（learnAnswers 消息，lib/learn/learn.ts 发来的）：存进扩展的 IndexedDB 等我在 side panel 里确认，
// 不直接进答案库。页面发来的消息不可信：同意类、薪资、敏感题这里再挡一遍；答案库里已经是这个答案的不记。

import { answerKey, normLabel } from '@/lib/mapping/rules';
import { sensitiveCategory } from '@/lib/mapping/sensitive';
import { putLearned, type LearnedEntry } from '@/utils/db';
import type { Message } from '@/utils/messages';
import { parseProfile } from '@/utils/profile';
import { profileItem } from '@/utils/storage';

type LearnMessage = Extract<Message, { type: 'learnAnswers' }>;

/** 返回这次新记下或变了的条数 */
export async function learnAnswers(message: LearnMessage, now: number = Date.now()): Promise<number> {
  const raw = await profileItem.getValue();
  const parsed = raw === null ? undefined : parseProfile(raw);
  const library = parsed?.ok ? parsed.profile.answers : {};
  const entries: LearnedEntry[] = [];
  for (const { label, description, answer, how, was } of message.answers) {
    const question = normLabel(label);
    if (!question || sensitiveCategory(question)) continue;
    const key = answerKey(label, description);
    const text = answer.trim();
    if (!key || !text || (Object.hasOwn(library, key) && library[key]?.trim() === text)) continue;
    entries.push({
      key,
      label,
      ...(description ? { description } : {}),
      answer: text,
      how,
      ...(was !== undefined ? { was } : {}),
    });
  }
  return entries.length > 0 ? putLearned(entries, { url: message.url, company: message.company }, now) : 0;
}

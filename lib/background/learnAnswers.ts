// 记下我自己填的答案（learnAnswers 消息，lib/learn/learn.ts 发来的）：存进扩展的 IndexedDB 等我在 side panel 里确认，
// 同样的答案在 REPEATED 次以上申请里都填过的，不用等我勾，直接进答案库（设置里能关）；只见过一次的留着等。
// 页面发来的消息不可信：同意类、薪资、敏感题这里再挡一遍；答案库里已经是这个答案的不记。

import { answerKey, normLabel } from '@/lib/mapping/rules';
import { sensitiveCategory } from '@/lib/mapping/sensitive';
import { deleteLearned, listLearned, putLearned, type LearnedEntry } from '@/utils/db';
import type { Message } from '@/utils/messages';
import { parseProfile } from '@/utils/profile';
import { getAutomation, profileItem } from '@/utils/storage';
import { saveAnswers } from './answerLibrary';

type LearnMessage = Extract<Message, { type: 'learnAnswers' }>;

/** 几次申请里填过同样的答案，就当我每次都会这么答 */
export const REPEATED = 2;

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
  if (entries.length === 0) return 0;
  const changed = await putLearned(entries, { url: message.url, company: message.company }, now);
  if (changed > 0 && (await getAutomation()).saveRepeated) await saveRepeated();
  return changed;
}

/** 填过够多次的存进答案库、从待确认里拿掉；存不进（还没有 profile）就留着 */
async function saveRepeated(): Promise<void> {
  const repeated = (await listLearned()).filter((a) => a.seen >= REPEATED);
  if (repeated.length === 0) return;
  const reply = await saveAnswers(
    repeated.map(({ label, description, answer }) => ({ label, ...(description ? { description } : {}), answer })),
  );
  if (!reply.ok) {
    console.warn('[autofill] repeated answers not saved', reply.error);
    return;
  }
  await deleteLearned(repeated.map((a) => a.key));
  console.log('[autofill] saved answers given in several applications', repeated.length);
}

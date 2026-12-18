// 按岗位标题自动挑简历。优先级：队列条目指定的 resumeId → 标题命中 tags 最多的那份 → tags 带 default 的那份。
// 每份简历的 tags 兼作标题关键词。拿不准（没命中、没有唯一的 default、简历又不止一份）就返回 undefined，
// 浮层让我自己选。队列指定的简历不存在时照常自动挑；调用方比较 reason 就知道没用上队列指定的那份。

import { normText } from '@/lib/engine/pickOption';
import type { DocMeta } from '@/utils/storage';

export const DEFAULT_TAG = 'default';

export type ResumeChoice = {
  id: string;
  /** queue：队列条目指定的；title：标题命中 tags 最多；default：没命中或平手，用默认那份；only：只有这一份简历 */
  reason: 'queue' | 'title' | 'default' | 'only';
  /** 标题命中的 tags（reason 为 title 时非空），浮层显示成 "matched: robotics" */
  matched: string[];
};

const words = (text: string) => normText(text).split(' ').filter(Boolean);

// 4 个字母以下的词只认整词：否则 "ai" 会按前缀命中 "Airbnb"
const wordMatches = (tagWord: string, titleWord: string) =>
  tagWord.length < 4 ? titleWord === tagWord : titleWord.startsWith(tagWord);

/**
 * tag 是否出现在标题里：不分大小写，按单词前缀匹配（"robot" 命中 "Robotics"）；
 * 多词 tag 按短语匹配，标题里要有连续的几个词逐个对上（"motion planning"）
 */
export function tagMatches(tag: string, titleWords: readonly string[]): boolean {
  const tagWords = words(tag);
  if (tagWords.length === 0) return false;
  for (let start = 0; start + tagWords.length <= titleWords.length; start++) {
    if (tagWords.every((tagWord, i) => wordMatches(tagWord, titleWords[start + i] ?? ''))) return true;
  }
  return false;
}

const isDefaultTag = (tag: string) => normText(tag) === DEFAULT_TAG;

export function pickResume(docs: readonly DocMeta[], job: { title: string; resumeId?: string }): ResumeChoice | undefined {
  const resumes = docs.filter((doc) => doc.kind === 'resume');

  const requested = job.resumeId ? resumes.find((doc) => doc.id === job.resumeId) : undefined;
  if (requested) return { id: requested.id, reason: 'queue', matched: [] };

  const titleWords = words(job.title);
  const scored = resumes.map((doc) => ({
    doc,
    matched: doc.tags.filter((tag) => !isDefaultTag(tag) && tagMatches(tag, titleWords)),
  }));
  const best = Math.max(0, ...scored.map((s) => s.matched.length));
  const top = scored.filter((s) => s.matched.length === best);
  if (best > 0 && top.length === 1 && top[0]) return { id: top[0].doc.id, reason: 'title', matched: top[0].matched };

  const defaults = resumes.filter((doc) => doc.tags.some(isDefaultTag));
  if (defaults.length === 1 && defaults[0]) return { id: defaults[0].id, reason: 'default', matched: [] };
  if (resumes.length === 1 && resumes[0]) return { id: resumes[0].id, reason: 'only', matched: [] };
  return undefined;
}

// LLM 答案的缓存：同一页再点一次、或换一页遇到同一岗位的同一道题，不重复花钱。
// key = SHA-256(模型 + 系统提示词 + 给模型看的资料 + 岗位 + 题目)：profile、简历、模型或提示词一变，key 就跟着变，不会拿到旧答案。
// 存在 storage.local，只有 background 读写；最多 300 条，30 天过期。

import { storage } from 'wxt/utils/storage';
import type { AnswerCandidate } from '@/utils/messages';

export type CachedAnswer = Omit<AnswerCandidate, 'id' | 'cached'> & { at: number };

const cacheItem = storage.defineItem<Record<string, CachedAnswer>>('local:llmCache', { fallback: {} });

export const CACHE_LIMIT = 300;
export const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 这些 key 里还没过期的 */
export async function readCache(keys: readonly string[], now = Date.now()): Promise<Map<string, CachedAnswer>> {
  const all = await cacheItem.getValue();
  const hits = new Map<string, CachedAnswer>();
  for (const key of keys) {
    const hit = all[key];
    if (hit && now - hit.at < CACHE_TTL_MS) hits.set(key, hit);
  }
  return hits;
}

/** 一次写进去（并行的两次调用结束后合在一起写，免得互相覆盖）；顺手删掉过期的，只留最新的 CACHE_LIMIT 条 */
export async function writeCache(entries: ReadonlyMap<string, Omit<CachedAnswer, 'at'>>, now = Date.now()): Promise<void> {
  if (entries.size === 0) return;
  // 先复制：没存过东西时 getValue() 返回的是 fallback 对象本身
  const all = { ...(await cacheItem.getValue()) };
  for (const [key, answer] of entries) all[key] = { ...answer, at: now };
  const kept = Object.entries(all)
    .filter(([, a]) => now - a.at < CACHE_TTL_MS)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, CACHE_LIMIT);
  await cacheItem.setValue(Object.fromEntries(kept));
}

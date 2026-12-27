// Duet 的岗位网页：Duet 每天更新同一个 claude.ai 私人网页，网页里有一段岗位 JSON（<script type="application/json" id="jobs-data">）。
// 我在岗位页上存一次链接，以后打开岗位页 / side panel 时，超过一小时没读过就在后台标签页里打开它，读完自己关掉。
// 读内容的是 feed.content（网页内容在 claudeusercontent.com 的 iframe 里），进队列在 background（lib/background/importFeed.ts）。

import { browser } from 'wxt/browser';
import { storage } from 'wxt/utils/storage';

/** 网页里那段岗位 JSON */
export const FEED_SELECTOR = 'script#jobs-data[type="application/json"]';
/** 多久以后再打开页面时重新读 */
export const FEED_MAX_AGE_MS = 60 * 60 * 1000;
const READ_TIMEOUT_MS = 45_000;

export type Feed = {
  /** feedLink 归一化过的 */
  url: string;
  /** 上次试着读的时间（0 = 还没试过） */
  triedAt: number;
  /** 上次读到的时间、结果和导入不了的那几条 */
  readAt?: number;
  summary?: string;
  problems?: string[];
};

export const feedItem = storage.defineItem<Feed | null>('local:jobsFeed', { fallback: null });
/** 读过的岗位（jobKey）：我移除了的，下次读不会又加回来 */
export const feedSeenItem = storage.defineItem<string[]>('local:jobsFeedSeen', { fallback: [] });
/** 正在后台读的那个标签页 */
export const feedTabItem = storage.defineItem<number | null>('session:jobsFeedTab', { fallback: null });

/** claude.ai 的网页链接 → https://claude.ai/artifact/<id>（去掉 # 和 ? 后面的）；别的返回 undefined */
export function feedLink(raw: string | undefined): string | undefined {
  if (!raw || !URL.canParse(raw.trim())) return undefined;
  const url = new URL(raw.trim());
  const id = /^\/artifact\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
  return url.origin === 'https://claude.ai' && id ? `https://claude.ai/artifact/${id}` : undefined;
}

export const feedDue = (feed: Feed | null, now: number = Date.now()): boolean => feed !== null && now - feed.triedAt >= FEED_MAX_AGE_MS;

/** 存链接；空的 = 不再自动读 */
export async function saveFeedLink(raw: string): Promise<void> {
  if (!raw.trim()) return feedItem.setValue(null);
  const url = feedLink(raw);
  if (!url) throw new Error('This is not a claude.ai page link. It looks like https://claude.ai/artifact/…');
  await feedItem.setValue({ url, triedAt: 0 });
}

/**
 * 在后台标签页里打开网页，等 background 说读到了，关掉标签页。读到了返回 true；
 * 岗位页和 side panel 同时开着时只有一个会读（另一个返回 undefined）
 */
export async function readFeed(timeout: number = READ_TIMEOUT_MS): Promise<boolean | undefined> {
  return navigator.locks.request('apply-autofill:jobs-feed', { ifAvailable: true }, async (lock) => {
    const feed = await feedItem.getValue();
    if (!lock || !feed) return undefined;
    await feedItem.setValue({ ...feed, triedAt: Date.now() });
    const read = Promise.withResolvers<boolean>();
    const unwatch = feedItem.watch((now) => {
      if (now?.readAt !== undefined && now.readAt !== feed.readAt) read.resolve(true);
    });
    const timer = setTimeout(() => read.resolve(false), timeout);
    let tabId: number | undefined;
    try {
      tabId = (await browser.tabs.create({ url: feed.url, active: false })).id;
      await feedTabItem.setValue(tabId ?? null);
      return await read.promise;
    } finally {
      clearTimeout(timer);
      unwatch();
      await feedTabItem.setValue(null);
      if (tabId !== undefined) await browser.tabs.remove(tabId).catch(() => {}); // 我自己先关了
    }
  });
}

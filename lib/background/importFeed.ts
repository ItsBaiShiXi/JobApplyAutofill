// feed.content 从 Duet 的岗位网页里读到的 JSON → 队列（lib/queue/feed.ts）。
// 只认我存了链接的那个网页：feed.content 在所有 claude.ai 网页里都跑，别人的网页带着同样的数据也进不来。

import type { Browser } from 'wxt/browser';
import { announceQueueChange } from '@/lib/queue/changes';
import { feedItem, feedLink, feedSeenItem, feedTabItem, type Feed } from '@/lib/queue/feed';
import { parseJobsFile } from '@/lib/queue/importJobs';
import { importErrorLines, importSummary } from '@/lib/queue/text';
import { importQueue } from '@/utils/db';
import type { Reply } from '@/utils/messages';

const MAX_SEEN = 5000;

export async function importFeed(json: string, sender: Browser.runtime.MessageSender, now: number = Date.now()): Promise<Reply> {
  const feed = await feedItem.getValue();
  if (!feed || !(await isFeedTab(sender.tab, feed))) return { ok: false, error: 'not the saved jobs page' };

  const { jobs, errors } = parseJobsFile(json, now);
  const seen = await feedSeenItem.getValue();
  const known = new Set(seen);
  const fresh = jobs.filter((job) => !known.has(job.id));
  const result = fresh.length > 0 ? await importQueue(fresh) : undefined;
  if (fresh.length > 0) {
    await feedSeenItem.setValue([...seen, ...new Set(fresh.map((job) => job.id))].slice(-MAX_SEEN));
    announceQueueChange();
  }

  const added = (result?.added ?? 0) + (result?.alreadyApplied ?? 0);
  const summary = added === 0 && errors.length === 0 ? 'No new jobs.' : importSummary(result && { ...result, duplicates: 0 }, errors);
  const current = (await feedItem.getValue()) ?? feed;
  if (current.url === feed.url) await feedItem.setValue({ ...current, readAt: now, summary, problems: importErrorLines(errors) });
  console.log('[autofill] jobs page read:', summary);
  return { ok: true };
}

/** 标签页开着的就是那个链接；或者是 readFeed 按那个链接打开的（claude.ai 可能换成另一种写法的网址） */
async function isFeedTab(tab: Browser.tabs.Tab | undefined, feed: Feed): Promise<boolean> {
  if (!tab?.url) return false;
  if (feedLink(tab.url) === feed.url) return true;
  return new URL(tab.url).origin === 'https://claude.ai' && tab.id !== undefined && tab.id === (await feedTabItem.getValue());
}

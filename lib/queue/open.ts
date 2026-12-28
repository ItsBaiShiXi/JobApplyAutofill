// 打开队列里的岗位：side panel 的 Open / Open next，快捷键 Alt+Shift+J（lib/background/commands.ts）也走这里。
// 在新标签页里打开，不动当前标签页（上面可能有填了一半的申请表）。

import { browser } from 'wxt/browser';
import { nextQueued, setQueueStatus, type QueueItem, type QueueStatus } from '@/utils/db';
import { announceQueueChange } from './changes';

/** 打开后记成 opened 的状态；已经 filled / submitted 的打开了也不变 */
const BECOMES_OPENED: ReadonlySet<QueueStatus> = new Set(['queued', 'skipped', 'error']);

export async function openQueueItem(item: QueueItem): Promise<QueueItem> {
  // 导入时只收 http(s)；打开前再看一眼，别的协议（javascript:、file:）一律不开
  if (!/^https?:$/.test(new URL(item.url).protocol)) throw new Error(`[autofill] not an http(s) link: ${item.url}`);
  await browser.tabs.create({ url: item.url, active: true });
  const updated = BECOMES_OPENED.has(item.status) ? await setQueueStatus(item.id, 'opened') : item;
  announceQueueChange();
  return updated ?? item;
}

/** 打开岗位页（entrypoints/jobs）或投递页（entrypoints/applications）；已经开着就切过去，不开第二个 */
export async function openListPage(page: '/jobs.html' | '/applications.html'): Promise<void> {
  const url = browser.runtime.getURL(page);
  const [tab] = await browser.tabs.query({ url });
  if (tab?.id === undefined) {
    await browser.tabs.create({ url, active: true });
    return;
  }
  await browser.tabs.update(tab.id, { active: true });
  await browser.windows.update(tab.windowId, { focused: true });
}

/** 打开队列里排第一的、还没打开过的岗位；没有了返回 undefined */
export async function openNext(): Promise<QueueItem | undefined> {
  const next = await nextQueued();
  return next && openQueueItem(next);
}

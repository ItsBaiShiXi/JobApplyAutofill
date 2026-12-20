// 快捷键（manifest 的 commands，wxt.config.ts；chrome://extensions/shortcuts 里可以改）：
//   fill-page（Alt+Shift+F）：在这一页的浮层上按 Fill；没有专门 adapter 的网站先像 “Fill this page” 那样挂上 Generic 兜底再按
//   open-next（Alt+Shift+J）：打开队列里的下一个岗位，和 side panel 的 Open next 一样
// 按快捷键算我调用了扩展：Chrome 给当前标签页 activeTab，注入 Generic 兜底靠它（lib/background/fillPage.ts）。
// 只填，不提交：Fill 和点浮层上的 Fill 是同一段代码。

import type { Browser } from 'wxt/browser';
import { browser } from 'wxt/browser';
import { atsFromUrl } from '@/lib/adapters/ats';
import { openNext } from '@/lib/queue/open';
import type { TabMessage, TabReply } from '@/utils/messages';
import { fillPage } from './fillPage';

export const COMMANDS = { fillPage: 'fill-page', openNext: 'open-next' } as const;

export async function handleCommand(command: string, tab: Browser.tabs.Tab | undefined): Promise<void> {
  switch (command) {
    case COMMANDS.openNext: {
      const opened = await openNext();
      console.log('[autofill] shortcut: open next', opened ? opened.url : 'nothing left in the queue');
      return;
    }
    case COMMANDS.fillPage:
      if (tab?.id !== undefined) await fillTab(tab.id, tab.url);
      return;
  }
}

async function fillTab(tabId: number, url: string | undefined): Promise<void> {
  if (await pressFill(tabId)) return;
  // 认得的 ATS 由 ats.content 自己挂浮层：没有 frame 回答，就是这一页还没有申请表（JD 页，或者还在加载）
  if (url && isAtsPage(url)) {
    console.log('[autofill] shortcut: no application form on this page yet');
    return;
  }
  const reply = await fillPage(tabId);
  if (reply.ok && reply.page === 'mounted') {
    await pressFill(tabId);
    return;
  }
  console.log('[autofill] shortcut: nothing to fill here', reply.ok ? reply.page : reply.error);
}

function isAtsPage(url: string): boolean {
  try {
    return atsFromUrl(new URL(url)) !== undefined;
  } catch {
    return false;
  }
}

/**
 * 挂着浮层的 frame 按了 Fill 就是 true。有 content script 但都不回答时 Chrome 给 undefined，
 * 一个都没有时抛错（“Receiving end does not exist”）：都是 false
 */
async function pressFill(tabId: number): Promise<boolean> {
  const message: TabMessage = { type: 'pressFill' };
  try {
    const reply = (await browser.tabs.sendMessage(tabId, message)) as TabReply | undefined;
    return reply?.pressed === true;
  } catch {
    return false;
  }
}

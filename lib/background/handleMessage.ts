// background 的消息处理：校验发送方和内容，再写 IndexedDB。
// 投递记录只接受 ATS 页面（或我点过 “Fill this page” 的网站）发来的、记的是同一个站点上的岗位，别的页面不能借道写入。
// 按 origin 而不是完整网址比：站内跳转（history.pushState）之后，Chrome 给的 sender.url 还是旧网址。

import type { Browser } from 'wxt/browser';
import { browser } from 'wxt/browser';
import { atsFromUrl } from '@/lib/adapters/ats';
import { upsertApplication } from '@/utils/db';
import { MessageSchema, type Reply } from '@/utils/messages';
import { fillPage, isGranted } from './fillPage';

function senderOrigin(sender: Browser.runtime.MessageSender): string | undefined {
  if (sender.origin) return sender.origin;
  return sender.url ? new URL(sender.url).origin : undefined;
}

/** 扩展自己的页面（popup、options）：content script 发来的 sender.url 是招聘网站的网址 */
function fromExtensionPage(sender: Browser.runtime.MessageSender): boolean {
  return senderOrigin(sender) === new URL(browser.runtime.getURL('/')).origin;
}

export async function handleMessage(raw: unknown, sender: Browser.runtime.MessageSender): Promise<Reply> {
  if (sender.id !== browser.runtime.id) return { ok: false, error: 'message from another extension' };
  const parsed = MessageSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'malformed message' };
  const message = parsed.data;

  switch (message.type) {
    case 'recordFill': {
      const origin = senderOrigin(sender);
      const job = new URL(message.record.url);
      const allowed = atsFromUrl(job) !== undefined || (await isGranted(sender.tab?.id, job.origin));
      if (!origin || job.origin !== origin || !allowed) {
        return { ok: false, error: 'the record does not belong to the page that sent it' };
      }
      await upsertApplication(message.record);
      return { ok: true };
    }
    case 'openOptions':
      await browser.runtime.openOptionsPage();
      return { ok: true };
    case 'fillPage':
      if (!fromExtensionPage(sender)) return { ok: false, error: 'only the extension popup can ask for this' };
      return fillPage(message.tabId);
  }
}

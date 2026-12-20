// background 的消息处理：校验发送方和内容，再写 IndexedDB。
// 投递记录只接受 ATS 页面（或我点过 “Fill this page” 的网站）发来的、记的是同一个站点上的岗位，别的页面不能借道写入
// （lib/background/sender.ts）。答案库同一条规则。LLM 答题走长连接端口，见 answerPort.ts。

import type { Browser } from 'wxt/browser';
import { browser } from 'wxt/browser';
import { upsertApplication } from '@/utils/db';
import { MessageSchema, type Reply } from '@/utils/messages';
import { saveAnswers } from './answerLibrary';
import { fillPage } from './fillPage';
import { fromExtensionPage, speaksForJob } from './sender';

export async function handleMessage(raw: unknown, sender: Browser.runtime.MessageSender): Promise<Reply> {
  if (sender.id !== browser.runtime.id) return { ok: false, error: 'message from another extension' };
  const parsed = MessageSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'malformed message' };
  const message = parsed.data;

  switch (message.type) {
    case 'recordFill':
      if (!(await speaksForJob(sender, message.record.url))) {
        return { ok: false, error: 'the record does not belong to the page that sent it' };
      }
      await upsertApplication(message.record);
      return { ok: true };
    case 'openOptions':
      await browser.runtime.openOptionsPage();
      return { ok: true };
    case 'fillPage':
      if (!fromExtensionPage(sender)) return { ok: false, error: 'only the extension popup can ask for this' };
      return fillPage(message.tabId);
    case 'saveAnswers':
      if (!(await speaksForJob(sender, message.url))) {
        return { ok: false, error: 'the answers do not belong to the page that sent them' };
      }
      return saveAnswers(message.answers);
  }
}

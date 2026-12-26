// background 的消息处理：校验发送方和内容，再写 IndexedDB。
// 投递记录只接受 ATS 页面（或我点过 “Fill this page” 的网站）发来的、记的是同一个站点上的岗位，别的页面不能借道写入
// （lib/background/sender.ts）。答案库、队列里指定的简历、确认页、同公司投递历史、自动存页面、记下我自己填的答案同一条规则。LLM 答题走长连接端口，见 answerPort.ts。

import type { Browser } from 'wxt/browser';
import { browser } from 'wxt/browser';
import { confirmedJobUrl } from '@/lib/adapters/confirmation';
import { announcePagesChange, refreshPagesBadge } from '@/lib/capture/badge';
import { announceLearnedChange } from '@/lib/learn/changes';
import { announceQueueChange } from '@/lib/queue/changes';
import { companyHistory } from '@/lib/queue/companyHistory';
import { getQueueItem, markSubmitted, savePage, upsertApplication } from '@/utils/db';
import { MessageSchema, type Reply } from '@/utils/messages';
import { savePagesItem } from '@/utils/storage';
import { saveAnswers } from './answerLibrary';
import { fillPage } from './fillPage';
import { learnAnswers } from './learnAnswers';
import { fromExtensionPage, speaksForJob } from './sender';

export async function handleMessage(raw: unknown, sender: Browser.runtime.MessageSender): Promise<Reply> {
  if (sender.id !== browser.runtime.id) return { ok: false, error: 'message from another extension' };
  const parsed = MessageSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'malformed message' };
  const message = parsed.data;

  switch (message.type) {
    case 'recordFill': {
      if (!(await speaksForJob(sender, message.record.url))) {
        return { ok: false, error: 'the record does not belong to the page that sent it' };
      }
      const saved = await upsertApplication(message.record);
      if (saved.queueId) announceQueueChange(); // 队列里那一条变成 filled：开着的 side panel 跟着更新
      return { ok: true };
    }
    case 'savePage': {
      if (!(await speaksForJob(sender, message.page.url))) return { ok: false, error: 'the page is not the one that sent it' };
      // 设置里关了：content script 也会先看一眼，这里再看一遍
      if (!(await savePagesItem.getValue())) return { ok: true, saved: false };
      if ((await savePage(message.page)) === 'duplicate') return { ok: true, saved: false };
      announcePagesChange();
      await refreshPagesBadge();
      return { ok: true, saved: true };
    }
    case 'learnAnswers': {
      if (!(await speaksForJob(sender, message.url))) return { ok: false, error: 'the answers do not belong to the page that sent them' };
      if ((await learnAnswers(message)) > 0) announceLearnedChange();
      return { ok: true };
    }
    case 'openOptions':
      await browser.runtime.openOptionsPage();
      return { ok: true };
    case 'fillPage':
      if (!fromExtensionPage(sender)) return { ok: false, error: 'only the extension popup can ask for this' };
      return fillPage(message.tabId);
    case 'queuedResume': {
      if (!(await speaksForJob(sender, message.url))) return { ok: false, error: 'the job does not belong to the page that asked' };
      const resumeId = (await getQueueItem(message.url))?.resumeId;
      return resumeId ? { ok: true, resumeId } : { ok: true };
    }
    case 'confirmationPage': {
      if (!(await speaksForJob(sender, message.url))) return { ok: false, error: 'the page is not the one that sent it' };
      // 网址是不是确认页、是哪个岗位，这里自己认，不信页面说的
      const job = confirmedJobUrl(new URL(message.url));
      if (!job) return { ok: false, error: 'not a confirmation page' };
      const change = await markSubmitted(job, { onlyFilled: true });
      if (change.queue) announceQueueChange(); // 开着的 side panel 跟着变成 Submitted
      if (change.application) console.log('[autofill] marked submitted', job);
      return { ok: true, submitted: change.application };
    }
    case 'companyHistory':
      if (!(await speaksForJob(sender, message.url))) return { ok: false, error: 'the job does not belong to the page that asked' };
      return { ok: true, history: await companyHistory(message.url, message.company) };
    case 'saveAnswers':
      if (!(await speaksForJob(sender, message.url))) {
        return { ok: false, error: 'the answers do not belong to the page that sent them' };
      }
      return saveAnswers(message.answers);
  }
}

// background 的消息处理：校验发送方和内容，再写 IndexedDB。
// 投递记录只接受 ATS 页面（或我点过 “Fill this page” 的网站）发来的、记的是同一个站点上的岗位，别的页面不能借道写入
// （lib/background/sender.ts）。答案库、填到一半的申请、确认页、同公司投递历史、自动存页面、记下我自己填的答案同一条规则。LLM 答题走长连接端口，见 answerPort.ts。

import type { Browser } from 'wxt/browser';
import { browser } from 'wxt/browser';
import { confirmedJobUrl } from '@/lib/adapters/confirmation';
import { announceApplicationsChange } from '@/lib/applications/changes';
import { companyHistory } from '@/lib/applications/companyHistory';
import { guessSource, type ApplicationSource } from '@/lib/applications/source';
import { announcePagesChange, refreshPagesBadge } from '@/lib/capture/badge';
import { announceLearnedChange } from '@/lib/learn/changes';
import { openSettings } from '@/lib/profile/openSetup';
import { addSubmitted, getApplication, markSubmitted, savePage, upsertApplication } from '@/utils/db';
import { MessageSchema, type Reply } from '@/utils/messages';
import { getAutomation, savePagesItem } from '@/utils/storage';
import { saveAnswers } from './answerLibrary';
import { exportApplicationsCsv, exportPagesIfDue } from './autoExport';
import { fillPage } from './fillPage';
import { learnAnswers } from './learnAnswers';
import { fromExtensionPage, speaksForJob } from './sender';
import { submittedAtFrom } from '@/lib/applications/date';
import { forgetSubmitClick, rememberSubmitClick, submitClickFor, submittedInTab } from './submitClicks';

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
      const source = await sourceOfTab(message.record.url, sender.tab);
      await upsertApplication({ ...message.record, ...(source ? { source } : {}) });
      announceApplicationsChange(); // 开着的投递页跟着更新
      return { ok: true };
    }
    case 'savePage': {
      if (!(await speaksForJob(sender, message.page.url))) return { ok: false, error: 'the page is not the one that sent it' };
      // 设置里关了：content script 也会先看一眼，这里再看一遍
      if (!(await savePagesItem.getValue())) return { ok: true, saved: false };
      if ((await savePage(message.page)) === 'duplicate') return { ok: true, saved: false };
      announcePagesChange();
      await exportPagesIfDue(); // 攒够了就自己导出；导出了 “!” 就不用亮
      await refreshPagesBadge();
      return { ok: true, saved: true };
    }
    case 'learnAnswers': {
      if (!(await speaksForJob(sender, message.url))) return { ok: false, error: 'the answers do not belong to the page that sent them' };
      if ((await learnAnswers(message)) > 0) announceLearnedChange();
      return { ok: true };
    }
    case 'openOptions':
      await openSettings();
      return { ok: true };
    case 'fillPage':
      if (!fromExtensionPage(sender)) return { ok: false, error: 'only the extension popup can ask for this' };
      return fillPage(message.tabId);
    case 'unfinished':
      if (!(await speaksForJob(sender, message.url))) return { ok: false, error: 'the job does not belong to the page that asked' };
      return { ok: true, keepFilling: await shouldKeepFilling(message.url) };
    case 'confirmationPage': {
      if (!(await speaksForJob(sender, message.url))) return { ok: false, error: 'the page is not the one that sent it' };
      // 网址是不是确认页、是哪个岗位，这里自己认，不信页面说的
      const job = confirmedJobUrl(new URL(message.url));
      if (!job) return { ok: false, error: 'not a confirmation page' };
      return submitted(job, sender.tab);
    }
    case 'submittedHere':
      if (!(await speaksForJob(sender, message.url))) return { ok: false, error: 'the page is not the one that sent it' };
      return submitted(message.url, sender.tab, message.date);
    case 'submitClicked': {
      if (!(await speaksForJob(sender, message.url))) return { ok: false, error: 'the page is not the one that sent it' };
      const { url, company, title } = message;
      const tabId = sender.tab?.id;
      await rememberSubmitClick({ url, company, title, at: Date.now(), ...(tabId === undefined ? {} : { tabId }) });
      return { ok: true };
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

/**
 * 我提交了这个岗位：经 Fill 填过的标成 submitted；没填过、但刚才看到我点了 Submit 的，新加一条投递记录。
 * 两样都没有的不猜（比如只是打开了一个确认页）。applications.csv 跟着更新
 */
async function submitted(job: string, tab: Browser.tabs.Tab | undefined, date = ''): Promise<Reply> {
  const click = await submitClickFor(job);
  const now = Date.now();
  // 刚点过 Submit 的就是现在；页面上的日期可能按别的时区算，不记到以后去
  let recorded = await markSubmitted(job, now, click ? now : Math.min(now, submittedAtFrom(date, now)));
  if (!recorded && click && !(await getApplication(job))) {
    const { company, title } = click;
    const source = await sourceOfTab(click.url, tab);
    await addSubmitted({ url: click.url, company, title, source, addedBy: 'submit' });
    recorded = true;
  }
  if (click) await forgetSubmitClick(job);
  if (recorded) {
    announceApplicationsChange(); // 开着的投递页跟着变成 Submitted
    console.log('[autofill] marked submitted', job);
    void exportApplicationsCsv(); // 自己记日志，不拖着页面等
  }
  return { ok: true, submitted: recorded };
}

/** 点过 Submit 的标签页换了一页：写着提交成功就收进来（别的网站，submitClicks.ts） */
export async function checkSubmittedTab(tab: Browser.tabs.Tab): Promise<void> {
  if (tab.id === undefined) return;
  const click = await submittedInTab(tab.id, tab.url);
  if (click) await submitted(click.url, tab);
}

/** 从哪来的：链接里写着，或者是从 LinkedIn / Indeed 的标签页点开的 */
async function sourceOfTab(url: string, tab: Browser.tabs.Tab | undefined): Promise<ApplicationSource | undefined> {
  const opener = tab?.openerTabId === undefined ? undefined : await browser.tabs.get(tab.openerTabId).catch(() => undefined);
  return guessSource(url, opener?.url);
}

/** 多步表单（Workday）登录跳转、刷新之后接着填：上次 Fill 在这么久以内才算同一次申请 */
const RESUME_WITHIN_MS = 12 * 60 * 60 * 1000;

/** 多步表单填过几步、还没提交的，不等我点 Fill 就接着填：页面重新加载后，content script 不记得我按过 Fill */
async function shouldKeepFilling(url: string): Promise<boolean> {
  if (!(await getAutomation()).keepFilling) return false;
  const record = await getApplication(url);
  return record?.steps !== undefined && record.status === 'filled' && Date.now() - record.updatedAt < RESUME_WITHIN_MS;
}

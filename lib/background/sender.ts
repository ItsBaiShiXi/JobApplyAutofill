// 谁发来的消息：background 只替 “岗位所在的那个页面” 办事（写投递记录、花钱调 Claude 答题）。
// 按 origin 而不是完整网址比：站内跳转（history.pushState）之后，Chrome 给的 sender.url 还是旧网址。

import type { Browser } from 'wxt/browser';
import { browser } from 'wxt/browser';
import { atsFromUrl } from '@/lib/adapters/ats';
import { isGranted } from './fillPage';

export function senderOrigin(sender: Browser.runtime.MessageSender): string | undefined {
  if (sender.origin) return sender.origin;
  return sender.url ? new URL(sender.url).origin : undefined;
}

/** 扩展自己的页面（popup、options）：content script 发来的 sender.url 是招聘网站的网址 */
export function fromExtensionPage(sender: Browser.runtime.MessageSender): boolean {
  return senderOrigin(sender) === new URL(browser.runtime.getURL('/')).origin;
}

/**
 * 这条消息是不是岗位所在页面上的 content script 发的：本扩展、同一个站点，
 * 而且是认得的 ATS，或是我在这个标签页上点过 “Fill this page” 的网站。别的页面不能借道
 */
export async function speaksForJob(sender: Browser.runtime.MessageSender | undefined, jobUrl: string): Promise<boolean> {
  if (!sender || sender.id !== browser.runtime.id) return false;
  const origin = senderOrigin(sender);
  const job = new URL(jobUrl);
  if (!origin || job.origin !== origin) return false;
  return atsFromUrl(job) !== undefined || (await isGranted(sender.tab?.id, job.origin));
}

// 工具栏图标上的提醒：该导出存下来的页面时显示一个 “!”，鼠标放上去说为什么；导出以后清掉。
// background（存了新的一份、浏览器重新打开）和设置页（导出之后）都调；只在扩展自己的页面里用（要读扩展的 IndexedDB）。
// 页面存了几份变了也告诉开着的设置页（BroadcastChannel，和投递记录的通知一样）。

import { browser } from 'wxt/browser';
import { listPages } from '@/utils/db';
import { reminderFor, reminderText } from './summary';

const TITLE = 'Apply Autofill';
const CHANNEL = 'apply-autofill:pages';

export async function refreshPagesBadge(): Promise<void> {
  const reminder = reminderFor(await listPages());
  await browser.action.setBadgeText({ text: reminder ? '!' : '' });
  if (reminder) await browser.action.setBadgeBackgroundColor({ color: '#b45309' });
  await browser.action.setTitle({ title: reminder ? `${TITLE}: ${reminderText(reminder)} Settings → Saved pages.` : TITLE });
}

export function announcePagesChange(): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage('changed');
  channel.close();
}

/** 返回取消监听的函数 */
export function onPagesChange(listener: () => void): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = () => listener();
  return () => channel.close();
}

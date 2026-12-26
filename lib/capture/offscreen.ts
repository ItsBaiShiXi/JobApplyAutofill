// 自动导出时离屏页面这一侧（entrypoints/offscreen）：background 说一声，就把还没导出的页面读出来、压好、做成 blob: 网址交回去。
// 页面关掉时网址跟着失效，所以 background 等下载完才关它。

import type { Browser } from 'wxt/browser';
import { browser } from 'wxt/browser';
import { pagesToExport } from '@/utils/db';
import { buildPagesExport, gzipJson, pagesFileName } from './exportPages';

export const PREPARE_PAGES = 'apply-autofill:prepare-pages';

/** 没有要导出的页面时 file 是 undefined */
export type PreparedPages = { ok: true; file?: { url: string; name: string; ids: number[] } } | { ok: false; error: string };

async function preparePages(): Promise<PreparedPages> {
  const rows = await pagesToExport();
  if (rows.length === 0) return { ok: true };
  const url = URL.createObjectURL(await gzipJson(buildPagesExport(rows)));
  return { ok: true, file: { url, name: pagesFileName(), ids: rows.map((r) => r.page.id) } };
}

/** 只听 background 的：content script 发给 background 的消息这里也收得到，一律不理 */
export function answerOffscreen(
  message: unknown,
  sender: Browser.runtime.MessageSender,
  sendResponse: (reply: PreparedPages) => void,
): boolean {
  if (message !== PREPARE_PAGES || sender.id !== browser.runtime.id || sender.tab) return false;
  preparePages().then(sendResponse, (err: unknown) =>
    sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
  );
  return true; // 异步回复
}

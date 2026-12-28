// `npm run build` 之后扩展自己换上新的，不用我去 chrome://extensions 点刷新。
// 从文件夹加载的扩展，chrome-extension:// 的文件是现读硬盘的：硬盘上 manifest 的 version_name（构建时间，wxt.config.ts 写的）
// 和正在跑的不一样，就是有新的构建。重新加载会让开着的申请页失去浮层，所以只在没有申请页、没有扩展页面开着的时候换；
// 刚构建完一分钟内不换（文件可能还没写全）。e2e 的构建在另一个文件夹，不会被换上。

import { browser } from 'wxt/browser';
import { storage } from 'wxt/utils/storage';
import { ATS_MATCHES } from '@/lib/adapters/ats';
import type { TabMessage } from '@/utils/messages';
import { hasGrants } from './fillPage';

const SETTLE_MS = 60_000;
/** 等一个标签页回答最多这么久 */
const ANSWER_MS = 1000;

/** 已经为哪个构建重新加载过：万一加载完还是旧的，不要没完没了地重来 */
const triedItem = storage.defineItem<string>('local:selfUpdateTried', { fallback: '' });

/** version_name："0.0.1 built 2026-12-26T18:00:00.000Z" → 毫秒；别的样子返回 undefined */
export function builtAt(versionName: string | undefined): number | undefined {
  const time = / built (\S+)$/.exec(versionName ?? '')?.[1];
  const ms = time === undefined ? Number.NaN : Date.parse(time);
  return Number.isNaN(ms) ? undefined : ms;
}

async function versionOnDisk(): Promise<string | undefined> {
  const response = await fetch(browser.runtime.getURL('/manifest.json' as '/popup.html'), { cache: 'no-store' });
  const manifest = (await response.json()) as { version_name?: unknown };
  return typeof manifest.version_name === 'string' ? manifest.version_name : undefined;
}

/**
 * 有没有标签页里还跑着我们的 content script。公司官网里嵌着的申请表，标签页的网址是公司自己的，
 * 按网址查不到，只能问一声：没有 content script 的（或者已经断了的）立刻报错。
 * 过了时间还没回答的是被 Chrome 冻住的标签页，里面有人，也算
 */
async function anyoneThere(): Promise<boolean> {
  const message: TabMessage = { type: 'anyoneThere' };
  const ask = async (tabId: number): Promise<boolean> => {
    try {
      await Promise.race([browser.tabs.sendMessage(tabId, message), new Promise((resolve) => setTimeout(resolve, ANSWER_MS))]);
      return true;
    } catch {
      return false;
    }
  };
  const tabs = await browser.tabs.query({});
  return (await Promise.all(tabs.map((tab) => (tab.id === undefined ? false : ask(tab.id))))).includes(true);
}

/** 有新的构建而且现在方便，就重新加载；返回有没有加载 */
export async function reloadIfRebuilt(now: number = Date.now()): Promise<boolean> {
  const running = builtAt(browser.runtime.getManifest().version_name);
  if (running === undefined) return false; // dev 模式：WXT 自己热更新
  const next = await versionOnDisk().catch(() => undefined); // 正在构建：文件不在
  const built = builtAt(next);
  if (next === undefined || built === undefined || built <= running || now - built < SETTLE_MS) return false;
  if ((await triedItem.getValue()) === next) return false;
  if ((await browser.tabs.query({ url: ATS_MATCHES })).length > 0 || (await hasGrants())) return false;
  const open = await browser.runtime.getContexts({ contextTypes: ['TAB', 'POPUP', 'SIDE_PANEL', 'OFFSCREEN_DOCUMENT'] });
  if (open.length > 0 || (await anyoneThere())) return false;
  await triedItem.setValue(next);
  console.log('[autofill] a newer build is on disk: reloading', next);
  browser.runtime.reload();
  return true;
}

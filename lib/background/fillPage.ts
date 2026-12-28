// popup 的 “Fill this page”：把 Generic 兜底的 content script 注进当前标签页的各个 frame，挂浮层。
// 权限靠 activeTab：我点了工具栏图标，Chrome 才临时放行这个标签页（只限当时的网站），不用给扩展任何网站的常驻权限。
// 挂上浮层的网站记在 storage.session 里（按标签页），background 只收这些网站发来的投递记录
// （content script 读不到 session，页面没法自己给自己添一条）。

import { browser } from 'wxt/browser';
import { storage } from 'wxt/utils/storage';
import { InjectResultSchema, type PageOutcome, type Reply, type TabMessage, type TabReply } from '@/utils/messages';

/** WXT 把 entrypoints/generic.content 打包到这里（registration: 'runtime'，不写进 manifest） */
const GENERIC_SCRIPT = '/content-scripts/generic.js';

/** 认得的 ATS 自动挂浮层的脚本（entrypoints/ats.content）；样式 WXT 自己读 */
const ATS_SCRIPT = '/content-scripts/ats.js';
/** 重新放进去以后，等浮层出来最多这么久 */
const REVIVE_TRIES = 20;
const REVIVE_EVERY_MS = 250;

/** 标签页 id → 我在这个标签页上点过 “Fill this page”、挂上了浮层的网站（origin） */
const grantsItem = storage.defineItem<Record<string, string[]>>('session:genericGrants', { fallback: {} });

export async function fillPage(tabId: number): Promise<Reply> {
  let results: { frameId: number; result?: unknown }[];
  try {
    results = await browser.scripting.executeScript({ target: { tabId, allFrames: true }, files: [GENERIC_SCRIPT] });
  } catch (err) {
    // chrome:// 页面、Chrome 应用商店、PDF 阅读器之类，或者 activeTab 已经失效（换了网站）
    const why = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Chrome does not let the extension run on this page (${why})` };
  }

  const outcomes = results.flatMap((frame) => {
    const parsed = InjectResultSchema.safeParse(frame.result);
    return parsed.success ? [parsed.data] : [];
  });
  const origins = outcomes.flatMap((outcome) => (outcome.status === 'mounted' ? [outcome.origin] : []));
  let page: PageOutcome = 'no-form';
  if (origins.length > 0) {
    await grant(tabId, origins);
    page = 'mounted';
  } else if (outcomes.some((outcome) => outcome.status === 'supported')) {
    // 我点了 “Fill this page” 就是要填：替我按浮层上的 Fill（公司官网里嵌着的申请表，浮层在 iframe 里）
    const supported = results.filter((frame) => InjectResultSchema.safeParse(frame.result).data?.status === 'supported');
    page = (await fillSupported(tabId, supported.map((frame) => frame.frameId))) ? 'filling' : 'supported';
  }
  console.log('[autofill] fill this page', { tabId, page, frames: results.length });
  return { ok: true, page };
}

/**
 * 让挂着浮层的 frame 按 Fill（Alt+Shift+F 也走这里）。pressed = 按了；quiet = content script 在，但还没有申请表；
 * nobody = 这个标签页里一个活的都没有（扩展重新加载过，页面还是以前开的）
 */
export async function pressFill(tabId: number): Promise<'pressed' | 'quiet' | 'nobody'> {
  const message: TabMessage = { type: 'pressFill' };
  try {
    const reply = (await browser.tabs.sendMessage(tabId, message)) as TabReply | undefined;
    return reply && 'pressed' in reply ? 'pressed' : 'quiet';
  } catch {
    return 'nobody';
  }
}

/** 认得的 ATS：按 Fill。content script 已经断了就重新放一份进去，不用我刷新页面（填了一半的表会丢） */
async function fillSupported(tabId: number, frameIds: number[]): Promise<boolean> {
  const first = await pressFill(tabId);
  if (first !== 'nobody') return first === 'pressed';
  await browser.scripting.executeScript({ target: { tabId, frameIds }, files: [ATS_SCRIPT] });
  for (let i = 0; i < REVIVE_TRIES; i++) {
    if ((await pressFill(tabId)) === 'pressed') return true;
    await new Promise((resolve) => setTimeout(resolve, REVIVE_EVERY_MS));
  }
  return false;
}

// 改之前先复制：还没存过时 getValue 返回的是 fallback 那个对象本身，直接改会改掉 fallback
async function grant(tabId: number, origins: string[]): Promise<void> {
  const grants = { ...(await grantsItem.getValue()) };
  const key = String(tabId);
  grants[key] = [...new Set([...(grants[key] ?? []), ...origins])];
  await grantsItem.setValue(grants);
}

/** 我在这个标签页的这个网站上点过 “Fill this page” */
export async function isGranted(tabId: number | undefined, origin: string): Promise<boolean> {
  if (tabId === undefined) return false;
  const grants = await grantsItem.getValue();
  return grants[String(tabId)]?.includes(origin) ?? false;
}

/** 还有哪个标签页上挂着 Generic 兜底（扩展这时不自己重新加载，selfUpdate.ts） */
export async function hasGrants(): Promise<boolean> {
  return Object.keys(await grantsItem.getValue()).length > 0;
}

/** 标签页关了：忘掉它 */
export async function forgetTab(tabId: number): Promise<void> {
  const grants = { ...(await grantsItem.getValue()) };
  if (!(String(tabId) in grants)) return;
  delete grants[String(tabId)];
  await grantsItem.setValue(grants);
}

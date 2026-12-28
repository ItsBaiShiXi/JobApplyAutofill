// 把浮层挂到页面上：两个 content script 共用（ats.content 在认得的 ATS 上自动挂；
// generic.content 在我点了 “Fill this page” 的页面上挂）。浮层本身在 overlay.ts。

import type { Browser } from 'wxt/browser';
import { browser } from 'wxt/browser';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { createShadowRootUi, type ShadowRootContentScriptUi } from 'wxt/utils/content-script-ui/shadow-root';
import type { AtsAdapter } from '@/lib/adapters/types';
import { docToFile } from '@/lib/engine/uploadFile';
import type { FillReport } from '@/lib/fill/fillForm';
import { askForAnswers } from '@/lib/llm/ask';
import { sendMessage, TabMessageSchema, type TabReply } from '@/utils/messages';
import { parseProfile } from '@/utils/profile';
import { autoAgreeItem, getDoc, listDocs, profileItem } from '@/utils/storage';
import { mountOverlay, type Overlay, type OverlayDeps, type ProfileLoad } from './overlay';

export type OverlayUi = ShadowRootContentScriptUi<Overlay>;

/**
 * 建浮层（Shadow DOM，还没挂上；调 ui.mount() 才出现）。
 * css：样式文字。ats.content 用 cssInjectionMode 'ui'，WXT 自己读 CSS 文件，不用传；
 * generic.content 是按需注入的，没有固定的网址，WXT 没法把 CSS 文件开放给任意网站读，只能把样式打进脚本里传进来。
 * replace：换掉其中几样（练习页不记录、不问 Claude，lib/practice/practice.ts）。
 * onFill：开始填了（多步表单记下来，下一步自动再填）。onReport：填完了（自动存页面，连同这次的问题）
 */
export function createOverlayUi(
  ctx: ContentScriptContext,
  adapter: AtsAdapter,
  {
    css,
    replace,
    onFill,
    onReport,
  }: { css?: string; replace?: Pick<OverlayDeps, 'send' | 'ask'>; onFill?: () => void; onReport?: (report: FillReport) => void } = {},
): Promise<OverlayUi> {
  return createShadowRootUi<Overlay>(ctx, {
    name: 'apply-autofill',
    position: 'inline',
    anchor: 'body',
    append: 'last',
    isolateEvents: true, // 在浮层里打字不触发页面的快捷键
    ...(css ? { css } : {}),
    onMount: (container) =>
      mountOverlay(container, {
        adapter,
        doc: document,
        embedded: window !== window.top,
        env: ctx,
        loadProfile,
        listResumes: listDocs,
        loadResume: async (id) => {
          const doc = await getDoc(id);
          return doc ? docToFile(doc) : undefined;
        },
        send: sendMessage,
        ask: askForAnswers,
        ...replace,
        autoAgree: () => autoAgreeItem.getValue(),
        ...(onFill ? { onFill } : {}),
        ...(onReport ? { onReport } : {}),
      }),
    onRemove: (overlay) => overlay?.remove(),
  });
}

/**
 * 页面自己的 React 水合失败时会把整页重新渲染，挂在 body 上的浮层会被清掉
 * （Anthropic 的 Greenhouse 页面每次都这样，不装扩展也报 React #418）。
 * 发现被拿掉就把同一个宿主挂回去：面板里的状态（填表结果）都还在。最多挂 10 次，免得和页面没完没了
 */
export function keepAttached(ctx: ContentScriptContext, ui: OverlayUi, isMounted: () => boolean): void {
  let reattachments = 0;
  const observer = new MutationObserver(() => {
    if (!isMounted() || ui.shadowHost.isConnected || reattachments >= 10) return;
    reattachments++;
    (document.body ?? document.documentElement).append(ui.shadowHost);
    ui.mounted?.reattached();
    console.info('[autofill] the page removed the overlay; attached it again');
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  ctx.onInvalidated(() => observer.disconnect());
}

/**
 * 听 background 发来的。快捷键 Alt+Shift+F：background 把 pressFill 发给这个标签页的每个 frame，挂着浮层的 frame 按 Fill 并回答；
 * 别的 frame 不出声，Chrome 就等挂着浮层的那个回答（都不回答，background 就知道这一页没有浮层）。
 * anyoneThere：扩展想换上新的构建，先问这一页有没有人；在就回答，它就先不换。
 * 只听本扩展发来的：页面发不了扩展消息
 */
export function listenToBackground(ctx: ContentScriptContext, ui: OverlayUi, isMounted: () => boolean): void {
  const listener = (
    message: unknown,
    sender: Browser.runtime.MessageSender,
    sendResponse: (reply: TabReply) => void,
  ): false => {
    const parsed = TabMessageSchema.safeParse(message);
    if (sender.id !== browser.runtime.id || !parsed.success) return false;
    if (parsed.data.type === 'anyoneThere') {
      sendResponse({ here: true });
      return false;
    }
    const overlay = ui.mounted;
    if (!isMounted() || !overlay) return false;
    sendResponse({ pressed: true }); // 先回答：Fill 要好几秒，background 不用等
    void overlay.pressFill();
    return false;
  };
  browser.runtime.onMessage.addListener(listener);
  ctx.onInvalidated(() => browser.runtime.onMessage.removeListener(listener));
}

/** storage 里的 profile 是 options 页校验过才存的；这里再校验一遍，坏数据不拿来填表 */
async function loadProfile(): Promise<ProfileLoad> {
  const raw = await profileItem.getValue();
  if (raw === null) return { ok: false, reason: 'No profile yet: open Settings to set it up first.' };
  const parsed = parseProfile(raw);
  return parsed.ok ? parsed : { ok: false, reason: 'The saved profile is invalid: fix it on the Settings page.' };
}

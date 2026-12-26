// 两个 content script 共用：自动存页面（ats.content 在认得的 ATS 上；generic.content 在我点了 “Fill this page” 的页面上）。
// 什么时候存见 watch.ts；Fill 填完的那一份由浮层的 onReport 报。

import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import type { AtsAdapter } from '@/lib/adapters/types';
import type { OverlayUi } from '@/lib/overlay/attach';
import { sendMessage } from '@/utils/messages';
import { savePagesItem } from '@/utils/storage';
import { createPageSaver, type SavePage } from './save';
import { watchPage } from './watch';

export function pageSaver(adapter: AtsAdapter): SavePage {
  return createPageSaver({ adapter, doc: document, send: sendMessage, enabled: () => savePagesItem.getValue() });
}

/** 浮层挂着的时候，看我打开列表（浮层自己在点页面时不算）、点 Next / Submit */
export function watchForPages(ctx: ContentScriptContext, ui: OverlayUi, save: SavePage, isMounted: () => boolean): void {
  watchPage({
    env: ctx,
    doc: document,
    active: isMounted,
    busy: () => ui.mounted?.busy() === true,
    save: (trigger) => void save(trigger),
  });
}

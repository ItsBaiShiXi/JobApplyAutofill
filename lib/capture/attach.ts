// 两个 content script 共用：自动存页面（ats.content 在认得的 ATS 上；generic.content 在我点了 “Fill this page” 的页面上）。
// 什么时候存见 watch.ts；Fill 填完的那一份由浮层的 onReport 报。
// 我点 Next / Submit 时还看我自己填了、改了哪些题（lib/learn/）：答案记下来等我确认，规则填错被我改掉的跟着页面存。

import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import type { AtsAdapter } from '@/lib/adapters/types';
import type { LearnResult } from '@/lib/learn/learn';
import type { OverlayUi } from '@/lib/overlay/attach';
import { sendMessage } from '@/utils/messages';
import { savePagesItem } from '@/utils/storage';
import { createPageSaver, type SavePage } from './save';
import { watchPage } from './watch';

export function pageSaver(adapter: AtsAdapter): SavePage {
  return createPageSaver({ adapter, doc: document, send: sendMessage, enabled: () => savePagesItem.getValue() });
}

/** 浮层挂着的时候，看我打开列表（浮层自己在点页面时不算）、点 Next / Submit */
export function watchForPages(
  ctx: ContentScriptContext,
  ui: OverlayUi,
  save: SavePage,
  isMounted: () => boolean,
  adapter: AtsAdapter,
): void {
  watchPage({
    env: ctx,
    doc: document,
    active: isMounted,
    busy: () => ui.mounted?.busy() === true,
    save: (trigger) => {
      if (trigger !== 'advance') return void save(trigger);
      // 点击的当下就算好：页面马上要换走
      const learned = learnedOnAdvance(ui);
      void save(trigger, learned?.corrections ?? []);
      if (learned && learned.answers.length > 0) void sendLearned(adapter, learned.answers);
    },
  });
}

function learnedOnAdvance(ui: OverlayUi): LearnResult | undefined {
  try {
    return ui.mounted?.answersToLearn();
  } catch (err) {
    console.warn('[autofill] could not read my answers', err);
    return undefined;
  }
}

async function sendLearned(adapter: AtsAdapter, answers: LearnResult['answers']): Promise<void> {
  try {
    const reply = await sendMessage({
      type: 'learnAnswers',
      url: location.href,
      company: adapter.getJobMeta(document).company.slice(0, 300),
      answers,
    });
    if (reply.ok) console.info('[autofill] kept my answers for review', answers.length);
    else console.warn('[autofill] my answers were not kept', reply.error);
  } catch (err) {
    console.warn('[autofill] my answers were not kept', err);
  }
}

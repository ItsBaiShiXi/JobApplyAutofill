// 存一份页面（content script 这边）：当下就把 HTML 和指纹算好（点 Next 之后页面马上要换），再经 background 存进扩展的 IndexedDB。
// content script 不能用 IndexedDB（那是招聘网站的）。设置里关了就不存（Settings → Saved pages）。

import type { AtsAdapter } from '@/lib/adapters/types';
import { MAX_PAGE_HTML, type Message, type Reply } from '@/utils/messages';
import type { PageProblem } from './problems';
import { pageFingerprint, serializePage } from './serialize';

/** 为什么存：list = 我打开了一个列表；advance = 我点了 Next / Submit；fill = Fill 刚填完 */
export type PageTrigger = 'list' | 'advance' | 'fill';

export type PageSaverDeps = {
  adapter: AtsAdapter;
  doc: Document;
  send(message: Message): Promise<Reply>;
  /** 设置里开着自动存页面 */
  enabled(): Promise<boolean>;
};

export type SavePage = (trigger: PageTrigger, problems?: readonly PageProblem[]) => Promise<void>;

export function createPageSaver({ adapter, doc, send, enabled }: PageSaverDeps): SavePage {
  // 刚发过的那一份：一次点击同时触发 click 和 submit，不用发两遍（别的重复由 background 按指纹挡掉）
  let lastSent = '';
  return async (trigger, problems = []) => {
    try {
      const { origin, pathname, href } = doc.location;
      const step = adapter.stepName?.(doc);
      const fingerprint = pageFingerprint(doc, [
        `${origin}${pathname}`,
        step ?? '',
        trigger,
        ...problems.map((p) => `${p.kind}|${p.label}|${p.reason}`),
      ]);
      if (fingerprint === lastSent) return;
      const html = serializePage(doc);
      if (!(await enabled())) return;
      if (html.length > MAX_PAGE_HTML) {
        console.info('[autofill] page too large to save', { trigger, chars: html.length });
        return;
      }
      const meta = adapter.getJobMeta(doc);
      lastSent = fingerprint;
      const reply = await send({
        type: 'savePage',
        page: {
          url: href,
          ats: adapter.id,
          company: meta.company.slice(0, 300),
          title: meta.title.slice(0, 300),
          ...(step ? { step: step.slice(0, 300) } : {}),
          trigger,
          fingerprint,
          problems: [...problems],
          html,
        },
      });
      if (!reply.ok) {
        lastSent = '';
        console.warn('[autofill] page not saved', reply.error);
      } else if (reply.saved) {
        console.info('[autofill] saved this page', { trigger, step, problems: problems.length });
      }
    } catch (err) {
      lastSent = '';
      console.warn('[autofill] page not saved', err);
    }
  };
}

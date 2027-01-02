import '@/lib/overlay/overlay.css';
import { atsFromUrl, ATS_MATCHES } from '@/lib/adapters/ats';
import { detectAdapter } from '@/lib/adapters';
import { pageSaver, watchForPages } from '@/lib/capture/attach';
import { problemsOf } from '@/lib/capture/problems';
import { waitFor } from '@/lib/engine/waitFor';
import { waitForQuiet } from '@/lib/fill/quiet';
import { reportConfirmation, reportSubmitClick, reportSubmitted } from '@/lib/fill/submitted';
import { watchApplied, watchSubmission } from '@/lib/fill/submitWatch';
import { createOverlayUi, keepAttached, listenToBackground } from '@/lib/overlay/attach';
import { jobKey } from '@/utils/ids';

// 检测 ATS → 等申请表出来 → 挂 Shadow DOM 浮层 → 等我点 Fill（PLAN「填表主流程」）。
// 填到一半的多步表单不等我点：页面消停以后自己接着填（设置里能关）。
// 提交后跳到确认页（Greenhouse 的 /confirmation、Lever 的 /thanks）：报告给 background，岗位标成 submitted。
// 网址不变的（Ashby、Workday）：我点了 Submit 之后看页面上有没有提交成功的提示。
// 还没认出来的，以后打开岗位页、上面写着我哪天投过（Workday）时补标。
// 点 Submit 的当下先报告是哪个岗位：全部手填、没按过 Fill 的，提交成功了也收进投递记录。
// allFrames：公司官网内嵌的 Greenhouse iframe 里也跑；浮层只挂在有申请表的那个 frame 里。
// 多步表单（Workday，各步网址不变）：adapter.onStepChange 说换了一步就重新挂浮层；这个岗位在这一页上点过 Fill 的，
// 新的一步出来后自动再填一次。Next 永远由我点。
// 别的网站不自动挂，由我点工具栏里的 “Fill this page” 按需注入 generic.content。
// 自动存页面（设置里能关）：我打开下拉列表、点 Next / Submit、Fill 填完时存一份，攒着以后改 adapter（lib/capture/）。
/** 换到下一步后等这么久再自动填 */
const STEP_SETTLE_MS = 800;

export default defineContentScript({
  matches: ATS_MATCHES,
  allFrames: true,
  runAt: 'document_idle',
  cssInjectionMode: 'ui', // 浮层的 CSS 只注入 Shadow DOM，不污染申请页

  async main(ctx) {
    const url = new URL(location.href);
    const ats = atsFromUrl(url);
    if (!ats) return; // allFrames 下每个 iframe 都会跑一次，不匹配直接退出

    console.log('[autofill] detected', ats, {
      frame: window === window.top ? 'top' : 'iframe',
      url: location.href,
    });

    const adapter = detectAdapter(url, document);
    if (!adapter) return;

    // 在哪个岗位上点过 Fill（多步表单换到下一步时自动再填；换了岗位就不算）
    let filledJob: string | undefined;
    const savePage = pageSaver(adapter);
    const ui = await createOverlayUi(ctx, adapter, {
      onFill: () => {
        filledJob = jobKey(location.href);
      },
      onReport: (report) => void savePage('fill', problemsOf(report)),
    });

    // 表单是 React 渲染的，document_idle 时可能还没出来；从岗位列表点进岗位是站内跳转、页面不重新加载，
    // 所以网址一变就拿掉旧浮层，等新页面的申请表出来再挂（上一个岗位的结果不能留在新岗位上）。
    // 站内跳转时 WXT 在 Navigation API 的 navigate 事件里通知，那时 location.href 还是旧网址：用事件给的新网址
    let round = 0;
    let mounted = false;
    const mountWhenFormAppears = async (href: string, autoFill = false) => {
      const mine = ++round;
      mounted = false;
      ui.remove();
      if (reportConfirmation(href)) return; // 确认页上没有申请表，不用等
      try {
        await waitFor(() => adapter.isApplicationForm(document), {
          signal: ctx.signal,
          timeout: 15_000,
          what: 'application form',
        });
      } catch {
        return; // 不是申请页（或者扩展重新加载了）
      }
      if (mine !== round) return;
      ui.mount();
      mounted = true;
      if (!autoFill) {
        await waitForQuiet(ctx, document);
        if (mine === round && mounted) await ui.mounted?.fillIfUnfinished();
        return;
      }
      // 新的一步是一块一块画出来的：等它画完再填（Fill 自己也会再扫几遍后来才出现的题）
      await new Promise<void>((resolve) => ctx.setTimeout(() => resolve(), STEP_SETTLE_MS));
      if (mine !== round || !mounted) return;
      console.log('[autofill] next step: filling it too');
      await ui.mounted?.pressFill();
    };

    keepAttached(ctx, ui, () => mounted);
    watchForPages(ctx, ui, savePage, () => mounted, adapter);
    listenToBackground(ctx, ui, () => mounted); // Alt+Shift+F
    watchSubmission({
      env: ctx,
      doc: document,
      adapter,
      onSubmitting: (url) => reportSubmitClick(url, adapter.getJobMeta(document)),
      onSubmitted: (url) => reportSubmitted(url),
    });
    const lookForApplied =
      adapter.appliedOn && watchApplied(ctx, document, adapter.appliedOn, (url, date) => reportSubmitted(url, date));
    lookForApplied?.(false);
    ctx.addEventListener(window, 'wxt:locationchange', (event) => {
      lookForApplied?.(true);
      void mountWhenFormAppears(event.newUrl.href);
    });
    if (adapter.onStepChange) {
      const stop = adapter.onStepChange(document, () => {
        const sameJob = filledJob !== undefined && filledJob === jobKey(location.href);
        console.log(`[autofill] step changed (fill again: ${sameJob ? 'yes' : 'no'})`);
        void mountWhenFormAppears(location.href, sameJob);
      });
      ctx.onInvalidated(stop);
    }
    await mountWhenFormAppears(location.href);
  },
});

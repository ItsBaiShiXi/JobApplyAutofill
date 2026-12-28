import overlayCss from '@/lib/overlay/overlay.css?inline';
import { detectAdapter } from '@/lib/adapters';
import { generic } from '@/lib/adapters/generic';
import { pageSaver, watchForPages } from '@/lib/capture/attach';
import { problemsOf } from '@/lib/capture/problems';
import { reportSubmitClick, reportSubmitted } from '@/lib/fill/submitted';
import { watchSubmission } from '@/lib/fill/submitWatch';
import { createOverlayUi, keepAttached, listenToBackground } from '@/lib/overlay/attach';
import type { InjectResult } from '@/utils/messages';

// Generic 兜底：不写进 manifest（registration: 'runtime'），我点工具栏里的 “Fill this page” 时
// background 用 scripting.executeScript 注进当前标签页的每个 frame（lib/background/fillPage.ts）。
// 每个 frame 返回自己的结果（InjectResult），background 汇总后告诉 popup。
// 再点一次会再注入一次：WXT 让旧的这一份失效（浮层随之拿掉），新的重新挂、重新打开面板。
// 样式打进脚本里（?inline）：WXT 的 'ui' 模式要把 CSS 文件开放给 matches 里的网站读，这里没有固定的网站
export default defineContentScript({
  registration: 'runtime',
  cssInjectionMode: 'manual',

  async main(ctx): Promise<InjectResult> {
    // 认得的 ATS（包括官网内嵌的 Greenhouse iframe）由 ats.content 自动挂，这里不重复
    if (detectAdapter(new URL(location.href), document)) return { status: 'supported' };
    if (!generic.isApplicationForm(document)) return { status: 'no-form' };

    console.log('[autofill] generic form', { frame: window === window.top ? 'top' : 'iframe', url: location.href });
    const savePage = pageSaver(generic); // 自动存页面（lib/capture/），和认得的 ATS 一样
    const ui = await createOverlayUi(ctx, generic, { css: overlayCss, onReport: (report) => void savePage('fill', problemsOf(report)) });
    ui.mount();
    keepAttached(ctx, ui, () => true);
    watchForPages(ctx, ui, savePage, () => true, generic);
    listenToBackground(ctx, ui, () => true); // Alt+Shift+F
    // 提交后不换页的网站：看页面上有没有提交成功的提示。换了整页的，这个脚本也没了：
    // background 记着我点过 Submit，等新的一页读完去看（lib/background/submitClicks.ts）
    watchSubmission({
      env: ctx,
      doc: document,
      adapter: generic,
      onSubmitting: (url) => reportSubmitClick(url, generic.getJobMeta(document)),
      onSubmitted: (url) => reportSubmitted(url),
    });
    return { status: 'mounted', origin: location.origin };
  },
});

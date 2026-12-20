import '@/lib/overlay/overlay.css';
import { atsFromUrl, ATS_MATCHES } from '@/lib/adapters/ats';
import { detectAdapter } from '@/lib/adapters';
import { waitFor } from '@/lib/engine/waitFor';
import { createOverlayUi, keepAttached } from '@/lib/overlay/attach';

// 检测 ATS → 等申请表出来 → 挂 Shadow DOM 浮层 → 等我点 Fill（PLAN「填表主流程」）。
// allFrames：公司官网内嵌的 Greenhouse iframe 里也跑；浮层只挂在有申请表的那个 frame 里。
// 别的网站不自动挂，由我点工具栏里的 “Fill this page” 按需注入 generic.content。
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

    const ui = await createOverlayUi(ctx, adapter);

    // 表单是 React 渲染的，document_idle 时可能还没出来；从岗位列表点进岗位是站内跳转、页面不重新加载，
    // 所以网址一变就拿掉旧浮层，等新页面的申请表出来再挂（上一个岗位的结果不能留在新岗位上）
    let round = 0;
    let mounted = false;
    const mountWhenFormAppears = async () => {
      const mine = ++round;
      mounted = false;
      ui.remove();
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
    };

    keepAttached(ctx, ui, () => mounted);
    ctx.addEventListener(window, 'wxt:locationchange', () => void mountWhenFormAppears());
    await mountWhenFormAppears();
  },
});

import { ATS_MATCHES, atsFromUrl } from '@/lib/adapters/ats';

// 空壳：只确认在哪些页面、哪些 frame 里跑起来了。
// Phase 1 在这里接上：detect adapter → 挂 Shadow DOM 浮层（createShadowRootUi）→ 等用户点 Fill。
export default defineContentScript({
  matches: ATS_MATCHES,
  allFrames: true,
  runAt: 'document_idle',
  cssInjectionMode: 'ui', // 浮层的 CSS 只注入 Shadow DOM，不污染申请页

  main() {
    const ats = atsFromUrl(new URL(location.href));
    if (!ats) return; // allFrames 下每个 iframe 都会跑一次，不匹配直接退出

    console.log('[autofill] detected', ats, {
      frame: window === window.top ? 'top' : 'iframe',
      url: location.href,
    });
  },
});

import './overlay.css';
import { atsFromUrl, ATS_MATCHES } from '@/lib/adapters/ats';
import { detectAdapter } from '@/lib/adapters';
import { docToFile } from '@/lib/engine/uploadFile';
import { waitFor } from '@/lib/engine/waitFor';
import { mountOverlay, type Overlay, type ProfileLoad } from '@/lib/overlay/overlay';
import { sendMessage } from '@/utils/messages';
import { parseProfile } from '@/utils/profile';
import { getDoc, listDocs, profileItem } from '@/utils/storage';

// 检测 ATS → 等申请表出来 → 挂 Shadow DOM 浮层 → 等我点 Fill（PLAN「填表主流程」）。
// allFrames：公司官网内嵌的 Greenhouse iframe 里也跑；浮层只挂在有申请表的那个 frame 里。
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

    const ui = await createShadowRootUi<Overlay>(ctx, {
      name: 'apply-autofill',
      position: 'inline',
      anchor: 'body',
      append: 'last',
      isolateEvents: true, // 在浮层里打字不触发页面的快捷键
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
        }),
      onRemove: (overlay) => overlay?.remove(),
    });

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

    // 页面自己的 React 水合失败时会把整页重新渲染，挂在 body 上的浮层会被清掉
    // （Anthropic 的 Greenhouse 页面每次都这样，不装扩展也报 React #418）。
    // 发现被拿掉就把同一个宿主挂回去：面板里的状态（填表结果）都还在。最多挂 10 次，免得和页面没完没了
    let reattachments = 0;
    const keepAttached = new MutationObserver(() => {
      if (!mounted || ui.shadowHost.isConnected || reattachments >= 10) return;
      reattachments++;
      (document.body ?? document.documentElement).append(ui.shadowHost);
      ui.mounted?.reattached();
      console.info('[autofill] the page removed the overlay; attached it again');
    });
    keepAttached.observe(document.documentElement, { childList: true, subtree: true });
    ctx.onInvalidated(() => keepAttached.disconnect());
    ctx.addEventListener(window, 'wxt:locationchange', () => void mountWhenFormAppears());
    await mountWhenFormAppears();
  },
});

/** storage 里的 profile 是 options 页校验过才存的；这里再校验一遍，坏数据不拿来填表 */
async function loadProfile(): Promise<ProfileLoad> {
  const raw = await profileItem.getValue();
  if (raw === null) return { ok: false, reason: 'No profile yet: fill it in on the Settings page first.' };
  const parsed = parseProfile(raw);
  return parsed.ok ? parsed : { ok: false, reason: 'The saved profile is invalid: fix it on the Settings page.' };
}

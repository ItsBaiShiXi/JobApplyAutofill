import { handleAnswerPort } from '@/lib/background/answerPort';
import { forgetTab } from '@/lib/background/fillPage';
import { handleMessage } from '@/lib/background/handleMessage';

// 消息路由；LLM 答题走长连接端口（Phase 3）。队列的打开、导入在 side panel 里（lib/queue/），快捷键 Phase 4 再加。
// MV3 service worker 空闲约 30 秒会被回收：不要用全局变量存状态，状态全部放 storage 或 IndexedDB。
export default defineBackground(() => {
  console.log('[autofill] background started', { id: browser.runtime.id });
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    handleMessage(message, sender).then(sendResponse, (err: unknown) => {
      console.error('[autofill] message failed', err);
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
    });
    return true; // 异步回复：让 sendResponse 在 await 之后仍然有效
  });
  // 页面上的 Review 面板问 Claude：一次调用可能要几十秒，用端口边等边发进度（lib/background/answerPort.ts）
  browser.runtime.onConnect.addListener((port) => handleAnswerPort(port));
  // 标签页关了，忘掉在上面点过的 “Fill this page”
  browser.tabs.onRemoved.addListener((tabId) => void forgetTab(tabId));
});

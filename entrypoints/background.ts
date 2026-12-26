import { handleAnswerPort } from '@/lib/background/answerPort';
import { handleCommand } from '@/lib/background/commands';
import { forgetTab } from '@/lib/background/fillPage';
import { handleMessage } from '@/lib/background/handleMessage';
import { refreshPagesBadge } from '@/lib/capture/badge';

// 消息路由；LLM 答题走长连接端口（Phase 3）；快捷键 Alt+Shift+F / Alt+Shift+J（lib/background/commands.ts）。
// 队列的打开、导入、导出在 side panel 里（lib/queue/）。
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
  browser.commands.onCommand.addListener((command, tab) => {
    handleCommand(command, tab).catch((err: unknown) => console.error('[autofill] shortcut failed', command, err));
  });
  // 标签页关了，忘掉在上面点过的 “Fill this page”
  browser.tabs.onRemoved.addListener((tabId) => void forgetTab(tabId));
  // 工具栏角标在浏览器重开以后就没了：按存着的页面重新算（该导出了显示 “!”，lib/capture/badge.ts）
  refreshPagesBadge().catch((err: unknown) => console.warn('[autofill] badge not updated', err));
});

import { handleAnswerPort } from '@/lib/background/answerPort';
import { handleCommand } from '@/lib/background/commands';
import { forgetTab } from '@/lib/background/fillPage';
import { checkSubmittedTab, handleMessage } from '@/lib/background/handleMessage';
import { exportPagesIfDue } from '@/lib/background/autoExport';
import { keepOldSettings } from '@/lib/background/keepSettings';
import { reloadIfRebuilt } from '@/lib/background/selfUpdate';
import { refreshPagesBadge } from '@/lib/capture/badge';
import { openSetupOnInstall } from '@/lib/profile/openSetup';

// 消息路由；LLM 答题走长连接端口（Phase 3）；快捷键 Alt+Shift+F（lib/background/commands.ts）。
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
  // 刚装上：打开向导（lib/profile/openSetup.ts）
  browser.runtime.onInstalled.addListener(({ reason }) => {
    openSetupOnInstall(reason).catch((err: unknown) => console.warn('[autofill] setup not opened', err));
  });
  // 标签页关了，忘掉在上面点过的 “Fill this page”
  browser.tabs.onRemoved.addListener((tabId) => {
    void forgetTab(tabId).then(updateIfRebuilt); // 最后一个申请页关了：正好换上新的构建
  });
  // 别的网站提交后整页跳走：点过 Submit 的标签页读完新的一页，看是不是提交成功（lib/background/submitClicks.ts）
  browser.tabs.onUpdated.addListener((_tabId, change, tab) => {
    if (change.status !== 'complete') return;
    checkSubmittedTab(tab).catch((err: unknown) => console.warn('[autofill] could not check the page after Submit', err));
  });
  updateIfRebuilt();
  // 工具栏角标在浏览器重开以后就没了：按存着的页面重新算（该导出了显示 “!”，lib/capture/badge.ts）
  // 放了一天还没导出的页面也趁这时自动导出（lib/background/autoExport.ts）；要先看好导出开没开（keepSettings.ts）
  keepOldSettings()
    .catch((err: unknown) => console.warn('[autofill] old settings not kept', err))
    .then(() => exportPagesIfDue())
    .then(refreshPagesBadge)
    .catch((err: unknown) => console.warn('[autofill] badge not updated', err));
});

/** 硬盘上有新的构建就重新加载（lib/background/selfUpdate.ts） */
function updateIfRebuilt(): void {
  reloadIfRebuilt().catch((err: unknown) => console.warn('[autofill] could not check for a newer build', err));
}

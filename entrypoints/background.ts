// 空壳。后续阶段在这里加：消息路由（Phase 1）、LLM 调用（Phase 3）、队列调度（Phase 4）。
// MV3 service worker 空闲约 30 秒会被回收：不要用全局变量存状态，状态全部放 storage 或 IndexedDB。
export default defineBackground(() => {
  console.log('[autofill] background started', { id: browser.runtime.id });
});

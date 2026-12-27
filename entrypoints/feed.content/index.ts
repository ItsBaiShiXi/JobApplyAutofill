import { waitForSelector } from '@/lib/engine/waitFor';
import { FEED_SELECTOR } from '@/lib/queue/feed';
import { MAX_FEED_JSON, sendMessage } from '@/utils/messages';

// Duet 的岗位网页（lib/queue/feed.ts）：claude.ai 把网页内容放在 claudeusercontent.com 的 iframe 里，岗位 JSON 在那里面。
// 别的 claude.ai 网页没有这段数据，什么都不做；有的话是不是我存的那一个由 background 判断。只读，不改网页。
export default defineContentScript({
  matches: ['https://*.claudeusercontent.com/*'],
  allFrames: true,
  matchOriginAsFallback: true, // 内容可能再套一层 srcdoc / blob 的 iframe
  runAt: 'document_idle',

  async main(ctx) {
    const data = await waitForSelector(FEED_SELECTOR, { timeout: 20_000, signal: ctx.signal }).catch(() => undefined);
    const json = data?.textContent ?? '';
    if (!json || json.length > MAX_FEED_JSON) return;
    const reply = await sendMessage({ type: 'jobsFeed', json });
    console.log('[autofill] jobs page:', reply.ok ? 'read' : reply.error);
  },
});

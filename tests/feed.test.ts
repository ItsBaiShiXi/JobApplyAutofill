// Duet 的岗位网页（lib/queue/feed.ts、lib/background/importFeed.ts）：认哪个网页、读过的不重复加、多久读一次。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleMessage } from '@/lib/background/handleMessage';
import { FEED_MAX_AGE_MS, feedDue, feedItem, feedLink, feedSeenItem, feedTabItem, saveFeedLink } from '@/lib/queue/feed';
import { deleteQueueItem, listQueue, putQueueItem, resetDbConnectionForTests } from '@/utils/db';

const FEED = 'https://claude.ai/artifact/Ab-1_2';
const job = (n: number) => ({ url: `https://job-boards.greenhouse.io/acme/jobs/${n}`, company: 'Acme', title: `Engineer ${n}` });
const read = (jobs: unknown, tab: { id?: number; url?: string } | undefined = { id: 7, url: FEED }) =>
  handleMessage({ type: 'jobsFeed', json: JSON.stringify(jobs) }, {
    id: fakeBrowser.runtime.id,
    url: 'https://x.claudeusercontent.com/',
    tab,
  } as Browser.runtime.MessageSender);
const titles = async () => (await listQueue()).map((j) => j.title).sort();

beforeEach(async () => {
  fakeBrowser.reset();
  await resetDbConnectionForTests();
  globalThis.indexedDB = new IDBFactory();
  await saveFeedLink(FEED);
});

describe('the link', () => {
  it('only takes claude.ai pages, without what follows the id', () => {
    expect(feedLink(` ${FEED}/?a=1#b `)).toBe(FEED);
    for (const bad of [undefined, '', 'x', 'http://claude.ai/artifact/a', 'https://claude.ai.evil.com/artifact/a', 'https://claude.ai/chat/a', 'https://claude.ai/artifact/']) {
      expect(feedLink(bad)).toBeUndefined();
    }
  });

  it('is refused when wrong, and removed when empty', async () => {
    await expect(saveFeedLink('https://example.com')).rejects.toThrow('not a claude.ai page link');
    expect((await feedItem.getValue())?.url).toBe(FEED);
    await saveFeedLink(' ');
    expect(await feedItem.getValue()).toBeNull();
  });

  it('is read at most once an hour', () => {
    expect(feedDue(null, 1e12)).toBe(false);
    expect(feedDue({ url: FEED, triedAt: 1e12 }, 1e12 + FEED_MAX_AGE_MS - 1)).toBe(false);
    expect(feedDue({ url: FEED, triedAt: 1e12 }, 1e12 + FEED_MAX_AGE_MS)).toBe(true);
  });
});

describe('reading the page', () => {
  it('adds the jobs and says what happened', async () => {
    expect(await read([job(1), job(2), { url: 'javascript:1', company: 'E', title: 'x' }])).toEqual({ ok: true });
    expect(await titles()).toEqual(['Engineer 1', 'Engineer 2']);
    expect(await feedItem.getValue()).toMatchObject({
      url: FEED,
      summary: 'Added 2 · not imported 1.',
      problems: ['Job 3: url: must be an http(s) link'],
      readAt: expect.any(Number),
    });
  });

  it('does not bring back a job I removed, and counts only the new ones', async () => {
    await read([job(1), job(2)]);
    await deleteQueueItem('https://job-boards.greenhouse.io/acme/jobs/1');
    await read([job(1), job(2), job(3)]);
    expect(await titles()).toEqual(['Engineer 2', 'Engineer 3']);
    expect((await feedItem.getValue())?.summary).toBe('Added 1.');
    await read([job(1), job(2), job(3)]);
    expect((await feedItem.getValue())?.summary).toBe('No new jobs.');
    expect(await feedSeenItem.getValue()).toHaveLength(3);
  });

  it('leaves a job that is already in the queue as it is', async () => {
    await putQueueItem({ ...job(1), id: job(1).url, priority: 1, source: 'manual', status: 'filled', addedAt: 1 });
    await read([job(1)]);
    expect(await listQueue()).toMatchObject([{ status: 'filled', priority: 1 }]);
    expect((await feedItem.getValue())?.summary).toBe('No new jobs.');
  });

  it('refuses any page other than the saved one', async () => {
    const refused = { ok: false, error: 'not the saved jobs page' };
    expect(await read([job(1)], { id: 7, url: 'https://claude.ai/artifact/Other' })).toEqual(refused);
    expect(await read([job(1)], { id: 7, url: 'https://evil.example.com/artifact/Ab-1_2' })).toEqual(refused);
    expect(await read([job(1)], {})).toEqual(refused);
    // 自己按链接打开的标签页，claude.ai 换了网址写法也认；跳到别的网站就不认
    await feedTabItem.setValue(7);
    expect(await read([job(1)], { id: 7, url: 'https://evil.example.com/' })).toEqual(refused);
    expect(await read([job(1)], { id: 8, url: 'https://claude.ai/code/artifact/x' })).toEqual(refused);
    expect(await titles()).toEqual([]);
    expect(await read([job(1)], { id: 7, url: 'https://claude.ai/code/artifact/x' })).toEqual({ ok: true });
    await saveFeedLink('');
    expect(await read([job(2)])).toEqual(refused);
  });

  it('a page whose data is broken is reported, nothing is added', async () => {
    await read({ jobs: [] });
    expect((await feedItem.getValue())?.summary).toBe('Nothing imported: expected a JSON array of jobs.');
  });
});

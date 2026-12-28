// 快捷键：Alt+Shift+J 打开队列里的下一个；Alt+Shift+F 先让挂着浮层的 frame 按 Fill，
// 认得的 ATS 上没有浮层就不动，别的网站先挂 Generic 兜底再按。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { COMMANDS, handleCommand } from '@/lib/background/commands';
import { getQueueItem, importQueue, resetDbConnectionForTests, type QueueItem } from '@/utils/db';

const TAB = 7;
const tab = (url: string): Browser.tabs.Tab => ({ id: TAB, url }) as Browser.tabs.Tab;
const SITE = 'https://apply.workable.com';

const item = (n: number, overrides: Partial<QueueItem> = {}): QueueItem => ({
  id: `https://job-boards.greenhouse.io/acme/jobs/${n}`,
  url: `https://job-boards.greenhouse.io/acme/jobs/${n}`,
  company: 'Acme',
  title: `Job ${n}`,
  ats: 'greenhouse',
  priority: 2,
  source: 'duet',
  status: 'queued',
  addedAt: 1000 + n,
  ...overrides,
});

/** 标签页里的 frame 对 pressFill 的回答，按调用顺序：一个值 = 回答了，Error = 没人回答 */
function frames(...replies: (unknown | Error)[]) {
  const send = vi.spyOn(fakeBrowser.tabs, 'sendMessage');
  for (const reply of replies) {
    if (reply instanceof Error) send.mockRejectedValueOnce(reply);
    else send.mockResolvedValueOnce(reply as never);
  }
  return send;
}

const inject = (results: unknown[]) =>
  vi
    .spyOn(fakeBrowser.scripting, 'executeScript')
    .mockResolvedValue(results.map((result, frameId) => ({ frameId, result, documentId: `doc-${frameId}` })) as never);

const NOBODY = new Error('Could not establish connection. Receiving end does not exist.');

beforeEach(async () => {
  fakeBrowser.reset();
  await resetDbConnectionForTests();
  globalThis.indexedDB = new IDBFactory();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('open-next', () => {
  it('opens the next job in the queue, like the side panel button', async () => {
    const create = vi.spyOn(fakeBrowser.tabs, 'create');
    await importQueue([item(1, { priority: 2 }), item(2, { priority: 1 })]);
    await handleCommand(COMMANDS.openNext, tab('https://example.com/'));
    expect(create).toHaveBeenCalledWith({ url: item(2).url, active: true });
    expect(await getQueueItem(item(2).url)).toMatchObject({ status: 'opened' });
  });

  it('does nothing when the queue is done', async () => {
    const create = vi.spyOn(fakeBrowser.tabs, 'create');
    await handleCommand(COMMANDS.openNext, undefined);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('fill-page', () => {
  it('asks the frame with the panel to press Fill, and stops there', async () => {
    const send = frames({ pressed: true });
    const execute = inject([]);
    await handleCommand(COMMANDS.fillPage, tab('https://job-boards.greenhouse.io/acme/jobs/1'));
    expect(send).toHaveBeenCalledExactlyOnceWith(TAB, { type: 'pressFill' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('on a known ATS without a panel yet (a job description page), does nothing more', async () => {
    const send = frames(undefined);
    const execute = inject([]);
    await handleCommand(COMMANDS.fillPage, tab('https://jobs.lever.co/acme/1b2c3d4e-0000-4000-8000-000000000001'));
    expect(send).toHaveBeenCalledOnce();
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    'https://careers.acme.test/jobs/1', // 嵌在公司官网里
    'https://job-boards.greenhouse.io/acme/jobs/1',
  ])('on a known ATS whose script went away (the extension reloaded), puts it back and presses Fill: %s', async (url) => {
    const send = frames(NOBODY, NOBODY, NOBODY, { pressed: true });
    const execute = inject([{ status: 'no-form' }, { status: 'supported' }]);
    await handleCommand(COMMANDS.fillPage, tab(url));
    expect(execute).toHaveBeenLastCalledWith({ target: { tabId: TAB, frameIds: [1] }, files: ['/content-scripts/ats.js'] });
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('on another site, puts the Generic panel up like "Fill this page", then presses Fill', async () => {
    const send = frames(NOBODY, { pressed: true });
    const execute = inject([{ status: 'mounted', origin: SITE }, { status: 'no-form' }]);
    await handleCommand(COMMANDS.fillPage, tab(`${SITE}/acme/j/ABC/apply/`));
    expect(execute).toHaveBeenCalledWith({ target: { tabId: TAB, allFrames: true }, files: ['/content-scripts/generic.js'] });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('treats a tab whose frames all stay quiet (undefined) like one without a panel', async () => {
    const send = frames(undefined, { pressed: true });
    const execute = inject([{ status: 'mounted', origin: SITE }]);
    await handleCommand(COMMANDS.fillPage, tab(`${SITE}/acme/j/ABC/apply/`));
    expect(execute).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('on another site without a form, or where Chrome refuses, presses nothing', async () => {
    const send = frames(NOBODY, NOBODY);
    inject([{ status: 'no-form' }]);
    await handleCommand(COMMANDS.fillPage, tab(`${SITE}/acme/`));
    expect(send).toHaveBeenCalledOnce();

    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockRejectedValue(new Error('Cannot access a chrome:// URL'));
    await handleCommand(COMMANDS.fillPage, tab('chrome://extensions/'));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('a frame that answers anything but pressed does not count', async () => {
    const send = frames({ ok: true }, { pressed: true });
    inject([{ status: 'mounted', origin: SITE }]);
    await handleCommand(COMMANDS.fillPage, tab(`${SITE}/acme/j/ABC/apply/`));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('ignores unknown commands and a tab without an id', async () => {
    const send = frames();
    await handleCommand('something-else', tab(`${SITE}/`));
    await handleCommand(COMMANDS.fillPage, { url: `${SITE}/` } as Browser.tabs.Tab);
    expect(send).not.toHaveBeenCalled();
  });
});

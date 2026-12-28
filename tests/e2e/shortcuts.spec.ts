// 快捷键和导出在真实 Chromium 里：
// - manifest 里的快捷键注册上了，popup 显示现在的按键
// - Alt+Shift+F 的后半段：background 发给标签页的 pressFill，挂着浮层的 frame（这里是公司官网里的 Greenhouse iframe）
//   打开面板、按 Fill、回答 pressed；没有浮层的页面谁都不回答（background 靠这个决定要不要挂 Generic 兜底）。
//   按键本身由 Chrome 处理，Playwright 按不到；command → 哪个动作在单元测试里（tests/commands.test.ts）
// - 投递页导出 applications.csv
import { readFile } from 'node:fs/promises';
import type { BrowserContext } from '@playwright/test';
import { expect, test } from './fixtures';
import { JOB_URL, applicationRecord, backgroundWorker, openApplications, routeHarness, seedStorage } from './seed';

type Chrome = {
  commands: { getAll(): Promise<{ name?: string; shortcut?: string }[]> };
  tabs: {
    query(q: { url: string }): Promise<{ id?: number }[]>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
  };
};

/**
 * background 给这个网址的标签页发 pressFill（Alt+Shift+F 时它就是这么做的）；返回回答。
 * 有 content script 但谁都不回答时 Chrome 给 undefined，一个 content script 都没有时是错误信息
 */
async function pressFillFromBackground(context: BrowserContext, urlPattern: string): Promise<unknown> {
  const worker = await backgroundWorker(context);
  return worker.evaluate(async (pattern) => {
    const { chrome } = globalThis as unknown as { chrome: Chrome };
    const [tab] = await chrome.tabs.query({ url: pattern });
    if (tab?.id === undefined) throw new Error(`no tab for ${pattern}`);
    try {
      return await chrome.tabs.sendMessage(tab.id, { type: 'pressFill' });
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }, urlPattern);
}

test.beforeEach(async ({ context }) => {
  await routeHarness(context);
  await seedStorage(context);
});

test('the shortcut is registered, and the toolbar popup shows it', async ({ context, extensionId }) => {
  const worker = await backgroundWorker(context);
  const commands = await worker.evaluate(() => (globalThis as unknown as { chrome: Chrome }).chrome.commands.getAll());
  expect(commands.filter((c) => c.name !== '_execute_action')).toEqual([expect.objectContaining({ name: 'fill-page', shortcut: 'Alt+Shift+F' })]);

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.getByText('Alt+Shift+F fills the form on this page')).toBeVisible();
  await expect(popup.getByRole('button')).toHaveText(['Fill this page', 'I applied to this job', 'See my applications', 'Settings']);
});

test('Alt+Shift+F: the frame with the panel opens it and presses Fill; a page without a panel does not answer', async ({
  context,
  page,
}) => {
  // 公司官网内嵌的 Greenhouse iframe：面板一开始是关着的
  await context.route('https://careers.acme.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><body style="margin:0"><div style="height:200px">Join Acme</div>
        <iframe src="${JOB_URL}" style="display:block;width:800px;height:3000px;border:0"></iframe></body>`,
    }),
  );
  await page.goto('https://careers.acme.test/jobs/1');
  const frame = page.frameLocator('iframe');
  const panel = frame.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(frame.getByRole('button', { name: 'Autofill', exact: true })).toBeVisible();
  await expect(panel).toBeHidden();

  // 扩展想换上新的构建时先问一声（selfUpdate.ts）：表单嵌在公司官网里，按网址认不出来，这里要有人回答
  const worker = await backgroundWorker(context);
  const answer = await worker.evaluate(async () => {
    const { chrome } = globalThis as unknown as { chrome: Chrome };
    const [tab] = await chrome.tabs.query({ url: 'https://careers.acme.test/*' });
    return chrome.tabs.sendMessage(tab?.id ?? -1, { type: 'anyoneThere' });
  });
  expect(answer).toEqual({ here: true });
  await expect(panel).toBeHidden();

  expect(await pressFillFromBackground(context, 'https://careers.acme.test/*')).toEqual({ pressed: true });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 });
  expect(await applicationRecord(context)).toMatchObject({ status: 'filled' });
  const state = JSON.parse((await frame.locator('#state').textContent()) ?? '{}') as Record<string, unknown>;
  expect(state.submitted).toBeUndefined();

  // 确认页上 content script 在，但没有浮层：谁都不回答（undefined），background 就知道这一页没什么可按的
  const confirmation = await context.newPage();
  await confirmation.goto(`${JOB_URL}/confirmation`);
  await expect(confirmation.getByRole('heading', { name: 'Thank you for applying' })).toBeVisible();
  expect(await pressFillFromBackground(context, `${JOB_URL}/confirmation`)).toBeUndefined();
});

test('"Fill this page" on a company site with a Greenhouse form inside: fills it, even after the extension lost the page', async ({
  context,
  extensionId,
  page,
}) => {
  await context.route('https://api.anthropic.com/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><body style="margin:0"><iframe src="${JOB_URL}" style="display:block;width:800px;height:3000px;border:0"></iframe></body>`,
    }),
  );
  const site = 'https://api.anthropic.com/careers/1'; // 扩展本来就有权限的网站，代替点图标时的 activeTab
  await page.goto(site);
  const frame = page.frameLocator('iframe');
  const panel = frame.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(frame.getByRole('button', { name: 'Autofill', exact: true })).toBeVisible();

  // 扩展重新加载以后，旧页面里的 content script 就断了：让第一次 pressFill 没人接，和那时一样
  const worker = await backgroundWorker(context);
  await worker.evaluate(() => {
    const { chrome } = globalThis as unknown as { chrome: Chrome };
    const send = chrome.tabs.sendMessage.bind(chrome.tabs);
    let first = true;
    chrome.tabs.sendMessage = (tabId, message) => {
      if (!first) return send(tabId, message);
      first = false;
      return Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'));
    };
  });
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const reply = await popup.evaluate(async (url) => {
    const { chrome } = globalThis as unknown as { chrome: Chrome & { runtime: { sendMessage(m: unknown): Promise<unknown> } } };
    const [tab] = await chrome.tabs.query({ url });
    return chrome.runtime.sendMessage({ type: 'fillPage', tabId: tab?.id ?? -1 });
  }, site);
  expect(reply).toEqual({ ok: true, page: 'filling' });
  await popup.close();
  await page.bringToFront();
  await expect(panel).toHaveCount(1); // 旧的那份拿掉了，不会有两个面板
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 });
  expect(await applicationRecord(context)).toMatchObject({ status: 'filled' });
});

test('Export writes applications.csv from the records', async ({ context, extensionId }) => {
  const list = await context.newPage();
  await openApplications(list, extensionId);
  const exportButton = list.getByRole('button', { name: 'Export as CSV' });
  await expect(exportButton).toHaveCount(0); // 还没有投递记录

  const job = await context.newPage();
  await job.goto(JOB_URL);
  const overlay = job.getByRole('dialog', { name: 'Apply Autofill' });
  await overlay.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(overlay.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 });
  const record = await applicationRecord(context);

  const [download] = await Promise.all([list.waitForEvent('download'), exportButton.click()]);
  expect(download.suggestedFilename()).toBe('applications.csv');
  const csv = await readFile(await download.path(), 'utf8');
  const [header, row, end] = csv.replace(/^\uFEFF/, '').split('\r\n');
  expect(header).toBe('company,title,url,ats,resume,status,filledAt,submittedAt,unfilled_count,unfilled,source,notes,progress');
  // harness 上有几题本来就不填（薪资、仲裁……）：后面是个数和题目，再后面是空的来源、备注和进展
  const unfilled = (record?.unfilledLabels as string[] | undefined) ?? [];
  expect(unfilled.length).toBeGreaterThan(0);
  expect(row).toMatch(
    new RegExp(
      `^${String(record?.company)},${String(record?.title)},${JOB_URL},greenhouse,${String(record?.resumeId)},filled,\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2},,${unfilled.length},.+,,,$`,
    ),
  );
  expect(row).toContain(unfilled[0]);
  expect(end).toBe('');
  expect(csv.startsWith('\uFEFF')).toBe(true);
});

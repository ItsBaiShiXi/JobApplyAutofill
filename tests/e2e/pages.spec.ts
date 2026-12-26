// 自动存页面在真实 Chromium 里跑一遍（lib/capture/）：harness 申请页上 Fill 填完、我点开一个下拉、我点 Submit，各存一份；
// side panel 里 Export saved pages 下载一个 .json.gz，里面是这几份页面（带我填的值）；攒够 100 份时工具栏图标上有 “!”、
// side panel 里有提示，导出以后都没了；设置里关掉就不存。扩展自己从不点 Submit（我点之前 harness 的 submitted 一直没变）。
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { expect, openOptions, section, test } from './fixtures';
import {
  applicationRecord,
  backgroundWorker,
  badgeText,
  JOB_URL,
  openQueue,
  reactState,
  routeHarness,
  savedPages,
  seedPages,
  seedStorage,
} from './seed';

const overlayOf = (page: Page) => page.getByRole('dialog', { name: 'Apply Autofill' });

/** 点 Fill，等它填完、Review 读完剩下的题（没有 API key，Review 停在提示上） */
async function fill(page: Page): Promise<void> {
  const overlay = overlayOf(page);
  await overlay.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(overlay.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 });
  await expect(overlay.getByText('No Claude API key yet: add one on the Settings page.')).toBeVisible({ timeout: 30_000 });
}

const triggers = async (page: Page) => (await savedPages(page.context())).map((p) => p.trigger);

test.beforeEach(async ({ context }) => {
  await routeHarness(context);
  await seedStorage(context);
});

test('Fill, a list I open and my Submit each save a page; Export downloads them and they count as exported', async ({
  context,
  page,
  extensionId,
}) => {
  await page.goto(JOB_URL);
  await fill(page);
  await expect.poll(() => triggers(page)).toEqual(['fill']);
  const [filled] = await savedPages(context);
  expect(filled).toMatchObject({ ats: 'greenhouse', company: 'Acme', title: 'Robotics Software Engineer', exportedAt: 0 });

  // 我点开一个下拉（仲裁题，Fill 没动它）：列表停下来以后存一份
  await page.locator('#question_9').click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await expect.poll(() => triggers(page)).toEqual(['fill', 'list']);
  await page.keyboard.press('Escape');

  // 我点 Submit：页面处理之前存一份（harness 还有必填题空着，浏览器自己会挡住提交；扩展从来没提交过）
  expect((await reactState(page)).submitted).toBeUndefined();
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect.poll(() => triggers(page)).toEqual(['fill', 'list', 'advance']);

  const panel = await context.newPage();
  await openQueue(panel, extensionId);
  await expect(panel.getByText('3 new since your last export.')).toBeVisible();
  const exportButton = panel.getByRole('button', { name: 'Export saved pages' });
  const [download] = await Promise.all([panel.waitForEvent('download'), exportButton.click()]);
  expect(download.suggestedFilename()).toMatch(/^apply-autofill-pages-\d{4}-\d{2}-\d{2}-\d{4}\.json\.gz$/);
  await expect(panel.getByRole('status')).toHaveText(
    `Exported 3 saved pages to ${download.suggestedFilename()} in your Downloads folder.`,
  );
  const data = JSON.parse(gunzipSync(await readFile(await download.path())).toString('utf8')) as {
    format: string;
    pages: { trigger: string; html: string }[];
    summary: unknown[];
  };
  expect(data.format).toBe('apply-autofill-pages');
  expect(data.pages.map((p) => p.trigger)).toEqual(['fill', 'list', 'advance']);
  // 存的是填完的样子：输入框里的值在 HTML 里，脚本和浮层不在
  const html = data.pages[0]?.html ?? '';
  expect(html).toContain('value="Ada"');
  expect(html).not.toContain('<apply-autofill');
  expect(html).not.toMatch(/<script(?![^>]*ld\+json)/);
  expect(data.pages[1]?.html).toContain('role="listbox"');

  await expect(panel.getByText('0 new since your last export.')).toBeVisible();
  await expect(exportButton).toBeDisabled();
  expect((await savedPages(context)).every((p) => p.exportedAt > 0)).toBe(true);
});

test('after 100 new pages the toolbar shows “!” and the panel asks for an export; exporting clears both', async ({
  context,
  page,
  extensionId,
}) => {
  const panel = await context.newPage();
  await openQueue(panel, extensionId); // side panel 读页面时扩展建好自己的库
  await seedPages(context, 99);
  expect(await badgeText(context)).toBe('');

  // 第 100 份是真的存的：background 存完重新算角标
  await page.goto(JOB_URL);
  await fill(page);
  await expect.poll(() => badgeText(context)).toBe('!');

  await panel.reload();
  const reminder = panel.getByText('100 pages saved since your last export. Export them so the fill rules can be fixed.');
  await expect(reminder).toBeVisible();
  await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name: 'Export saved pages' }).click()]);
  await expect(reminder).toHaveCount(0);
  expect(await badgeText(context)).toBe('');
});

test('with saving turned off in Settings, nothing is saved', async ({ context, page, extensionId }) => {
  const options = await context.newPage();
  await openOptions(options, extensionId);
  const saved = section(options, 'Saved pages');
  await saved.getByLabel('Save application pages automatically').uncheck();
  await saved.getByRole('button', { name: 'Save' }).click();
  await expect(saved.getByText('Saved.')).toBeVisible();

  await page.goto(JOB_URL);
  await fill(page);
  await page.locator('#question_9').click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect.poll(() => applicationRecord(context)).toBeDefined(); // Fill 记下了投递，页面那条消息也早到了
  // 等 background 处理完排在后面的消息（列表要停 0.7 秒才存）
  const worker = await backgroundWorker(context);
  await worker.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1500)));
  expect(await savedPages(context)).toEqual([]);
});

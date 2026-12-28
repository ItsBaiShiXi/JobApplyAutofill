// 自动存页面在真实 Chromium 里跑一遍（lib/capture/）：harness 申请页上 Fill 填完、我点开一个下拉、我点 Submit，各存一份；
// 设置页里 Export saved pages 下载一个 .json.gz，里面是这几份页面（带我填的值）；攒够 100 份时工具栏图标上有 “!”、
// 设置页里有提示，导出以后都没了；设置里关掉就不存。扩展自己从不点 Submit（我点之前 harness 的 submitted 一直没变）。
// 我点 Submit 时自己填的答案记下来（lib/learn/）：设置页里勾上存进答案库，下次 Fill 直接用；Fill 照 profile 填、我改掉的跟着页面存成问题。
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { expect, openOptions, section, test } from './fixtures';
import {
  applicationRecord,
  backgroundWorker,
  badgeText,
  JOB_URL,
  openApplications,
  reactState,
  routeHarness,
  savedPages,
  savedProfile,
  seedPages,
  seedStorage,
  setAutomation,
  setSettings,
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
  await setSettings(context, { savePages: true }); // 默认关（defaults.spec.ts）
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
  await openOptions(panel, extensionId);
  await expect(panel.getByText('3 new since your last export.')).toBeVisible();
  const exportButton = panel.getByRole('button', { name: 'Export saved pages' });
  const [download] = await Promise.all([panel.waitForEvent('download'), exportButton.click()]);
  expect(download.suggestedFilename()).toMatch(/^apply-autofill-pages-\d{4}-\d{2}-\d{2}-\d{4}\.json\.gz$/);
  await expect(
    section(panel, 'Saved pages').getByText(`Exported 3 saved pages to ${download.suggestedFilename()} in your Downloads folder.`),
  ).toBeVisible();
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

test('with automatic export off, after 100 new pages the toolbar shows “!” and Settings asks for an export; exporting clears both', async ({
  context,
  page,
  extensionId,
}) => {
  await setAutomation(context, { exportFiles: false }); // 打开时自己导出（automation.spec.ts）
  const panel = await context.newPage();
  await openApplications(panel, extensionId); // 扩展建好自己的库
  await seedPages(context, 99);
  expect(await badgeText(context)).toBe('');

  // 第 100 份是真的存的：background 存完重新算角标
  await page.goto(JOB_URL);
  await fill(page);
  await expect.poll(() => badgeText(context)).toBe('!');

  await openOptions(panel, extensionId);
  const reminder = panel.getByText('100 pages saved since your last export. Export them so the fill rules can be fixed.');
  await expect(reminder).toBeVisible();
  await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name: 'Export saved pages' }).click()]);
  await expect(reminder).toHaveCount(0);
  expect(await badgeText(context)).toBe('');
});

test('answers I type wait in Settings until I save them; a profile answer I change is saved as a problem', async ({
  context,
  page,
  extensionId,
}) => {
  await page.goto(JOB_URL);
  await fill(page);
  expect(await reactState(page)).not.toHaveProperty('question_7');

  // Fill 不知道的办公室我自己选；Fill 照 profile 填的名字我改掉；和这家公司有关的、敏感题、薪资我也填了
  await page.locator('#question_7').click();
  await page.getByRole('option', { name: 'Oakland' }).click();
  await page.locator('#first_name').fill('Addie');
  await page.locator('#question_6').fill('I like robots.');
  await page.locator('#question_8').click();
  await page.getByRole('option', { name: 'No', exact: true }).click();
  await page.locator('#question_4').fill('150000');
  await page.getByRole('button', { name: 'Submit application' }).click();

  await expect.poll(async () => (await savedPages(context)).find((p) => p.trigger === 'advance')?.problems).toContainEqual({
    label: 'First Name',
    reason: 'you changed what Fill wrote from a rule or the profile',
    kind: 'corrected',
    detail: 'Fill wrote "Ada"; you changed it to "Addie"',
  });

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(panel.getByText('1 answer you typed is waiting in Settings')).toBeVisible();
  await openOptions(panel, extensionId);
  const learned = section(panel, 'Answers you typed (1)');
  await expect(learned).toBeVisible();
  const office = learned.getByRole('checkbox', { name: 'Which office would you prefer?' });
  await expect(office).toHaveAccessibleDescription('Oakland');
  await expect(office).not.toBeChecked(); // 只在一次申请里填过：默认不勾
  await expect(learned).toContainText('Acme · 1 application');
  await expect(learned).not.toContainText('robots'); // 和这家公司有关的不记
  await expect(learned).not.toContainText('felony');
  await expect(learned).not.toContainText('150000');

  await learned.getByRole('button', { name: 'Save ticked to my answers' }).click();
  await expect(learned.getByRole('status')).toHaveText('Tick the answers to save first.');
  await office.check();
  await learned.getByRole('button', { name: 'Save ticked to my answers' }).click();
  await expect(panel.getByText('Saved 1 answer. Fill uses them from now on; change them under Saved answers.')).toBeVisible();
  await expect(learned).toHaveCount(0);
  expect((await savedProfile(context))?.answers).toEqual({
    'which office would you prefer most teams sit in new york or oakland': 'Oakland',
  });

  // 下次 Fill 直接用
  await page.reload();
  await fill(page);
  expect((await reactState(page)).question_7).toBe('Oakland');
});

test('with saving turned off in Settings, nothing is saved', async ({ context, page, extensionId }) => {
  const options = await context.newPage();
  await openOptions(options, extensionId);
  const saved = section(options, 'Saved pages');
  await saved.getByLabel('Save application pages automatically').uncheck();
  await saved.getByRole('button', { name: 'Save', exact: true }).click();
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

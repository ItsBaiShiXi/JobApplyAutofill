// 新用户的默认设置在真实 Chromium 里跑一遍：填一个、标成提交了，申请页没有存下来，也没有自动写文件；要表格自己点 Export。
import { expect, openOptions, section, test } from './fixtures';
import { applicationRecord, backgroundWorker, JOB_URL, openApplications, routeHarness, savedPages, seedStorage } from './seed';

test('a new user: no application page is saved and no file is written', async ({ context, page, extensionId }) => {
  await routeHarness(context);
  await seedStorage(context);
  await page.goto(JOB_URL);
  const overlay = page.getByRole('dialog', { name: 'Apply Autofill' });
  await overlay.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(overlay.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 });

  const list = await context.newPage();
  await openApplications(list, extensionId);
  await list.getByRole('button', { name: 'Show it' }).click();
  await list.getByRole('button', { name: /^Mark submitted/ }).click();
  await expect.poll(async () => (await applicationRecord(context))?.status).toBe('submitted');
  await page.bringToFront(); // 离开投递页：开着自动导出时，这一下会写 applications.csv

  // 存页面的消息在 Fill 之后、写 CSV 在离开之后：等一会儿，还是什么都没有
  const worker = await backgroundWorker(context);
  await worker.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1500)));
  expect(await savedPages(context)).toEqual([]);
  const downloads = await worker.evaluate(() => {
    type Downloads = { search(query: object): Promise<unknown[]> };
    return (globalThis as unknown as { chrome: { downloads: Downloads } }).chrome.downloads.search({});
  });
  expect(downloads).toEqual([]);

  const options = await context.newPage();
  await openOptions(options, extensionId);
  await expect(options.getByLabel('Export files by themselves')).not.toBeChecked();
  const saved = section(options, 'Saved pages');
  await expect(saved.getByLabel('Save application pages automatically')).not.toBeChecked();
  await expect(saved.getByRole('button', { name: 'Export saved pages' })).toHaveCount(0);
});

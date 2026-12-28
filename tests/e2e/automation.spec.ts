// 不用我点的那些事在真实 Chromium 里跑一遍（设置页 Automation）：
// - 存够 100 份页面：扩展自己把文件写进 下载/apply-autofill/（离屏页面、downloads 都是真的），“!” 不亮
// - Claude 答的题里我几乎不改的那一类直接写进页面，我在页面上改掉的记成“改过”；敏感题照样等我
// - 填到一半的申请接着填；同一家公司投得太多时先让我看提醒，不自动填
// - Ashby 提交后网址不变：我点了 Submit、页面显示成功，投递记录自己变成 submitted，applications.csv 跟着写
// - 设置页的开关：Save 才存，关掉以后填到一半的申请不自动接着填
// - 硬盘上换了新的构建：没有申请页开着时扩展自己重新加载
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { chromium, type BrowserContext } from '@playwright/test';
import type { ApplicationRecord } from '@/utils/db';
import { closeSetupGuide, EXTENSION_PATH, expect, openOptions, section, test } from './fixtures';
import {
  applicationRecord,
  backgroundWorker,
  badgeText,
  fakeClaude,
  JOB_URL,
  openApplications,
  reactState,
  routeHarness,
  savedPages,
  seedApplications,
  seedPages,
  seedStorage,
  setAutomation,
  setSettings,
} from './seed';

type Download = { url: string; filename: string; state: string };

// 每个测试各开一个浏览器，互不相干：单独跑这个文件时分给几个 worker 一起跑
test.describe.configure({ mode: 'parallel' });

/** 扩展下载完的文件，旧的在前（filename 是硬盘上的完整路径） */
async function downloads(context: BrowserContext): Promise<Download[]> {
  const worker = await backgroundWorker(context);
  return worker.evaluate(() => {
    type Api = { search(query: { orderBy: string[] }): Promise<Download[]> };
    type Download = { url: string; filename: string; state: string };
    const { chrome } = globalThis as unknown as { chrome: { downloads: Api } };
    return chrome.downloads.search({ orderBy: ['startTime'] });
  });
}

test('at 100 new pages the export file is written without a click', async ({ context, page, extensionId }) => {
  await routeHarness(context);
  await seedStorage(context);
  await setSettings(context, { savePages: true });
  await setAutomation(context, { exportFiles: true });
  const panel = await context.newPage();
  await openOptions(panel, extensionId); // 扩展建好自己的库
  await seedPages(context, 99);

  await page.goto(JOB_URL);
  const overlay = page.getByRole('dialog', { name: 'Apply Autofill' });
  await overlay.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect.poll(async () => (await savedPages(context)).filter((p) => p.exportedAt > 0).length, { timeout: 30_000 }).toBe(100);

  const files = await downloads(context);
  expect(files.map((f) => f.state)).toEqual(['complete']);
  const data = JSON.parse(gunzipSync(readFileSync(files[0]?.filename ?? '')).toString('utf8')) as { pages: { html: string }[] };
  expect(data.pages).toHaveLength(100);
  expect(data.pages[99]?.html).toContain('value="Ada"');
  expect(await badgeText(context)).toBe('');
  await expect(panel.getByText('0 new since your last export.')).toBeVisible(); // 开着的设置页自己更新
});

/** 同一类公司的旧投递记录：只用来凑数 */
const past = (n: number, overrides: Partial<ApplicationRecord> = {}): ApplicationRecord => ({
  id: `https://job-boards.greenhouse.io/other/jobs/${n}`,
  url: `https://job-boards.greenhouse.io/other/jobs/${n}`,
  company: 'Other',
  companyKey: 'other',
  title: `Engineer ${n}`,
  ats: 'greenhouse',
  resumeId: 'resume-default',
  createdAt: Date.now() - n * 60_000,
  updatedAt: Date.now() - n * 60_000,
  filledFields: 5,
  unfilledLabels: [],
  llmAnswers: [],
  status: 'submitted',
  ...overrides,
});

test('a kind of answer I rarely change is written without a click; changing it on the page counts as an edit', async ({
  context,
  page,
  extensionId,
}) => {
  await routeHarness(context);
  await seedStorage(context);
  const options = await context.newPage();
  await openOptions(options, extensionId);
  await section(options, 'Claude API').getByPlaceholder('sk-ant-…').fill('sk-ant-test-1234567890abcd');
  await section(options, 'Claude API').getByRole('button', { name: 'Save key' }).click();
  await expect(options.getByText('sk-ant-…abcd')).toBeVisible();
  await fakeClaude(context);
  const confirmed = { question: 'Q', answer: 'A', type: 'other' as const, confidence: 0.9, edited: false };
  await seedApplications(context, Array.from({ length: 20 }, (_, n) => past(n + 1, { llmAnswers: [confirmed] })));

  await page.goto(JOB_URL);
  const overlay = page.getByRole('dialog', { name: 'Apply Autofill' });
  await overlay.getByRole('button', { name: 'Fill', exact: true }).click();
  // 三条候选：office（other，直接写）、Why Acme（别的题型）、背景调查（敏感，题型也是 other）
  await expect(overlay.getByText('Wrote 1 answer without asking; 2 left here to check.')).toBeVisible({ timeout: 20_000 });
  const state = await reactState(page);
  expect(state).toMatchObject({ question_7: 'Remote' });
  expect(state).not.toHaveProperty('question_6');
  expect(state).not.toHaveProperty('question_8');
  await expect(overlay.getByRole('heading', { name: 'Written by Claude without asking: check them (1)' })).toBeVisible();
  const office = async () => (await applicationRecord(context))?.llmAnswers;
  await expect.poll(office).toEqual([expect.objectContaining({ answer: 'Remote', auto: true, edited: false })]);

  await page.locator('#question_7').click();
  await page.getByRole('option', { name: 'Oakland' }).click();
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect.poll(office).toEqual([expect.objectContaining({ answer: 'Oakland', auto: true, edited: true })]);
});

/** 多步表单填到一半的样子：这个岗位有一步的记录、还没提交 */
const unfinished = () =>
  past(0, { id: JOB_URL, url: JOB_URL, company: 'Acme', companyKey: 'acme', status: 'filled', steps: [{ step: 'My Information', filledFields: 5, unfilledLabels: [], llmAnswers: [] }] });

test('an application I left halfway goes on by itself, but not when the panel has a warning to read first', async ({ context, page, extensionId }) => {
  await routeHarness(context);
  await seedStorage(context);
  await openApplications(await context.newPage(), extensionId); // 扩展建好自己的库
  await seedApplications(context, [unfinished()]);
  await page.goto(JOB_URL);
  const overlay = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(overlay.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 }); // 没点 Fill
  expect((await reactState(page)).submitted).toBeUndefined();

  await seedApplications(context, [unfinished(), ...[1, 2, 3].map((n) => past(n, { company: 'Acme', companyKey: 'acme' }))]);
  const held = page.waitForEvent('console', (m) => m.text().includes('there is a warning to read first'));
  await page.reload();
  await held;
  await expect(overlay.getByRole('button', { name: 'Fill', exact: true })).toBeEnabled();
  await page.waitForTimeout(1000);
  expect(await reactState(page)).not.toHaveProperty('resume');
});

test('Ashby: after my Submit the success message marks the job submitted and writes applications.csv', async ({ context, page }) => {
  await seedStorage(context);
  await setAutomation(context, { exportFiles: true });
  const url = 'https://jobs.ashbyhq.com/notion/1fc309c8-da20-4ff2-84c7-8b863ece2b0a/application';
  const html = readFileSync('fixtures/ashby/notion.html', 'utf8');
  await context.route(/^https?:\/\//, (route) =>
    route.request().url() === url ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort(),
  );
  await page.goto(url);
  await expect(page.getByRole('dialog', { name: 'Apply Autofill' })).toBeVisible();
  // 存档的页面没有自己的脚本，Fill 要把每个下拉都等到超时：直接写一条“填过了”的记录
  const id = url.replace('/application', '');
  await seedApplications(context, [
    {
      id,
      url,
      company: 'Notion',
      companyKey: 'notion',
      title: 'Engineer',
      ats: 'ashby',
      resumeId: 'resume-default',
      createdAt: 1,
      updatedAt: 1,
      filledFields: 5,
      unfilledLabels: [],
      llmAnswers: [],
      status: 'filled',
    },
  ]);

  // 页面自己的脚本：点 Submit 之后把申请表换成成功提示
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Submit Application';
    button.id = 'my-submit';
    button.style.cssText = 'position:fixed;top:0;left:0;z-index:9999';
    button.addEventListener('click', () => {
      const done = document.createElement('div');
      done.className = 'ashby-application-form-success-container';
      done.textContent = 'Talk soon!';
      document.querySelectorAll('.ashby-application-form-container').forEach((el) => el.remove());
      document.body.append(done);
    });
    document.body.append(button);
  });
  expect((await applicationRecord(context, id))?.status).toBe('filled');
  await page.locator('#my-submit').click();
  await expect.poll(async () => (await applicationRecord(context, id))?.status).toBe('submitted');
  await expect.poll(async () => (await downloads(context)).map((f) => f.state)).toEqual(['complete']);
  expect(readFileSync((await downloads(context))[0]?.filename ?? '', 'utf8')).toContain(',submitted,');
});

test('the switches are kept with Save; with it off, an application I left halfway waits for me', async ({ context, page, extensionId }) => {
  await routeHarness(context);
  await seedStorage(context);
  const options = await context.newPage();
  await openOptions(options, extensionId);
  const automation = section(options, 'Automation');
  const keepFilling = automation.getByLabel('Keep filling an application I started');
  await expect(keepFilling).toBeChecked();
  const save = automation.getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled();
  await keepFilling.uncheck();
  await save.click();
  await expect(automation.getByText('Saved.', { exact: true })).toBeVisible();
  await options.reload();
  await expect(keepFilling).not.toBeChecked();
  await expect(automation.getByLabel('Export files by themselves')).not.toBeChecked(); // 默认关

  await seedApplications(context, [unfinished()]);
  await page.goto(JOB_URL);
  await expect(page.getByRole('dialog', { name: 'Apply Autofill' }).getByRole('button', { name: 'Fill', exact: true })).toBeEnabled();
  await page.waitForTimeout(3000); // 页面消停 1.2 秒就会填：等够了还没填
  expect(await reactState(page)).not.toHaveProperty('resume');
});

test('a newer build on disk is loaded once the application pages are closed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'autofill-build-'));
  cpSync(EXTENSION_PATH, dir, { recursive: true });
  const manifestPath = join(dir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { version_name: string };
  const build = (minutesAgo: number) => {
    const version_name = `0.0.1 built ${new Date(Date.now() - minutesAgo * 60_000).toISOString()}`;
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, version_name }));
    return version_name;
  };
  build(60);
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`, '--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  try {
    // 日常 Chrome 里加载 unpacked 扩展，开发者模式一定开着；关着的话重新加载后 Chrome 会把扩展停用（2026-12-26 试出来的）
    const settings = await context.newPage();
    await settings.goto('chrome://extensions');
    await settings.evaluate(() => {
      type Api = { updateProfileConfiguration(update: { inDeveloperMode: boolean }): Promise<void> };
      return (globalThis as unknown as { chrome: { developerPrivate: Api } }).chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
    });
    await settings.close();
    await closeSetupGuide(context); // 开着扩展页面时不会重新加载
    // 换新版本以前就在用的人：有 profile，那时没有的设置和记号都不在（lib/background/keepSettings.ts）
    await seedStorage(context);
    await (await backgroundWorker(context)).evaluate(() => {
      type Local = { remove(keys: string[]): Promise<void> };
      return (globalThis as unknown as { chrome: { storage: { local: Local } } }).chrome.storage.local.remove(['settingsKept', 'savePages', 'automation']);
    });
    await routeHarness(context);
    const extensionId = new URL((await backgroundWorker(context)).url()).host;
    // 重新加载以后 Playwright 不一定认得新的 worker：从扩展自己的页面里问。问完就关掉，开着扩展页面时不会重新加载
    const running = async () => {
      const popup = await context.newPage();
      try {
        await popup.goto(`chrome-extension://${extensionId}/popup.html`);
        return await popup.evaluate(
          () => (globalThis as unknown as { chrome: { runtime: { getManifest(): { version_name: string } } } }).chrome.runtime.getManifest().version_name,
        );
      } catch (err) {
        return `not running: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`; // 正在重新加载
      } finally {
        await popup.close();
      }
    };
    const before = await running();
    expect(before).toContain('built');
    const job = await context.newPage();
    await job.goto(JOB_URL);
    const other = await context.newPage();
    const next = build(5);
    await other.close(); // 关了一个标签页，但申请页还开着：不换
    await job.waitForTimeout(1000);
    expect(await running()).toBe(before);
    await job.close();
    await expect.poll(running, { timeout: 15_000, intervals: [1500] }).toBe(next);
    // 更新以后和原来一样：存页面、自动导出都还开着
    const options = await context.newPage();
    await openOptions(options, extensionId);
    for (const label of ['Save application pages automatically', 'Export files by themselves']) {
      await expect(options.getByLabel(label)).toBeChecked();
    }
  } finally {
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

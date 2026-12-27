// 岗位页（jobs.html）在真实 Chromium 里跑一遍：点 Paste jobs 读剪贴板、Ctrl+V 粘贴、搜索 / 筛选 / 排序、
// 和 side panel 互相更新、从 side panel 打开时不开第二个。
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openQueue, openTabsThroughRoutes, routeHarness } from './seed';

const HTML = `<p>今天找到 3 个</p><ol>
  <li><a href="https://job-boards.greenhouse.io/acme/jobs/1">Acme · Robotics Engineer</a>【投 Version B】San Diego，$77K–116K。</li>
  <li><a href="https://careers.example.com/2">Globex · Software Engineer</a>【投 Version A】SF，要 Python。</li>
  <li>Initech · Data Engineer 无直链</li></ol>`;
const MARKDOWN = '1. [Hooli · Backend Engineer](https://jobs.lever.co/hooli/1b2c3d4e-0000-4000-8000-000000000001)【投 Version A】Remote，好。';

async function openJobs(page: Page, extensionId: string): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/jobs.html`);
  await expect(page.getByRole('heading', { name: 'All jobs' })).toBeVisible();
}

/** 在页面上派发一次粘贴（真的 Ctrl+V 要用系统剪贴板，几个测试同时跑会互相盖掉） */
async function paste(page: Page, selector: string, data: Record<string, string>): Promise<void> {
  await page.evaluate(
    ([target, types]) => {
      const clipboardData = new DataTransfer();
      for (const [type, value] of Object.entries(types)) clipboardData.setData(type, value);
      document.querySelector(target)?.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    },
    [selector, data] as const,
  );
}

test.beforeEach(async ({ context }) => {
  await routeHarness(context);
});

test('Paste jobs reads the clipboard without asking; the side panel follows', async ({ context, extensionId }) => {
  const panel = await context.newPage();
  await openQueue(panel, extensionId);
  const page = await context.newPage();
  await openJobs(page, extensionId);
  await expect(page.getByText('No jobs yet.')).toBeVisible();

  // 真的复制、真的读：headless Chromium 的剪贴板是它自己的，不碰系统的。没有 clipboardRead 权限时 read() 会一直等我点“允许”
  await page.evaluate((html) => {
    document.addEventListener('copy', (e) => (e.clipboardData?.setData('text/html', html), e.preventDefault()), { once: true });
    document.execCommand('copy');
  }, HTML);
  await page.getByRole('button', { name: 'Paste jobs' }).click();

  const status = page.getByRole('status').last(); // 前面那个是岗位网页的
  await expect(status).toContainText('Added 2 · not imported 1.');
  await expect(status).toContainText('Job 3: no link: "Initech · Data Engineer 无直链"');
  const rows = page.getByRole('row').filter({ has: page.getByRole('rowheader') });
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Acme');
  await expect(rows.first()).toContainText('San Diego，$77K–116K。');
  await expect(rows.first()).toContainText('Greenhouse');
  await expect(rows.first()).toContainText('resume-robotics');
  await expect(rows.last()).toContainText('careers.example.com');
  await expect(rows.last()).toContainText('Not filled by itself');

  // 另一个页面上的变化两边都看得到
  await expect(panel.getByRole('article')).toHaveCount(2);
  await panel.getByRole('button', { name: 'Skip Software Engineer at Globex' }).click();
  await expect(rows).toHaveCount(1); // 默认只看 To do
});

test('Ctrl+V on the page imports, in the search box it does not; search, filter and sort', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await openJobs(page, extensionId);
  await paste(page, 'body', { 'text/html': HTML, 'text/plain': 'x' });
  await expect(page.getByRole('status').last()).toContainText('Added 2');
  await paste(page, 'body', { 'text/plain': MARKDOWN });
  await expect(page.getByRole('status').last()).toHaveText('Added 1.');
  await paste(page, 'input[type=search]', { 'text/plain': '1. [Evil · Job](https://evil.example.com/1)' });

  const names = page.getByRole('rowheader').locator('span:first-child');
  await expect(names).toHaveText(['Acme', 'Globex', 'Hooli']);
  const company = page.getByRole('columnheader', { name: 'Job' });
  await company.getByRole('button').click();
  await expect(company).toHaveAttribute('aria-sort', 'ascending');
  await company.getByRole('button').click();
  await expect(company).toHaveAttribute('aria-sort', 'descending');
  await expect(names).toHaveText(['Hooli', 'Globex', 'Acme']);

  await page.getByLabel('Search').fill('python sf');
  await expect(names).toHaveText(['Globex']);
  await page.getByLabel('Search').fill('');
  await page.getByRole('button', { name: 'Mark submitted Software Engineer at Globex' }).click();
  await expect(names).toHaveText(['Hooli', 'Acme']);
  await expect(page.getByText('2 to open · 0 filled, not submitted · 1 submitted')).toBeVisible();
  await page.getByLabel('Show').selectOption('submitted');
  await expect(names).toHaveText(['Globex']);
});

test('the side panel opens the page once and then goes back to it', async ({ context, extensionId }) => {
  const panel = await context.newPage();
  await openQueue(panel, extensionId);
  const button = panel.getByRole('button', { name: 'See all jobs in a full page' });
  const [page] = await Promise.all([context.waitForEvent('page'), button.click()]);
  await expect(page.getByRole('heading', { name: 'All jobs' })).toBeVisible();
  await panel.bringToFront();
  const before = context.pages().length;
  await button.click();
  await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe('visible');
  expect(context.pages()).toHaveLength(before);
});

const FEED = 'https://claude.ai/artifact/Test123';
const feedJobs = (...numbers: number[]) =>
  JSON.stringify(numbers.map((n) => ({ url: `https://job-boards.greenhouse.io/acme/jobs/${n}`, company: 'Acme', title: `Engineer ${n}` })));

/** 假的 claude.ai 网页：内容在 claudeusercontent.com 的沙箱 iframe 里（没有 allow-same-origin，最严的情况），JSON 晚一点才出来 */
async function routeFeed(context: BrowserContext, json: () => string): Promise<void> {
  await context.route(/^https:\/\/claude\.ai\//, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Jobs</title><iframe sandbox="allow-scripts" src="https://test123.claudeusercontent.com/index.html"></iframe>',
    }),
  );
  await context.route(/claudeusercontent\.com/, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<body><script>setTimeout(() => { const s = document.createElement('script'); s.type = 'application/json'; s.id = 'jobs-data'; s.textContent = ${JSON.stringify(json())}; document.body.append(s); }, 300)</script></body>`,
    }),
  );
}

test("Duet's jobs page: saved once, read in a background tab that closes itself; removed jobs stay away", async ({ context, extensionId }) => {
  let json = feedJobs(1, 2);
  await routeFeed(context, () => json);
  const page = await context.newPage();
  await openJobs(page, extensionId);
  await openTabsThroughRoutes(page);

  // 还没存链接：打开网页什么都不会进来
  const other = await context.newPage();
  await other.goto(FEED);
  await other.waitForTimeout(800);
  await other.close();
  await expect(page.getByText('No jobs yet.')).toBeVisible();

  const status = page.getByRole('status').first();
  await page.getByLabel('Link').fill('https://example.com/artifact/Test123');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(status).toContainText('This is not a claude.ai page link.');

  await page.getByLabel('Link').fill(`${FEED}?x=1#top`);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(status).toContainText('Added 2.');
  await expect(page.getByLabel('Link')).toHaveValue(FEED);
  const names = page.getByRole('rowheader').locator('span:nth-child(2)');
  await expect(names).toHaveText(['Engineer 1', 'Engineer 2']);
  await expect.poll(() => context.pages().filter((p) => p.url().startsWith('https://claude.ai')).length).toBe(0); // 自己关掉了

  await page.getByRole('button', { name: 'Remove Engineer 1 at Acme' }).click();
  json = feedJobs(1, 2, 3);
  await page.getByRole('button', { name: 'Read now' }).click();
  await expect(status).toContainText('Added 1.');
  await expect(names).toHaveText(['Engineer 2', 'Engineer 3']);

  // 我自己打开那个网页也会读
  json = feedJobs(4);
  const mine = await context.newPage();
  await mine.goto(FEED);
  await expect(names).toHaveText(['Engineer 2', 'Engineer 3', 'Engineer 4']);
  expect(mine.isClosed()).toBe(false);

  // 别的 claude.ai 网页带着同样的数据：不收
  json = feedJobs(5);
  await mine.goto('https://claude.ai/artifact/SomeoneElse');
  await mine.waitForTimeout(800);
  await expect(names).toHaveCount(3);
});

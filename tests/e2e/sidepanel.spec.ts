// side panel 的岗位队列在真实 Chromium 里跑一遍（side panel 页面直接在标签页里打开）：
// 导入 JSON、按优先级排、Open next 在新标签页打开申请页（浮层用队列指定的简历）、
// 在申请页上 Fill 之后队列自己变成 Filled（background 经 BroadcastChannel 通知）、筛选、跳过 / 放回 / 移除、重复导入。
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { JOB_URL, reactState, routeHarness, seedStorage } from './seed';

const LEVER_JD = 'https://jobs.lever.co/acme/1b2c3d4e-0000-4000-8000-000000000001';

const JOBS = [
  { url: LEVER_JD, company: 'Acme', title: 'Platform Engineer', priority: 2 },
  {
    url: JOB_URL,
    company: 'Acme',
    title: 'Robotics Software Engineer',
    location: 'Oakland, CA',
    resume: 'resume-default', // 按标题本来会挑 robotics 那份
    priority: 1,
    notes: 'Mention the sorting robot project',
  },
  { url: 'javascript:alert(1)', company: 'Evil', title: 'Nope' },
  { url: `${JOB_URL}?utm_source=duet`, company: 'Acme', title: 'Robotics Software Engineer' }, // 同一个岗位
];

async function openQueue(page: Page, extensionId: string): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(page.getByRole('heading', { name: 'Job queue' })).toBeVisible();
}

type TabsApi = { create(props: { url?: string; active?: boolean }): Promise<{ id?: number }>; update(id: number, props: { url: string }): Promise<unknown> };

/**
 * 扩展自己 tabs.create 开的标签页，第一个请求 Playwright 的 context.route 拦不到（会真的连到 Greenhouse）。
 * 测试里让 side panel 先开空白页、再导航过去：第二次导航 route 拦得到。真正的调用参数记在 __tabsCreated 里
 */
async function openTabsThroughRoutes(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as unknown as { chrome: { tabs: TabsApi }; __tabsCreated: unknown[] };
    const tabs = g.chrome.tabs;
    const create = tabs.create.bind(tabs);
    g.__tabsCreated = [];
    tabs.create = async (props) => {
      g.__tabsCreated.push(props);
      const tab = await create({ ...props, url: 'about:blank' });
      if (tab.id !== undefined && props.url) await tabs.update(tab.id, { url: props.url });
      return tab;
    };
  });
}

async function tabsCreated(page: Page): Promise<unknown[]> {
  return page.evaluate(() => (globalThis as unknown as { __tabsCreated: unknown[] }).__tabsCreated);
}

async function importJobs(page: Page, jobs: unknown): Promise<void> {
  await page.getByLabel('Import jobs (JSON)…').setInputFiles({
    name: 'jobs-2026-12-20.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(jobs)),
  });
}

test.beforeEach(async ({ context }) => {
  await routeHarness(context);
});

test("queue: import, Open next with the queue's resume, Fill marks it filled, filter, skip / restore / remove", async ({
  context,
  extensionId,
}) => {
  await seedStorage(context);
  const panel = await context.newPage();
  await openQueue(panel, extensionId);
  await openTabsThroughRoutes(panel);
  await expect(panel.getByText('No jobs yet.')).toBeVisible();
  const openNext = panel.getByRole('button', { name: 'Open next' });
  await expect(openNext).toBeDisabled();

  await importJobs(panel, JOBS);
  const status = panel.getByRole('status');
  await expect(status).toContainText('Added 2 · already in the queue 1 · not imported 1.');
  await expect(status).toContainText('Job 3: url: must be an http(s) link');

  // 优先级 1 的排在前面
  const cards = panel.getByRole('article');
  await expect(cards.getByRole('heading')).toHaveText(['Robotics Software Engineer', 'Platform Engineer']);
  const robotics = cards.filter({ hasText: 'Robotics Software Engineer' });
  await expect(robotics).toContainText('Acme · Oakland, CA');
  await expect(robotics).toContainText('Queued · Priority 1 · Resume: resume-default');
  await expect(robotics).toContainText('Mention the sorting robot project');
  await expect(openNext).toHaveAccessibleDescription('Next: Robotics Software Engineer at Acme');

  // Open next：新标签页打开申请页；浮层用队列指定的简历
  const [job] = await Promise.all([context.waitForEvent('page'), openNext.click()]);
  await expect(job).toHaveURL(JOB_URL);
  expect(await tabsCreated(panel)).toEqual([{ url: JOB_URL, active: true }]);
  const overlay = job.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(overlay.getByLabel('Resume')).toHaveValue('resume-default');
  await expect(overlay.getByText('Chosen in the queue.')).toBeVisible();
  await expect(status).toContainText('Opened Robotics Software Engineer at Acme.');
  await expect(robotics).toContainText('Opened · Priority 1');
  await expect(openNext).toHaveAccessibleDescription('Next: Platform Engineer at Acme');

  // 在申请页上 Fill：没碰 side panel，它自己变成 Filled
  await overlay.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(overlay.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 });
  await expect(robotics).toContainText('Filled · Priority 1');
  expect(await reactState(job)).toMatchObject({ resume: 'Ada_Lovelace_Resume.pdf' });

  // 按状态筛选，数字跟着变
  const filter = panel.getByLabel('Show');
  await expect(filter.locator('option')).toHaveText([
    'All (2)',
    'Queued (1)',
    'Opened (0)',
    'Filled (1)',
    'Submitted (0)',
    'Skipped (0)',
    'Error (0)',
  ]);
  await filter.selectOption('filled');
  await expect(cards.getByRole('heading')).toHaveText(['Robotics Software Engineer']);
  await filter.selectOption('submitted');
  await expect(panel.getByText('No jobs with this status.')).toBeVisible();
  await filter.selectOption('all');

  // 跳过、放回、移除；按钮的名字里带着岗位名
  const lever = cards.filter({ hasText: 'Platform Engineer' });
  await lever.getByRole('button', { name: 'Skip Platform Engineer at Acme' }).click();
  await expect(lever).toContainText('Skipped · Priority 2');
  await expect(openNext).toBeDisabled();
  await expect(openNext).toHaveAccessibleDescription('Nothing left to open.');
  await lever.getByRole('button', { name: 'Back to queue Platform Engineer at Acme' }).click();
  await expect(lever).toContainText('Queued · Priority 2');
  await lever.getByRole('button', { name: 'Remove Platform Engineer at Acme' }).click();
  await expect(status).toContainText('Removed Platform Engineer at Acme.');
  await expect(cards).toHaveCount(1);
  await expect(panel.getByRole('heading', { name: 'Jobs' })).toBeFocused(); // 按钮没了，焦点不掉到页面最上面

  // 同一个文件再导入：已经在队列里的不动（还是 Filled），移除了的重新加进来
  await importJobs(panel, JOBS);
  await expect(status).toContainText('Added 1 · already in the queue 2 · not imported 1.');
  await expect(robotics).toContainText('Filled · Priority 1');
  await expect(cards).toHaveCount(2);

  expect((await reactState(job)).submitted).toBeUndefined();
});

test('a file that is not a job list is rejected as a whole', async ({ context, extensionId }) => {
  const panel = await context.newPage();
  await openQueue(panel, extensionId);
  await importJobs(panel, { jobs: JOBS });
  await expect(panel.getByRole('status')).toHaveText('Nothing imported: expected a JSON array of jobs.');
  await expect(panel.getByText('No jobs yet.')).toBeVisible();
});

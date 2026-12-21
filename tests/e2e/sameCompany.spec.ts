// 同一家公司投太多：30 天里同一家公司已经填过 / 交过 3 个，再打开它的岗位，浮层顶上列出来是哪几个；
// 交过的岗位再打开，浮层说哪天交的。测试从不点提交：直接打开确认页。
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { routeHarness, seedStorage } from './seed';

const job = (n: number) => `https://job-boards.greenhouse.io/acme/jobs/${n}`;
const TITLE = 'Robotics Software Engineer'; // harness 的每个岗位都是这个标题

const overlayOf = (page: Page) => page.getByRole('dialog', { name: 'Apply Autofill' });

async function fill(page: Page, n: number): Promise<void> {
  await page.goto(job(n));
  const overlay = overlayOf(page);
  await overlay.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(overlay.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 });
}

/** 浮层读好资料（简历下拉框有了选项）以后，提醒该有的都有了 */
async function openReady(page: Page, n: number): Promise<void> {
  await page.goto(job(n));
  await expect(overlayOf(page).getByLabel('Resume')).toHaveValue(/.+/);
}

test.beforeEach(async ({ context }) => {
  await routeHarness(context);
  await seedStorage(context);
});

test('after 3 jobs at one company, the panel lists them; a job I submitted says so', async ({ context }) => {
  const page = await context.newPage();
  const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date());

  await fill(page, 2);
  await fill(page, 3);
  // 另外只有 2 个：不提醒
  await openReady(page, 4);
  await expect(overlayOf(page).getByText(/other jobs at Acme/)).toHaveCount(0);

  await fill(page, 4);
  const reported = page.waitForEvent('console', { predicate: (m) => m.text().startsWith('[autofill] confirmation page') });
  await page.goto(`${job(2)}/confirmation`); // 我自己点了 Submit 之后页面跳过去
  expect((await reported).text()).toBe('[autofill] confirmation page: marked the job submitted');

  await openReady(page, 5);
  const overlay = overlayOf(page);
  await expect(overlay.getByText('You filled or submitted 3 other jobs at Acme in the last 30 days:')).toBeVisible();
  // 最近的在前：2 是最后交的，然后是 4、3
  await expect(overlay.getByRole('listitem')).toHaveText([
    `${TITLE} · submitted ${day}`,
    `${TITLE} · filled ${day}, not submitted`,
    `${TITLE} · filled ${day}, not submitted`,
  ]);
  await expect(overlay.getByText(/^Some companies limit how many applications/)).toBeVisible();
  await expect(overlay.getByText(/already submitted this job/)).toHaveCount(0);

  // 交过的那个再打开：说哪天交的；同一家公司另外只有 2 个，不列
  await openReady(page, 2);
  await expect(overlayOf(page).getByText(`You already submitted this job on ${day}.`)).toBeVisible();
  await expect(overlayOf(page).getByText(/other jobs at Acme/)).toHaveCount(0);
});

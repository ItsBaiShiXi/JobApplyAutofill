// 提交之后：页面跳到确认页（整页跳转，或站内的 history.pushState），经 Fill 填过的岗位自动标成 submitted，
// 开着的 side panel 跟着变；没按过 Fill、但是我点了 Submit 的也收进投递记录；只是打开确认页的不动，在 side panel 里手动标。
// 标错了（自动或手动）都能撤回。除了测“没按 Fill 也收”的那个，都不点提交：直接打开确认页，代替“我自己点了 Submit 之后页面跳过去”。
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { JOB_URL, applicationRecord, importJobs, openQueue, reactState, routeHarness, seedStorage } from './seed';

const CONFIRMATION_URL = `${JOB_URL}/confirmation`;
const JOB = { url: JOB_URL, company: 'Acme', title: 'Robotics Software Engineer' };

/** content script 在确认页上报告之后打的日志（报告是异步的，等它比等固定时间稳） */
function confirmationLog(page: Page): Promise<string> {
  return page
    .waitForEvent('console', { predicate: (m) => m.text().startsWith('[autofill] confirmation page') })
    .then((m) => m.text());
}

async function fill(job: Page): Promise<void> {
  await job.goto(JOB_URL);
  const overlay = job.getByRole('dialog', { name: 'Apply Autofill' });
  await overlay.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(overlay.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 });
}

test.beforeEach(async ({ context }) => {
  await routeHarness(context);
  await seedStorage(context);
});

test('the confirmation page marks the job I filled submitted, and the queue shows it', async ({ context, extensionId }) => {
  const panel = await context.newPage();
  await openQueue(panel, extensionId);
  await importJobs(panel, [JOB]);
  const card = panel.getByRole('article');
  await expect(card).toContainText('Queued · Priority 2');

  const job = await context.newPage();
  await fill(job);
  await expect(card).toContainText('Filled · Priority 2');
  expect(await applicationRecord(context)).toMatchObject({ status: 'filled' });
  expect((await reactState(job)).submitted).toBeUndefined();

  const reported = confirmationLog(job);
  await job.goto(CONFIRMATION_URL);
  expect(await reported).toBe('[autofill] confirmation page: marked the job submitted');
  await expect(card).toContainText('Submitted · Priority 2'); // 没碰 side panel，它自己变
  await expect(card.getByRole('button', { name: /^Mark submitted/ })).toHaveCount(0);
  expect(await applicationRecord(context)).toMatchObject({ status: 'submitted', submittedAt: expect.any(Number) });
  await expect(job.getByRole('dialog', { name: 'Apply Autofill' })).toHaveCount(0); // 确认页上不挂浮层

  // 刷新确认页：已经标过，不再改
  const again = confirmationLog(job);
  await job.reload();
  expect(await again).toBe('[autofill] confirmation page: nothing to mark (not submitted from here, or already recorded)');

  // 认错了：撤回，回到 Filled，投递记录去掉提交时间
  await card.getByRole('button', { name: 'Undo submitted Robotics Software Engineer at Acme' }).click();
  await expect(panel.getByRole('status')).toContainText('Robotics Software Engineer at Acme: back to Filled.');
  await expect(card).toContainText('Filled · Priority 2');
  const record = await applicationRecord(context);
  expect(record).toMatchObject({ status: 'filled' });
  expect(record).not.toHaveProperty('submittedAt');
});

test('a confirmation page reached inside the site (history.pushState) counts too', async ({ context }) => {
  const job = await context.newPage();
  await fill(job);
  const reported = confirmationLog(job);
  await job.evaluate(() => history.pushState(null, '', '/acme/jobs/1/confirmation'));
  expect(await reported).toBe('[autofill] confirmation page: marked the job submitted');
  expect(await applicationRecord(context)).toMatchObject({ status: 'submitted' });
  await expect(job.getByRole('dialog', { name: 'Apply Autofill' })).toHaveCount(0); // 申请表的 DOM 还在，浮层也不再挂
  expect((await reactState(job)).submitted).toBeUndefined();
});

test('a job I filled in by hand is recorded once I submit it', async ({ context }) => {
  const job = await context.newPage();
  await job.goto(JOB_URL);
  await expect(job.getByRole('dialog', { name: 'Apply Autofill' })).toBeVisible();
  await job.getByRole('button', { name: /^submit/i }).click(); // 本地的 harness 页面
  expect(await applicationRecord(context)).toBeUndefined(); // 点了 Submit 还不算
  const reported = confirmationLog(job);
  await job.goto(CONFIRMATION_URL);
  expect(await reported).toBe('[autofill] confirmation page: marked the job submitted');
  expect(await applicationRecord(context)).toMatchObject({
    status: 'submitted',
    addedBy: 'submit',
    company: 'Acme',
    title: 'Robotics Software Engineer',
    filledFields: 0,
  });
});

test('a job I did not submit from here is left alone; Mark submitted in the queue does it by hand', async ({
  context,
  extensionId,
}) => {
  const panel = await context.newPage();
  await openQueue(panel, extensionId);
  await importJobs(panel, [JOB]);
  const card = panel.getByRole('article');

  const job = await context.newPage();
  const reported = confirmationLog(job);
  await job.goto(CONFIRMATION_URL);
  expect(await reported).toBe('[autofill] confirmation page: nothing to mark (not submitted from here, or already recorded)');
  await expect(card).toContainText('Queued · Priority 2');
  expect(await applicationRecord(context)).toBeUndefined();

  await card.getByRole('button', { name: 'Mark submitted Robotics Software Engineer at Acme' }).click();
  await expect(panel.getByRole('status')).toContainText('Marked submitted: Robotics Software Engineer at Acme.');
  await expect(card).toContainText('Submitted · Priority 2');
  await expect(panel.getByRole('heading', { name: 'Jobs' })).toBeFocused(); // 按钮没了，焦点不掉到页面最上面
  const openNext = panel.getByRole('button', { name: 'Open next' });
  await expect(openNext).toBeDisabled();
  expect(await applicationRecord(context)).toMatchObject({ status: 'submitted', addedBy: 'me', source: 'duet' }); // 没填过的也有投递记录

  // 点错了：撤回，回到原来的 Queued，Open next 又能打开它
  await card.getByRole('button', { name: 'Undo submitted Robotics Software Engineer at Acme' }).click();
  await expect(panel.getByRole('status')).toContainText('Robotics Software Engineer at Acme: back to Queued.');
  await expect(card).toContainText('Queued · Priority 2');
  await expect(panel.getByRole('heading', { name: 'Jobs' })).toBeFocused();
  await expect(openNext).toBeEnabled();
  expect(await applicationRecord(context)).toBeUndefined();
  await expect(card.getByRole('button', { name: /^Undo submitted/ })).toHaveCount(0);
});

// 投递页（applications.html）在真实 Chromium 里跑一遍：总数、图、按来源的回复率、改来源和进展、撤回、编辑、
// 点柱子只看那天、填了没交的、和别的页面互相更新。
import type { Page } from '@playwright/test';
import type { ApplicationRecord } from '@/utils/db';
import { expect, test } from './fixtures';
import { applicationRecord, routeHarness, seedApplications } from './seed';

const DAY = 24 * 60 * 60 * 1000;

function record(id: number, daysAgo: number, over: Partial<ApplicationRecord> = {}): ApplicationRecord {
  const at = new Date(new Date().setHours(0, 0, 0, 0) - daysAgo * DAY + DAY / 2).getTime(); // 那天中午
  const url = `https://job-boards.greenhouse.io/acme/jobs/${id}`;
  return {
    id: url,
    url,
    company: `Company ${id}`,
    companyKey: `company ${id}`,
    title: 'Engineer',
    ats: 'greenhouse',
    resumeId: 'resume-swe',
    createdAt: at,
    updatedAt: at,
    filledFields: 3,
    unfilledLabels: [],
    llmAnswers: [],
    status: 'submitted',
    submittedAt: at,
    ...over,
  };
}

const RECORDS: ApplicationRecord[] = [
  record(1, 0, { queueId: 'q' }),
  record(2, 2, { source: 'linkedin', progress: [{ stage: 'interview', at: Date.now() - DAY }] }),
  record(3, 2, { source: 'linkedin' }),
  record(4, 40, { source: 'friend' }),
  (({ submittedAt: _at, ...rest }) => ({ ...rest, status: 'filled' as const }))(record(5, 1)),
];

const tile = (page: Page, label: string) => page.getByRole('region', { name: 'Totals' }).locator('div', { has: page.getByText(label, { exact: true }) }).last();
const rows = (page: Page) => page.getByRole('table', { name: 'Applications', exact: true }).getByRole('row');
const row = (page: Page, company: string) => rows(page).filter({ hasText: company });

test.beforeEach(async ({ context, extensionId, page }) => {
  await routeHarness(context);
  await page.goto(`chrome-extension://${extensionId}/applications.html`);
  await expect(page.getByText('No applications yet.')).toBeVisible();
  await seedApplications(context, RECORDS);
  await page.reload();
  await expect(rows(page)).toHaveCount(5); // 表头 + 4 个交了的
});

test('totals, reply rates and the period agree with the list', async ({ page }) => {
  await expect(tile(page, 'Applied')).toContainText('41 today'); // 4，下面写 “1 today”
  await expect(tile(page, 'Replies')).toContainText('25% of applications');
  const sources = page.getByRole('table', { name: 'Replies by source' });
  await expect(sources.getByRole('row').nth(1)).toHaveText(/LinkedIn\s*2\s*1\s*50%/);
  await expect(sources.getByRole('row', { name: /Claude Duet/ })).toBeVisible();

  await page.getByLabel('Period').selectOption('Last 30 days');
  await expect(rows(page)).toHaveCount(4);
  await expect(tile(page, 'Applied')).toContainText('3');
  await expect(sources.getByRole('row', { name: /Friend/ })).toHaveCount(0);
});

test('choose the source and the progress in the list; Undo puts them back', async ({ context, page }) => {
  const url = RECORDS[2]?.url;
  await page.getByLabel('Progress of Engineer at Company 3').selectOption('Rejected');
  await expect(page.getByText('Engineer at Company 3: Rejected.')).toBeVisible();
  await expect(tile(page, 'Replies')).toContainText('50% of applications');
  await expect(tile(page, 'Rejected')).toContainText('1');
  expect(await applicationRecord(context, url)).toMatchObject({ progress: [{ stage: 'rejected' }] });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByLabel('Progress of Engineer at Company 3')).toHaveValue('');
  await expect(tile(page, 'Replies')).toContainText('25% of applications');

  await page.getByLabel('Source of Engineer at Company 3').selectOption('Indeed');
  await expect(page.getByRole('table', { name: 'Replies by source' }).getByRole('row', { name: /Indeed/ })).toBeVisible();
  expect(await applicationRecord(context, url)).toMatchObject({ source: 'indeed' });

  // 面试过再被拒：两步都写着
  await page.getByLabel('Progress of Engineer at Company 2').selectOption('Rejected');
  await expect(row(page, 'Company 2')).toContainText(/Interview \w+ \d+ → Rejected \w+ \d+/);
  await expect(tile(page, 'Interviews')).toContainText('1');
});

test('Edit changes the details and gives the focus back', async ({ context, page }) => {
  const edit = page.getByRole('button', { name: 'Edit Engineer at Company 1' });
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Edit application' });
  await dialog.getByLabel('Job title').fill('Senior Engineer');
  await dialog.getByLabel('Notes').fill('Call on Monday');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(row(page, 'Company 1')).toContainText('Call on Monday');
  await expect(page.getByRole('button', { name: 'Edit Senior Engineer at Company 1' })).toBeFocused();
  // 日期没动：几点几分还是原来的
  expect(await applicationRecord(context, RECORDS[0]?.url)).toMatchObject({ title: 'Senior Engineer', submittedAt: RECORDS[0]?.submittedAt });
});

test('a bar shows its number on focus, and one click lists only that day', async ({ page }) => {
  await page.getByLabel('Period').selectOption('Last 7 days');
  const chart = page.getByRole('group', { name: 'Applications per day' });
  await expect(chart.getByRole('button')).toHaveCount(7);
  const today = chart.getByRole('button').last();
  await today.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  const bar = chart.getByRole('button', { name: /: 2 applications$/ });
  await expect(bar).toBeFocused();
  await expect(bar.locator('.chart-tip')).toBeVisible();
  await expect(today.locator('.chart-tip')).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(rows(page)).toHaveCount(3);
  await page.getByRole('button', { name: 'Show all dates' }).click();
  await expect(rows(page)).toHaveCount(4);
});

test('filled but not submitted: mark it, or remove it and undo', async ({ context, page }) => {
  await page.getByText('1 filled but not marked submitted.').getByRole('button', { name: 'Show it' }).click();
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Remove Engineer at Company 5' }).click();
  await expect(page.getByText('Removed Engineer at Company 5.')).toBeVisible();
  expect(await applicationRecord(context, RECORDS[4]?.url)).toBeUndefined();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('button', { name: 'Mark submitted Engineer at Company 5' }).click();
  await expect(tile(page, 'Applied')).toContainText('5');
  expect(await applicationRecord(context, RECORDS[4]?.url)).toMatchObject({ status: 'submitted' });
});

test('"Not submitted" on a wrong one, and a second page follows', async ({ context, extensionId, page }) => {
  const other = await context.newPage();
  await other.goto(`chrome-extension://${extensionId}/jobs.html`);
  await other.getByRole('link', { name: 'Applications' }).click();
  await expect(other.getByRole('link', { name: 'Applications' })).toHaveAttribute('aria-current', 'page');
  await expect(tile(other, 'Applied')).toContainText('4');
  await page.getByRole('button', { name: 'Not submitted Engineer at Company 1' }).click();
  await expect(page.getByText('Engineer at Company 1: back to filled, not submitted.')).toBeVisible();
  await expect(tile(other, 'Applied')).toContainText('30 today');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(tile(other, 'Applied')).toContainText('41 today');
});

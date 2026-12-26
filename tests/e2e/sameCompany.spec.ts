// 同一家公司投太多：30 天里同一家公司已经填过 / 交过 3 个，再打开它的岗位，浮层顶上列出来是哪几个；
// 交过的岗位再打开，浮层说哪天交的。
// 投递记录直接写进扩展的 IndexedDB，不真的点 3 次 Fill：Fill 记一条记录由 overlay.spec.ts 测，
// 确认页把记录标成已提交由 submitted.spec.ts 测，这里只测浮层怎么提醒。
import type { Page } from '@playwright/test';
import type { ApplicationRecord } from '@/utils/db';
import { expect, test } from './fixtures';
import { routeHarness, seedApplications, seedStorage } from './seed';

const job = (n: number) => `https://job-boards.greenhouse.io/acme/jobs/${n}`;
const TITLE = 'Robotics Software Engineer'; // harness 的每个岗位都是这个标题

const overlayOf = (page: Page) => page.getByRole('dialog', { name: 'Apply Autofill' });

/** 一条投递记录，和 Fill 在 harness 上记下的一样（id 就是 Greenhouse 岗位网址） */
function record(n: number, createdAt: number, submittedAt?: number): ApplicationRecord {
  return {
    id: job(n),
    url: job(n),
    company: 'Acme',
    companyKey: 'acme',
    title: TITLE,
    ats: 'greenhouse',
    resumeId: 'resume-default',
    createdAt,
    updatedAt: submittedAt ?? createdAt,
    filledFields: 13,
    unfilledLabels: [],
    llmAnswers: [],
    ...(submittedAt === undefined ? { status: 'filled' } : { status: 'submitted', submittedAt }),
  };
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

  // 还没有记录：不提醒。浮层这时去查同公司记录，扩展建好自己的库，下面才能往里写
  await openReady(page, 9);
  await expect(overlayOf(page).getByText(/other jobs at Acme/)).toHaveCount(0);

  // 先后填了 2、3、4，后来交了 2（只差几秒，都是今天）
  const now = Date.now();
  await seedApplications(context, [record(2, now - 4000, now - 1000), record(3, now - 3000), record(4, now - 2000)]);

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

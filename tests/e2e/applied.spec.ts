// 扩展没填过的投递，自己记一笔：popup 的 “I applied to this job”（认出页面上的岗位）、岗位页的 “Add application”；
// 点过 “Fill this page” 的别的网站，提交后整页跳到感谢页，自动标成 submitted。
// 点不了工具栏：popup.html 开在标签页里，chrome.tabs.query 换成返回岗位那个标签页。页面放在 api.anthropic.com 上（扩展本来就有权限）。
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { applicationRecord, routeHarness, seedStorage } from './seed';

const SITE = 'https://api.anthropic.com';
const JOB = `${SITE}/careers/7`;
const POSTING = '{"@type":"JobPosting","title":"Robot Engineer","hiringOrganization":{"name":"Acme"}}';
const FORM = `<title>Robot Engineer - Acme</title><script type="application/ld+json">${POSTING}</script>
  <form action="/careers/thanks"><label>First name <input name="first"></label><label>Last name <input name="last"></label>
  <label>Email <input name="email" type="email"></label><button>Submit application</button></form>`;

test.beforeEach(async ({ context }) => {
  await routeHarness(context);
  await context.route(`${SITE}/careers/**`, (route) => {
    const thanks = new URL(route.request().url()).pathname.endsWith('/thanks');
    return route.fulfill({ contentType: 'text/html', body: thanks ? '<title>Thanks</title><h1>Thank you for applying!</h1>' : FORM });
  });
  await seedStorage(context);
});

type Tab = { id?: number };
type Chrome = { tabs: { query(q: object): Promise<Tab[]> }; runtime: { sendMessage(m: unknown): Promise<unknown> } };

/** 打开 popup，当前标签页换成 job 那一个 */
async function openPopup(context: BrowserContext, extensionId: string, url: string): Promise<Page> {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.evaluate((target) => {
    const { chrome } = globalThis as unknown as { chrome: Chrome };
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = () => query({ url: target });
  }, url);
  return popup;
}

test('"I applied to this job" reads the page, I pick the source and save; Undo removes it', async ({ context, extensionId, page }) => {
  await page.goto(JOB);
  const popup = await openPopup(context, extensionId, JOB);
  const applied = popup.getByRole('button', { name: 'I applied to this job' });
  await applied.click();
  await expect(popup.getByLabel('Company')).toHaveValue('Acme');
  await expect(popup.getByLabel('Job title')).toHaveValue('Robot Engineer');
  const save = popup.getByRole('button', { name: 'Save' });
  await expect(save).toBeFocused(); // 都认出来了：按回车就行
  await popup.getByLabel('How you found it').selectOption('Friend referral');
  await save.click();
  await expect(popup.getByText(/^Recorded as submitted: Robot Engineer at Acme, /)).toBeVisible();
  expect(await applicationRecord(context, JOB)).toMatchObject({ status: 'submitted', source: 'friend', addedBy: 'me' });

  await popup.getByRole('button', { name: 'Undo' }).click();
  await expect(applied).toBeVisible();
  expect(await applicationRecord(context, JOB)).toBeUndefined();
});

test('Add application on the Applications page: no link needed; the same job is not added twice', async ({ context, extensionId, page }) => {
  await page.goto(`chrome-extension://${extensionId}/applications.html`);
  const add = async () => {
    await page.getByRole('button', { name: 'Add application' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add an application' });
    await expect(dialog.getByLabel('Company')).toBeFocused();
    await expect(dialog.getByLabel('Company')).toHaveValue('');
    await dialog.getByLabel('Company').fill('Globex');
    await dialog.getByLabel('Job title').fill('Data Engineer');
    await dialog.getByLabel('How you found it').selectOption('Recruiter or HR');
    await dialog.getByLabel('Date you applied').fill('2026-12-01');
    await dialog.getByLabel('Notes (optional)').fill('Emailed Kim');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
  };
  await add();
  await expect(page.getByText('Recorded as submitted: Data Engineer at Globex, Dec 1.')).toBeVisible();
  expect(await applicationRecord(context, 'no-link:globex/data engineer')).toMatchObject({ source: 'recruiter', notes: 'Emailed Kim', url: '' });
  await add();
  await expect(page.getByText('Already recorded: Data Engineer at Globex, submitted Dec 1.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
});

test('another site that goes to a thank-you page after Submit is recorded by itself', async ({ context, extensionId, page }) => {
  await page.goto(JOB);
  const popup = await openPopup(context, extensionId, JOB);
  const reply = await popup.evaluate(async (url) => {
    const { chrome } = globalThis as unknown as { chrome: Chrome };
    const [tab] = await chrome.tabs.query({ url });
    return chrome.runtime.sendMessage({ type: 'fillPage', tabId: tab?.id ?? -1 });
  }, JOB);
  expect(reply).toEqual({ ok: true, page: 'mounted' });
  await popup.close();
  await page.bringToFront();
  await expect(page.getByRole('dialog', { name: 'Apply Autofill' })).toBeVisible();
  await page.getByRole('button', { name: 'Submit application' }).click(); // 上面的假页面
  await expect(page.getByRole('heading', { name: 'Thank you for applying!' })).toBeVisible();
  await expect.poll(() => applicationRecord(context, JOB)).toMatchObject({ status: 'submitted', addedBy: 'submit', title: 'Robot Engineer', company: 'Acme' });
});

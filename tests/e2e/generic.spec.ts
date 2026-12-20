// Generic 兜底在真实 Chromium 里跑一遍：popup 的 “Fill this page” 发 fillPage → background 用
// scripting.executeScript 把 generic.content 注进标签页 → 浮层出来 → 点 Fill → 记投递记录。
// Playwright 点不了浏览器工具栏，拿不到 activeTab；所以申请页放在扩展本来就有权限、又不是 ATS 的
// api.anthropic.com 上（context.route 换成 fixtures/generic/ 里的真实页面，不访问外网），
// fillPage 由扩展自己的页面（popup.html，开在另一个标签页里）发出，和 popup 走同一条消息。
// Breezy 的页面去掉了脚本，上传简历后没有任何东西显示文件名：只有 trustFileInput 才会算 “uploaded”。
import type { BrowserContext, Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { Reply } from '@/utils/messages';
import { expect, test } from './fixtures';
import { applicationRecord, seedStorage } from './seed';

const FIXTURE = fileURLToPath(new URL('../../fixtures/generic/breezy-lava.html', import.meta.url));
const APPLY_URL = 'https://api.anthropic.com/careers/breezy/apply';
const NO_FORM_URL = 'https://api.anthropic.com/careers/about';
const ATS_URL = 'https://job-boards.greenhouse.io/acme/jobs/1';

/** 页面发出的非 GET 请求（提交表单会是 POST）：一个都不能有 */
let writes: string[] = [];

test.beforeEach(async ({ context }) => {
  writes = [];
  await context.route(/^https?:\/\//, (route) => {
    const request = route.request();
    if (request.method() !== 'GET') writes.push(`${request.method()} ${request.url()}`);
    const url = new URL(request.url());
    if (url.href === APPLY_URL) return route.fulfill({ path: FIXTURE, contentType: 'text/html' });
    if (url.href === NO_FORM_URL) {
      return route.fulfill({ contentType: 'text/html', body: '<title>About us</title><h1>About us</h1><p>We build things.</p>' });
    }
    if (url.href === ATS_URL) return route.fulfill({ contentType: 'text/html', body: '<title>Job</title><p>Loading…</p>' });
    return route.abort(); // 页面引用的 CSS、图片、字体
  });
});

/** 从扩展自己的页面（popup.html）对 url 那个标签页发 fillPage，和 popup 里点 “Fill this page” 一样 */
async function fillPage(context: BrowserContext, extensionId: string, url: string): Promise<Reply> {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const reply = await popup.evaluate(async (target) => {
    type Tab = { id?: number };
    type Chrome = {
      tabs: { query(q: { url: string }): Promise<Tab[]> };
      runtime: { sendMessage(m: unknown): Promise<unknown> };
    };
    const { chrome } = globalThis as unknown as { chrome: Chrome };
    const [tab] = await chrome.tabs.query({ url: target });
    return chrome.runtime.sendMessage({ type: 'fillPage', tabId: tab?.id ?? -1 });
  }, url);
  await popup.close();
  return reply as Reply;
}

const overlayHosts = (page: Page) => page.locator('apply-autofill');

test('"Fill this page" puts the panel on a site without an adapter, and Fill fills it without submitting', async ({
  context,
  extensionId,
  page,
}) => {
  await seedStorage(context);
  await page.goto(APPLY_URL);
  await expect(overlayHosts(page)).toHaveCount(0); // 不是认得的 ATS：不自动挂

  expect(await fillPage(context, extensionId, APPLY_URL)).toEqual({ ok: true, page: 'mounted' });
  await page.bringToFront();
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Software Engineer');

  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  const status = panel.getByRole('status').first(); // 第一个是 Fill 的结果；Review 有自己的 status
  await expect(status).toHaveText(/^Filled \d+ · already had a value 0 · not filled \d+$/, { timeout: 30_000 });

  await expect(page.locator('input[name=cName]')).toHaveValue('Ada Lovelace');
  await expect(page.locator('input[name=cEmail]')).toHaveValue('ada@example.com');
  await expect(page.locator('input[name=cPhoneNumber]')).toHaveValue('+1 415 555 0100');
  // Yes / No 两个勾选框的工作许可题：只勾 Yes
  const authorized = page.locator('input[name=section_1783378847273_question_1]');
  await expect(authorized.nth(0)).toBeChecked();
  await expect(authorized.nth(1)).not.toBeChecked();
  // 同意收短信、规则不认识的题：不动
  await expect(page.locator('input[name=smsConsent]')).not.toBeChecked();
  await expect(page.locator('input[name=section_1783378847273_question_2]').nth(0)).not.toBeChecked();
  // 简历传进了文件框（页面没有脚本，不会显示文件名）
  const resume = await page.locator('input[name=cResume]').evaluate((input: HTMLInputElement) => input.files?.[0]?.name);
  expect(resume).toBe('Ada_Lovelace_Resume.pdf');
  await expect(panel.getByText('Resume uploaded: Ada_Lovelace_Resume.pdf')).toBeVisible();

  expect(writes).toEqual([]);
  // 投递记录：这个网站是我点过 “Fill this page” 的，background 收下
  await expect
    .poll(() => applicationRecord(context, 'https://api.anthropic.com/careers/breezy'))
    .toMatchObject({ ats: 'generic', title: 'Software Engineer', company: 'api.anthropic.com', status: 'filled' });
});

test('clicking "Fill this page" again replaces the panel instead of adding a second one', async ({
  context,
  extensionId,
  page,
}) => {
  await seedStorage(context);
  await page.goto(APPLY_URL);
  expect(await fillPage(context, extensionId, APPLY_URL)).toEqual({ ok: true, page: 'mounted' });
  await expect(overlayHosts(page)).toHaveCount(1);
  expect(await fillPage(context, extensionId, APPLY_URL)).toEqual({ ok: true, page: 'mounted' });
  await expect(overlayHosts(page)).toHaveCount(1);
  await page.bringToFront();
  await expect(page.getByRole('dialog', { name: 'Apply Autofill' })).toBeVisible();
});

test('a page without a form gets no panel; a supported ATS is left to its own content script', async ({
  context,
  extensionId,
  page,
}) => {
  await page.goto(NO_FORM_URL);
  expect(await fillPage(context, extensionId, NO_FORM_URL)).toEqual({ ok: true, page: 'no-form' });
  await expect(overlayHosts(page)).toHaveCount(0);

  await page.goto(ATS_URL);
  expect(await fillPage(context, extensionId, ATS_URL)).toEqual({ ok: true, page: 'supported' });
  await expect(overlayHosts(page)).toHaveCount(0); // 这个假页面没有申请表，Greenhouse 的浮层也不挂
});

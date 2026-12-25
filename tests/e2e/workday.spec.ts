// Workday 在真实 Chromium 里跑一遍：fixtures/workday/ 的 My Information 挂在真的 Adobe 申请网址上（context.route 应答，不访问外网），
// 扩展的 content script 认出 Workday、挂浮层；点 Fill 填文本框。然后像 Workday 那样不换网址、把这一步换成 My Experience：
// 浮层重新挂上，这一页上点过 Fill 的，新的一步自动再填（简历、LinkedIn）。Next 一次都没被点过。
// fixture 里没有页面自己的脚本：下拉框点了不会展开（引擎报 "the list did not open"），上传简历后由测试模仿 Workday 显示文件名。
import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { applicationRecord, seedStorage } from './seed';

const JOB = 'https://adobe.wd5.myworkdayjobs.com/en-US/external_experienced/job/San-Jose/XMLNAME-2027-University-Graduate---Software-Engineer_R172083';
const APPLY = `${JOB}/apply/applyManually`;
const KEY = 'https://adobe.wd5.myworkdayjobs.com/external_experienced/job/XMLNAME-2027-University-Graduate---Software-Engineer_R172083';

const fixture = (name: string) => readFileSync(`fixtures/workday/${name}.html`, 'utf8');

async function routeWorkday(context: BrowserContext): Promise<void> {
  const html = fixture('adobe-my-information');
  // 只拦网页请求：chrome-extension:// 的请求（浮层的 CSS）要放行。Workday 的样式和图片都在 CDN 上，一律拦掉
  await context.route(/^https?:\/\//, (route) => {
    const url = new URL(route.request().url());
    if (url.href === APPLY) return route.fulfill({ contentType: 'text/html', body: html });
    return route.abort();
  });
}

/** 数 Next / Back 被点了几次（页面上的 pageFooterNextButton） */
async function countFooterClicks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { footerClicks: number };
    w.footerClicks = 0;
    document.addEventListener(
      'click',
      (event) => {
        if (event.target instanceof Element && event.target.closest('[data-automation-id^="pageFooter"]')) w.footerClicks++;
      },
      true,
    );
  });
}

/**
 * 像 Workday 那样换到 My Experience：网址不变，这一步的容器换掉，进度条上的当前步骤改名。
 * 简历框模仿 Workday：选了文件就在旁边显示文件名
 */
async function goToMyExperience(page: Page): Promise<void> {
  await page.evaluate((nextHtml) => {
    const next = new DOMParser().parseFromString(nextHtml, 'text/html');
    const incoming = next.querySelector('[data-automation-id="applyFlowMyExpPage"]');
    const current = document.querySelector('[data-automation-id="applyFlowMyInfoPage"]');
    if (!incoming || !current) throw new Error('step containers not found');
    current.replaceWith(document.importNode(incoming, true));
    const labels = document.querySelectorAll('[data-automation-id="progressBarActiveStep"] label');
    const last = labels[labels.length - 1];
    if (last) last.textContent = 'My Experience';
    const input = document.querySelector<HTMLInputElement>('[data-automation-id="file-upload-input-ref"]');
    input?.addEventListener('change', () => {
      const name = document.createElement('div');
      name.setAttribute('data-automation-id', 'file-upload-item-name');
      name.textContent = input.files?.[0]?.name ?? '';
      input.after(name);
    });
  }, fixture('adobe-my-experience'));
}

const value = (page: Page, id: string) => page.locator(`[id="${id}"]`).inputValue();

test.beforeEach(async ({ context }) => {
  await routeWorkday(context);
  await seedStorage(context);
});

test('Workday: Fill fills My Information; the next step is filled on its own; Next is never clicked', async ({ context, page }) => {
  await page.goto(APPLY);
  await countFooterClicks(page);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('2027 University Graduate - Software Engineer at Adobe');

  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  const status = panel.getByRole('status').first();
  await expect(status).toHaveText(/^Filled \d+ · already had a value \d+ · not filled \d+$/, { timeout: 30_000 });
  expect(await value(page, 'name--legalName--firstName')).toBe('Ada');
  expect(await value(page, 'name--legalName--lastName')).toBe('Lovelace');
  expect(await value(page, 'emailAddress--emailAddress')).toBe('ada@example.com');
  expect(await value(page, 'address--city')).toBe('San Francisco');
  expect(await value(page, 'address--postalCode')).toBe('94110');
  expect(await value(page, 'phoneNumber--phoneNumber')).toBe('415 555 0100'); // 国家区号 +1 是单独一栏
  // 简历框在 My Experience 那一步，这一步没有不提
  await expect(panel.getByText('No resume upload box found on this page.')).toHaveCount(0);
  // 下拉框（这里没有页面脚本，点了不展开）报原因，不假装填上了；Workday 已经选好的电话国家代码不动
  await expect(panel.getByRole('button', { name: /^State.*the list did not open/ })).toBeVisible();
  expect(await page.locator('[data-automation-id="formField-countryPhoneCode"] [data-automation-id="selectedItem"]').count()).toBe(1);
  expect((await applicationRecord(context, KEY))?.company).toBe('Adobe');

  await goToMyExperience(page);
  // 自动再填：简历传上了，LinkedIn 填上了
  await expect.poll(() => value(page, 'socialNetworkAccounts--linkedInAccount'), { timeout: 30_000 }).toBe('https://www.linkedin.com/in/ada');
  await expect(panel).toBeVisible();
  await expect(panel.getByText(/^Resume uploaded: Ada_Lovelace_Resume\.pdf/)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { footerClicks: number }).footerClicks)).toBe(0);
});

test('Workday: without a Fill on this job, the next step only gets the panel', async ({ page }) => {
  const changed = page.waitForEvent('console', (msg) => msg.text().startsWith('[autofill] step changed'));
  await page.goto(APPLY);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel).toBeVisible();

  await goToMyExperience(page);
  expect((await changed).text()).toContain('fill again: no');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Fill', exact: true })).toBeEnabled();
  await page.waitForTimeout(2000); // 自动填会在 0.8 秒后开始：多等一会儿确认它没开始
  expect(await value(page, 'socialNetworkAccounts--linkedInAccount')).toBe('');
  await expect(panel.getByRole('status').first()).not.toHaveText(/^Filled/);
});

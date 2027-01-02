// Workday 在真实 Chromium 里跑一遍：fixtures/workday/ 的 My Information 挂在真的 Adobe 申请网址上（context.route 应答，不访问外网），
// 扩展的 content script 认出 Workday、挂浮层；点 Fill 填文本框。然后像 Workday 那样不换网址、把这一步换成 My Experience：
// 浮层重新挂上，这一页上点过 Fill 的，新的一步自动再填（简历、LinkedIn）。Next 一次都没被点过。
// fixture 里没有页面自己的脚本：下拉框点了不会展开（引擎报 "the list did not open"），上传简历后由测试模仿 Workday 显示文件名。
import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { applicationRecord, backgroundWorker, PROFILE, savedPages, seedStorage, setSettings } from './seed';

const JOB = 'https://adobe.wd5.myworkdayjobs.com/en-US/external_experienced/job/San-Jose/XMLNAME-2027-University-Graduate---Software-Engineer_R172083';
const APPLY = `${JOB}/apply/applyManually`;
const KEY = 'https://adobe.wd5.myworkdayjobs.com/external_experienced/job/XMLNAME-2027-University-Graduate---Software-Engineer_R172083';

const fixture = (name: string) => readFileSync(`fixtures/workday/${name}.html`, 'utf8');

/** 投过以后的岗位页：真实页面上的原话，DOM 没有样本，只当文字加进去 */
const appliedPage = () => fixture('adobe-jd').replace(/<body[^>]*>/, '$&<p>You applied for this job on December 30, 2026.</p>');

async function routeWorkday(context: BrowserContext): Promise<void> {
  const html = fixture('adobe-my-information');
  // 只拦网页请求：chrome-extension:// 的请求（浮层的 CSS）要放行。Workday 的样式和图片都在 CDN 上，一律拦掉
  await context.route(/^https?:\/\//, (route) => {
    const url = new URL(route.request().url());
    if (url.href === APPLY) return route.fulfill({ contentType: 'text/html', body: html });
    if (url.href === JOB) return route.fulfill({ contentType: 'text/html', body: appliedPage() });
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

/** 换掉 storage 里的 profile（页面打开之前调：浮层挂上时就读好了） */
async function setProfile(context: BrowserContext, profile: Record<string, unknown>): Promise<void> {
  const worker = await backgroundWorker(context);
  await worker.evaluate((data) => {
    type StorageLocal = { set(items: Record<string, unknown>): Promise<void> };
    const { chrome } = globalThis as unknown as { chrome: { storage: { local: StorageLocal } } };
    return chrome.storage.local.set({ profile: data });
  }, profile);
}

/**
 * 页面自己的脚本（模仿 Workday）：点 Work Experience 的 Add Another，照第一块（还没填的样子）在后面加一块，改序号和 id。
 * 返回之后 window.addClicks 是点了几次
 */
async function fakeWorkExperienceAdd(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { addClicks: number };
    w.addClicks = 0;
    const section = document.querySelector('[role="group"][aria-labelledby="Work-Experience-section"]');
    const first = section?.querySelector('[role="group"][aria-labelledby$="-panel"]');
    if (!section || !first) throw new Error('no Work Experience block');
    const template = first.cloneNode(true) as Element;
    section.querySelector('[data-automation-id="add-button"]')?.addEventListener('click', () => {
      w.addClicks++;
      const blocks = section.querySelectorAll('[role="group"][aria-labelledby$="-panel"]');
      const n = blocks.length + 1;
      const copy = template.cloneNode(true) as Element;
      copy.setAttribute('aria-labelledby', `Work-Experience-${n}-panel`);
      const heading = copy.querySelector('#Work-Experience-1-panel');
      if (heading) {
        heading.id = `Work-Experience-${n}-panel`;
        heading.textContent = `Work Experience ${n}`;
      }
      const renumber = (v: string) => v.replace(/^workExperience-\d+--/, `workExperience-${100 + n}--`);
      for (const el of copy.querySelectorAll('[id]')) el.id = renumber(el.id);
      for (const el of copy.querySelectorAll('[for]')) el.setAttribute('for', renumber(el.getAttribute('for') ?? ''));
      blocks[blocks.length - 1]?.after(copy);
    });
  });
}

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
  // 投递记录按步分开存：My Experience 没把 My Information 的结果盖掉
  await expect
    .poll(async () => ((await applicationRecord(context, KEY))?.steps as { step: string }[] | undefined)?.map((s) => s.step))
    .toEqual(['My Information', 'My Experience']);
  expect((await applicationRecord(context, KEY))?.unfilledLabels).toContain('My Information: State');
});

test('Workday: the page is saved with its problems after Fill, and again when I press Next myself', async ({ context, page }) => {
  await setSettings(context, { savePages: true });
  await page.goto(APPLY);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(panel.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 });
  await expect.poll(async () => (await savedPages(context)).map((p) => p.trigger)).toEqual(['fill']);
  const [filled] = await savedPages(context);
  expect(filled).toMatchObject({ ats: 'workday', company: 'Adobe', step: 'My Information', job: KEY });
  // 下拉框没展开（fixture 里没有页面脚本）：算“写的时候出错”，导出时排在前面
  const state = filled?.problems.find((p) => p.label === 'State');
  expect(state).toMatchObject({ kind: 'failed' });
  expect(state?.reason).toContain('the list did not open');

  await countFooterClicks(page);
  await page.locator('[data-automation-id="pageFooterNextButton"]').click();
  await expect.poll(async () => (await savedPages(context)).map((p) => p.trigger)).toEqual(['fill', 'advance']);
  expect((await savedPages(context))[1]).toMatchObject({ step: 'My Information', problems: [] });
  expect(await page.evaluate(() => (window as unknown as { footerClicks: number }).footerClicks)).toBe(1); // 只有我点的那一下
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

test('Workday My Experience: Fill clicks Add for my second job and fills both blocks, month / year boxes too; never Next', async ({ context, page }) => {
  await setProfile(context, {
    ...PROFILE,
    experience: [
      { company: 'Difference Engines', title: 'Software Engineer', location: 'London', start: '2025-10', end: '', current: true, bullets: ['Built the mill'] },
      { company: 'Analytical Engines', title: 'Software Engineer Intern', location: '', start: '2025-06', end: '2025-09', current: false, bullets: [] },
    ],
  });
  const changed = page.waitForEvent('console', (msg) => msg.text().startsWith('[autofill] step changed'));
  await page.goto(APPLY);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel).toBeVisible();
  await goToMyExperience(page);
  await changed;
  await countFooterClicks(page);
  await fakeWorkExperienceAdd(page);

  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(panel.getByRole('status').first()).toHaveText(/^Filled \d+/, { timeout: 30_000 });
  expect(await page.evaluate(() => (window as unknown as { addClicks: number }).addClicks)).toBe(1);
  await expect(panel.getByText('Work Experience: added 1 block from your profile')).toBeVisible();
  expect(await value(page, 'workExperience-5--companyName')).toBe('Difference Engines');
  expect(await value(page, 'workExperience-5--roleDescription')).toBe('Built the mill');
  expect(await value(page, 'workExperience-5--startDate-dateSectionMonth-input')).toBe('10');
  expect(await value(page, 'workExperience-5--startDate-dateSectionYear-input')).toBe('2025');
  expect(await value(page, 'workExperience-102--companyName')).toBe('Analytical Engines');
  expect(await value(page, 'workExperience-102--jobTitle')).toBe('Software Engineer Intern');
  expect(await value(page, 'workExperience-102--endDate-dateSectionMonth-input')).toBe('9');
  expect(await value(page, 'workExperience-102--endDate-dateSectionYear-input')).toBe('2025');
  expect(await page.evaluate(() => (window as unknown as { footerClicks: number }).footerClicks)).toBe(0);
});

test('Workday: after my Submit it goes back to the job page, and the application is marked submitted', async ({ context, page }) => {
  await page.goto(APPLY);
  const overlay = page.getByRole('dialog', { name: 'Apply Autofill' });
  await overlay.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect.poll(async () => (await applicationRecord(context, KEY))?.status).toBe('filled');
  // 模仿 Review 那一步：按钮写着 Submit，点了站内跳回岗位页
  await page.evaluate((job) => {
    const button = document.querySelector<HTMLElement>('[data-automation-id="pageFooterNextButton"]');
    if (!button) throw new Error('no footer button');
    button.textContent = 'Submit';
    button.addEventListener('click', () => {
      history.pushState({}, '', job);
      document.body.innerHTML = '<h2>Engineer</h2><p>You applied for this job on December 30, 2026.</p><button>View Application</button>';
    });
  }, JOB);
  const before = Date.now();
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect.poll(async () => (await applicationRecord(context, KEY))?.status).toBe('submitted');
  expect((await applicationRecord(context, KEY))?.submittedAt).toBeGreaterThanOrEqual(before); // 刚点的：记现在，不用页面上的日期
});

test('Workday: a submission that was missed is marked when I open the job page later, with the date on the page', async ({ context, page }) => {
  await page.goto(APPLY);
  const overlay = page.getByRole('dialog', { name: 'Apply Autofill' });
  await overlay.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect.poll(async () => (await applicationRecord(context, KEY))?.status).toBe('filled');
  await page.goto(JOB);
  await expect.poll(async () => (await applicationRecord(context, KEY))?.status).toBe('submitted');
  expect((await applicationRecord(context, KEY))?.submittedAt).toBe(new Date('2026-12-30T12:00:00').getTime());
});

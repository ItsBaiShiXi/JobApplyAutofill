// 浮层和整个 Fill 流程在真实 Chromium 里跑一遍：扩展的 content script 挂在 job-boards.greenhouse.io 上
// （用 context.route 换成本地的 harness/apply.html，不访问外网），profile 和简历直接写进扩展的 storage。
// 断言：React state 真的更新、第二遍才出现的题也填了、薪资题没动、必填的确认题自动同意了、仲裁题等我在浮层里点、
// 短信订阅留给我、从来没提交、投递记录写进了扩展的 IndexedDB。
import type { BrowserContext, Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, openOptions, section, test } from './fixtures';
import { applicationRecord, backgroundWorker, JOB_URL, savedProfile, seedStorage } from './seed';

const HARNESS_DIR = fileURLToPath(new URL('../../.output/e2e-harness', import.meta.url));

async function reactState(page: Page): Promise<Record<string, unknown>> {
  return JSON.parse((await page.locator('#state').textContent()) ?? '{}') as Record<string, unknown>;
}

test.beforeEach(async ({ context }) => {
  if (!existsSync(join(HARNESS_DIR, 'apply.html'))) {
    throw new Error('Harness is not built: run "npm run e2e" (it builds tests/e2e/harness first)');
  }
  // 只拦网页请求：chrome-extension:// 的请求（浮层的 CSS）要放行
  await context.route(/^https?:\/\//, (route) => {
    const url = new URL(route.request().url());
    if (url.host !== 'job-boards.greenhouse.io') return route.abort();
    if (url.pathname === '/acme/jobs/1') return route.fulfill({ path: join(HARNESS_DIR, 'apply.html') });
    return route.fulfill({ path: join(HARNESS_DIR, url.pathname) });
  });
});

test('Fill fills the form, agrees to the required acknowledgment, leaves salary, arbitration and opt-ins alone, never submits, and records the application', async ({
  context,
  page,
}) => {
  await seedStorage(context);
  await page.goto(JOB_URL);

  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Robotics Software Engineer at Acme');
  // 按标题挑了 robotics 那份简历，并说明理由
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');
  await expect(panel.getByText('Matched: robotics')).toBeVisible();

  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  const status = panel.getByRole('status').first(); // 第一个是 Fill 的结果；Review 有自己的 status
  await expect(status).toHaveText(/^Filled \d+ · already had a value 0 · not filled 6$/, { timeout: 30_000 });

  expect(await reactState(page)).toEqual({
    first_name: 'Ada',
    last_name: 'Lovelace',
    email: 'ada@example.com',
    phone: '+1 415 555 0100',
    'candidate-location': 'San Francisco, California, United States',
    resume: 'Ada_Lovelace_Robotics.pdf',
    question_1: 'https://www.linkedin.com/in/ada',
    question_2: 'Yes',
    question_3: 'No',
    question_5: true, // 必填的“我已阅读并同意 AI 使用政策”：设置里默认开着自动同意
    gender: 'Female',
    hispanic_ethnicity: 'No',
    race: 'Asian', // 选了 Hispanic = No 之后才出现，第二遍填上
  });
  await expect(panel.getByText('Resume uploaded: Ada_Lovelace_Robotics.pdf')).toBeVisible();

  // 没填的题列出来（仲裁题不在这里，单独一块），点一下滚过去并聚焦
  const notFilled = panel.locator('section').filter({ has: page.getByRole('heading', { name: 'Not filled (5)' }) });
  await expect(notFilled.getByRole('button')).toHaveText([
    /What are your salary expectations\?.*salary: fill in yourself/,
    /Why do you want to work at Acme\?.*required.*no answer in profile/,
    /Which office would you prefer\?.*no answer in profile/,
    /Have you ever been convicted of a felony\?.*sensitive: no rule for this wording/,
    /I agree to receive text messages about my application.*your choice: answer yourself/,
  ]);
  // 自动同意的题单独列出来让我核对
  const agreed = panel.locator('section').filter({ has: page.getByRole('heading', { name: 'Agreed: check them (1)' }) });
  await expect(agreed.getByRole('button')).toHaveText([/I have read and agree to the AI usage policy/]);
  // 仲裁题：列出来、说明后果，等我点“同意”
  const arbitration = panel.locator('section').filter({ has: page.getByRole('heading', { name: 'Arbitration agreements (1)' }) });
  await expect(arbitration.getByRole('button', { name: 'Agreement to Arbitrate' })).toBeVisible();
  await expect(arbitration).toContainText('disputes go to private arbitration instead of a court');
  await expect(arbitration.getByRole('button', { name: 'Agree to this arbitration agreement' })).toBeVisible();
  // 剩下的题要问 Claude：还没存 API key，Review 说明原因、指向设置页（不花钱）。等它读完下拉框再点别的
  const review = panel.locator('section').filter({ has: page.getByRole('heading', { name: 'Answers from Claude' }) });
  await expect(review.getByRole('status')).toHaveText('No Claude API key yet: add one on the Settings page.', {
    timeout: 15_000,
  });
  await expect(review.getByRole('button', { name: 'Open Settings' })).toBeVisible();
  await notFilled.getByRole('button', { name: /salary expectations/ }).click();
  await expect(page.locator('#question_4')).toBeFocused();
  // 敏感题填了也要列出来让我核对
  const sensitive = panel.locator('section').filter({ has: page.getByRole('heading', { name: /^Sensitive answers/ }) });
  await expect(sensitive).toContainText('Are you legally authorized to work in the United States?');
  await expect(sensitive).toContainText('Please identify your race');

  const record = await applicationRecord(context);
  expect(record).toMatchObject({
    id: JOB_URL,
    url: JOB_URL,
    company: 'Acme',
    title: 'Robotics Software Engineer',
    ats: 'greenhouse',
    resumeId: 'resume-robotics',
    unfilledLabels: [
      'What are your salary expectations?',
      'Why do you want to work at Acme?',
      'Which office would you prefer?',
      'Have you ever been convicted of a felony?',
      'Agreement to Arbitrate',
      'I agree to receive text messages about my application',
    ],
    status: 'filled',
  });
  expect(record?.filledFields).toBe(13);
  expect((await reactState(page)).question_9).toBeUndefined();

  // 我点了“同意”：仲裁题选上唯一的同意选项（写进 React state），挪到 Agreed 列表，记录跟着更新
  await arbitration.getByRole('button', { name: 'Agree to this arbitration agreement' }).click();
  await expect(status).toHaveText('Filled 14 · already had a value 0 · not filled 5');
  await expect(arbitration).toBeHidden();
  await expect(panel.getByRole('button', { name: 'Fill again' })).toBeFocused();
  const agreedNow = panel.locator('section').filter({ has: page.getByRole('heading', { name: 'Agreed: check them (2)' }) });
  await expect(agreedNow.getByRole('button')).toHaveText([/I have read and agree to the AI usage policy/, /Agreement to Arbitrate/]);
  expect((await reactState(page)).question_9).toBe('I understand and agree to the terms of the Agreement to Arbitrate set forth above.');
  await expect.poll(async () => (await applicationRecord(context))?.filledFields).toBe(14);
  expect((await applicationRecord(context))?.unfilledLabels).not.toContain('Agreement to Arbitrate');

  // 再点一次：都已经有值，不重复上传，记录还是同一条
  await panel.getByRole('button', { name: 'Fill again' }).click();
  await expect(status).toHaveText('Filled 0 · already had a value 14 · not filled 5', { timeout: 30_000 });
  await expect(panel.getByText('Resume already attached: Ada_Lovelace_Robotics.pdf')).toBeVisible();
  expect((await applicationRecord(context))?.createdAt).toBe(record?.createdAt);

  const state = await reactState(page);
  expect(state.submitted).toBeUndefined();
  expect(state.question_4).toBeUndefined();
  expect(state.question_10).toBeUndefined(); // 短信订阅：留给我
});

test('with automatic agreement off in Settings, Fill leaves the required acknowledgment for me', async ({
  context,
  page,
}) => {
  await seedStorage(context);
  const worker = await backgroundWorker(context);
  await worker.evaluate(() => {
    type StorageLocal = { set(items: Record<string, unknown>): Promise<void> };
    const { chrome } = globalThis as unknown as { chrome: { storage: { local: StorageLocal } } };
    return chrome.storage.local.set({ autoAgree: false });
  });
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');
  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(panel.getByRole('status').first()).toHaveText(/^Filled \d+ · already had a value 0 · not filled 7$/, {
    timeout: 30_000,
  });
  const notFilled = panel.locator('section').filter({ has: page.getByRole('heading', { name: 'Not filled (6)' }) });
  await expect(notFilled.getByRole('button', { name: /AI usage policy/ })).toContainText(
    'needs your confirmation (automatic agreement is off in Settings)',
  );
  await expect(panel.getByRole('heading', { name: /^Agreed/ })).toHaveCount(0);
  // 仲裁题照样单独列出来等我点
  await expect(panel.getByRole('heading', { name: 'Arbitration agreements (1)' })).toBeVisible();
  const state = await reactState(page);
  expect(state.question_5).toBeUndefined();
  expect(state.question_9).toBeUndefined();
});

test('debug highlight outlines every field with its state', async ({ context, page }) => {
  await seedStorage(context);
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');

  // Fill 之前：只标出认出来的题，title 里写着匹配到的 profile key
  await panel.getByLabel('Highlight fields').check();
  await expect(page.locator('#first_name')).toHaveAttribute('data-autofill-state', 'found');
  await expect(page.locator('#first_name')).toHaveAttribute('title', /personal\.firstName/);

  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(panel.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 });
  await expect(page.locator('#first_name')).toHaveAttribute('data-autofill-state', 'filled');
  await expect(page.locator('#question_4')).toHaveAttribute('data-autofill-state', 'unfilled');
  await expect(page.locator('[role=group][aria-labelledby="upload-label-resume"]')).toHaveAttribute(
    'data-autofill-state',
    'filled',
  );

  await panel.getByLabel('Highlight fields').uncheck();
  await expect(page.locator('[data-autofill-state]')).toHaveCount(0);
  await expect(page.locator('#first_name')).not.toHaveAttribute('title');
});

test('without a profile, Fill is disabled and the panel links to Settings', async ({ context, page, extensionId }) => {
  await seedStorage(context, false);
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel.getByText('No profile yet')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Fill', exact: true })).toBeDisabled();

  const [options] = await Promise.all([
    context.waitForEvent('page'),
    panel.getByRole('button', { name: 'Open Settings' }).click(),
  ]);
  await expect(options).toHaveURL(`chrome-extension://${extensionId}/options.html`);
});

test('the page cannot press Fill or Agree for me', async ({ context, page }) => {
  await seedStorage(context);
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');

  // 页面脚本（main world）摸得到 open 的 Shadow DOM，但它的 click() 不是真实点击
  await page.evaluate(() => {
    const host = document.querySelector('apply-autofill');
    const fill = [...(host?.shadowRoot?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Fill');
    if (!fill) throw new Error('Fill button not found');
    fill.click();
  });
  await page.waitForTimeout(1000);
  expect(await reactState(page)).toEqual({});
  await expect(panel.getByRole('status').first()).toHaveText('');
  expect(await applicationRecord(context)).toBeUndefined();

  // 仲裁协议的“同意”也一样：页面点不了
  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  const agree = panel.getByRole('button', { name: 'Agree to this arbitration agreement' });
  await expect(agree).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => {
    const host = document.querySelector('apply-autofill');
    const button = [...(host?.shadowRoot?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.startsWith('Agree to'));
    if (!button) throw new Error('Agree button not found');
    button.click();
  });
  await page.waitForTimeout(1000);
  expect((await reactState(page)).question_9).toBeUndefined();
  await expect(agree).toBeVisible();
});

test('the panel opens by itself without taking focus; the launcher opens it with focus on Fill', async ({
  context,
  page,
}) => {
  await seedStorage(context);
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  // 样式真的进了 Shadow DOM：面板贴在右下角，不是 popover 默认的居中
  const box = await panel.boundingBox();
  const viewport = page.viewportSize();
  expect(box && viewport && Math.round(viewport.width - (box.x + box.width))).toBe(16);

  await panel.getByRole('button', { name: 'Close Autofill panel' }).click();
  await expect(panel).toBeHidden();
  await page.getByRole('button', { name: 'Autofill', exact: true }).click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Fill', exact: true })).toBeFocused();
});

test('inside a company site iframe the panel starts closed, with the button at the top of the iframe', async ({
  context,
  page,
}) => {
  await seedStorage(context);
  // 公司官网：上面一段介绍，下面是 Greenhouse 的 iframe，像真实的内嵌一样被撑得和表单一样高
  await context.route('https://careers.acme.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><body style="margin:0"><div style="height:200px">Join Acme</div>
        <iframe src="${JOB_URL}" style="display:block;width:800px;height:3000px;border:0"></iframe></body>`,
    }),
  );
  await page.goto('https://careers.acme.test/jobs/1');
  const frame = page.frameLocator('iframe');
  const launcher = frame.getByRole('button', { name: 'Autofill', exact: true });
  const panel = frame.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(launcher).toBeVisible();
  await expect(panel).toBeHidden();

  // 按钮在 iframe 的右上角，不在 3000px 之下的右下角
  const iframeBox = await page.locator('iframe').boundingBox();
  const offset = async (box: { x: number; y: number; width: number } | null) =>
    box && iframeBox ? [Math.round(box.y - iframeBox.y), Math.round(iframeBox.x + iframeBox.width - box.x - box.width)] : null;
  expect(await offset(await launcher.boundingBox())).toEqual([16, 16]);

  await launcher.click();
  await expect(panel).toBeVisible();
  // 第一次点开焦点就在 Fill 上（profile 在挂载时就读好了，Fill 不是禁用的）
  await expect(panel.getByRole('button', { name: 'Fill', exact: true })).toBeFocused();
  expect(await offset(await panel.boundingBox())).toEqual([16, 16]);
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');
});

test('navigating to another job inside the site starts over with a fresh panel', async ({ context, page }) => {
  await seedStorage(context);
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(panel.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 });

  // 站内跳转（不重新加载页面）：上一个岗位的结果不能留在新岗位上，记录也要记在新岗位名下
  await page.evaluate(() => history.pushState({}, '', '/acme/jobs/2'));
  await expect(panel.getByRole('button', { name: 'Fill', exact: true })).toBeVisible();
  await expect(panel.getByRole('status').first()).toHaveText('');
  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(panel.getByRole('status').first()).toHaveText(/^Filled 0 · already had a value 13/, { timeout: 30_000 });
  expect(await applicationRecord(context, 'https://job-boards.greenhouse.io/acme/jobs/2')).toMatchObject({
    filledFields: 13,
  });
  await expect(page.locator('apply-autofill')).toHaveCount(1);
});

test('if the page throws the overlay away (a React re-render), it comes back with its results', async ({
  context,
  page,
}) => {
  await seedStorage(context);
  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(panel.getByRole('status').first()).toHaveText(/^Filled 13/, { timeout: 30_000 });

  // 像 Greenhouse 页面水合失败后整页重新渲染：body 里不认识的元素都被清掉
  await page.evaluate(() => document.querySelector('apply-autofill')?.remove());
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('status').first()).toHaveText(/^Filled 13/);
  await expect(panel.getByRole('button', { name: 'Agree to this arbitration agreement' })).toBeVisible();

  // 我关掉的面板，挂回去之后也保持关着
  await panel.getByRole('button', { name: 'Close Autofill panel' }).click();
  await page.evaluate(() => document.querySelector('apply-autofill')?.remove());
  await expect(page.locator('apply-autofill')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Autofill', exact: true })).toBeVisible();
  await expect(panel).toBeHidden();
});

// ---------- Review：剩下的题问 Claude ----------

type ClaudeCall = { headers: Record<string, string>; body: { model: string; fallbacks?: string; output_config?: { format?: { type?: string } }; messages: { content: { text: string }[] }[] } };

/**
 * 假的 Claude API：在扩展的 background 里换掉 fetch，api.anthropic.com 的请求不出网，
 * 按官方的流式格式（SSE）回答：选择题选最后一个选项，文字题写一句话。请求记在 __claudeCalls 里。
 * 走的是真的 SDK：请求头、流式解析、结构化输出的解析都和真调用一样
 */
async function fakeClaude(context: BrowserContext): Promise<void> {
  const worker = await backgroundWorker(context);
  await worker.evaluate(() => {
    type Question = { id: string; options?: string[] };
    const g = globalThis as unknown as { fetch: typeof fetch; __claudeCalls: unknown[] };
    const realFetch = g.fetch.bind(globalThis);
    g.__claudeCalls = [];
    g.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (!request.url.startsWith('https://api.anthropic.com/')) return realFetch(input, init);
      const body = JSON.parse(await request.text()) as { model: string; messages: { content: { text: string }[] }[] };
      g.__claudeCalls.push({ headers: Object.fromEntries(request.headers), body });
      const blocks = body.messages[0]?.content ?? [];
      const last = blocks[blocks.length - 1]?.text ?? '';
      const questions = JSON.parse(/<questions>\n([\s\S]*)\n<\/questions>/.exec(last)?.[1] ?? '[]') as Question[];
      const answers = questions.map((q) => ({
        id: q.id,
        answer: q.options ? (q.options[q.options.length - 1] ?? '') : 'Because Acme builds robots that sort recycling.',
        needs_input: false,
        confidence: 'high',
        type: q.options ? 'other' : 'why_company',
      }));
      const events: [string, unknown][] = [
        [
          'message_start',
          {
            type: 'message_start',
            message: { id: 'msg_test', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } },
          },
        ],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: JSON.stringify({ answers }) } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 50 } }],
        ['message_stop', { type: 'message_stop' }],
      ];
      const sse = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': 'req_test' } });
    };
  });
}

async function claudeCalls(context: BrowserContext): Promise<ClaudeCall[]> {
  const worker = await backgroundWorker(context);
  return worker.evaluate(() => (globalThis as unknown as { __claudeCalls: ClaudeCall[] }).__claudeCalls);
}

test('Review: Claude drafts the rest, sensitive answers wait for my tick, Apply writes only what I ticked, nothing is submitted', async ({
  context,
  page,
  extensionId,
}) => {
  await seedStorage(context);
  const settings = await context.newPage();
  await openOptions(settings, extensionId);
  const api = section(settings, 'Claude API');
  await api.getByPlaceholder('sk-ant-…').fill('sk-ant-test-1234567890abcd');
  await api.getByRole('button', { name: 'Save key' }).click();
  await expect(api.getByText('sk-ant-…abcd')).toBeVisible();
  await settings.close();

  await page.goto(JOB_URL);
  const panel = page.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');
  await fakeClaude(context);
  await panel.getByRole('button', { name: 'Fill', exact: true }).click();

  const review = panel.locator('section').filter({ has: page.getByRole('heading', { name: 'Answers from Claude' }) });
  await expect(review.getByRole('status')).toHaveText('3 answers to check.', { timeout: 30_000 });
  const items = review.getByRole('group');
  await expect(items).toHaveCount(3);

  // 敏感题排第一、标出来、默认不勾
  const felony = items.nth(0);
  await expect(felony).toContainText('Have you ever been convicted of a felony?');
  await expect(felony).toContainText('sensitive: background check');
  await expect(felony.getByRole('radio', { name: 'No' })).toBeChecked();
  await expect(felony.getByRole('checkbox', { name: 'Use this answer' })).not.toBeChecked();
  // 普通题勾上了；下拉框的选项是打开页面上的 react-select 读出来的
  const why = review.getByRole('textbox', { name: 'Why do you want to work at Acme?' });
  await expect(why).toHaveValue('Because Acme builds robots that sort recycling.');
  await expect(review.getByRole('group', { name: /Which office/ }).getByRole('radio')).toHaveCount(3);
  await expect(review.getByRole('group', { name: /Which office/ }).getByRole('radio', { name: 'Remote' })).toBeChecked();
  await expect(review.getByRole('button', { name: 'Apply answers (2)' })).toBeEnabled();

  // 还没点 Apply：页面上什么都没写
  expect(await reactState(page)).not.toHaveProperty('question_6');

  await why.fill('I want to build robots that sort recycling.');
  await felony.getByRole('checkbox', { name: 'Use this answer' }).check();
  await review.getByRole('button', { name: 'Apply answers (3)' }).click();
  await expect(review.getByRole('status')).toHaveText('Wrote 3 of 3 answers to the page. Check them there before you submit.');
  await expect(panel.getByRole('status').first()).toHaveText(/^Filled \d+ \(3 from Claude\) · already had a value 0 · not filled 3$/);

  const state = await reactState(page);
  expect(state).toMatchObject({
    question_6: 'I want to build robots that sort recycling.',
    question_7: 'Remote',
    question_8: 'No',
  });
  expect(state.submitted).toBeUndefined();
  expect(state.question_4).toBeUndefined(); // 薪资
  expect(state.question_5).toBe(true); // 必填的确认题：自动同意，不问 Claude
  expect(state.question_9).toBeUndefined(); // 仲裁：等我点
  expect(state.question_10).toBeUndefined(); // 短信订阅：留给我

  // 高亮：Claude 答、我确认过的题是蓝色双线
  await panel.getByLabel('Highlight fields').check();
  await expect(page.locator('#question_6')).toHaveAttribute('data-autofill-state', 'answered');
  await expect(page.locator('#question_6')).toHaveAttribute('title', /answered by Claude, checked by you/);
  await expect(page.locator('#question_4')).toHaveAttribute('data-autofill-state', 'unfilled');

  // 两次调用：普通题带简历和 profile，敏感题只带固定事实；同意题和薪资题都没发出去
  const calls = await claudeCalls(context);
  expect(calls).toHaveLength(2);
  for (const call of calls) {
    // SDK 1.x（API 版本 2026-10-21）把 API key 放在 Authorization: Bearer 里
    expect(call.headers.authorization).toBe('Bearer sk-ant-test-1234567890abcd');
    expect(call.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(call.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
    expect(call.body).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', output_config: { format: { type: 'json_schema' } } });
    const text = call.body.messages.flatMap((m) => m.content.map((c) => c.text)).join('\n');
    expect(text).not.toContain('salary');
    expect(text).not.toContain('AI usage policy');
    expect(text).not.toContain('Arbitrate');
    expect(text).not.toContain('text messages');
  }
  const texts = calls.map((c) => c.body.messages[0]?.content.map((b) => b.text).join('\n') ?? '');
  const general = texts.find((text) => text.startsWith('<profile>')) ?? '';
  const sensitive = texts.find((text) => text.startsWith('<facts>')) ?? '';
  expect(general).toContain('Why do you want to work at Acme?');
  expect(general).toContain('"New York"');
  expect(general).not.toContain('felony');
  expect(sensitive).toContain('felony');
  expect(sensitive).not.toContain('Lovelace');
  expect(sensitive).not.toContain('ada@example.com');

  // 投递记录里有这三条答案，我改过的那条标着 edited
  const record = await applicationRecord(context);
  expect(record?.llmAnswers).toEqual([
    { question: 'Have you ever been convicted of a felony?', answer: 'No', type: 'sensitive', confidence: 0.9, edited: false },
    { question: 'Why do you want to work at Acme?', answer: 'I want to build robots that sort recycling.', type: 'why_company', confidence: 0.9, edited: true },
    { question: 'Which office would you prefer?', answer: 'Remote', type: 'other', confidence: 0.9, edited: false },
  ]);

  // 答案库：写进页面的答案存下来（有说明文字的题连说明一起存），和这家公司有关的（Why Acme）不存
  await expect(review.getByRole('group', { name: /Which office/ })).toContainText('Written to the page and saved for next time.');
  await expect(review.getByRole('group', { name: /Why do you want/ })).toContainText(
    'Written to the page. Not saved for next time: it is about this company or role.',
  );
  await expect.poll(async () => (await savedProfile(context))?.answers).toEqual({
    'which office would you prefer most teams sit in new york or oakland': 'Remote',
    'have you ever been convicted of a felony': 'No',
  });
  await expect(panel.getByText(/Answers not saved for next time/)).toHaveCount(0);

  // 下次打开同一个申请：存过的答案 Fill 直接填，只有 Why Acme 还要我看（敏感题不再问）
  await page.reload();
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-robotics');
  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(review.getByRole('status')).toHaveText('1 answer to check.', { timeout: 30_000 });
  await expect(review.getByRole('group')).toHaveCount(1);
  await expect(review.getByRole('textbox', { name: 'Why do you want to work at Acme?' })).toBeVisible();

  const saved = panel.locator('section').filter({ has: page.getByRole('heading', { name: 'From your saved answers (1)' }) });
  await expect(saved.getByRole('listitem')).toHaveCount(1);
  await expect(saved.getByRole('listitem')).toContainText('Which office would you prefer?');
  await expect(saved.getByRole('listitem')).toContainText('Remote');
  const sensitiveList = panel.locator('section').filter({ has: page.getByRole('heading', { name: /^Sensitive answers/ }) });
  await expect(sensitiveList).toContainText('Have you ever been convicted of a felony?');
  const again = await reactState(page);
  expect(again).toMatchObject({ question_7: 'Remote', question_8: 'No' });
  expect(again).not.toHaveProperty('question_6');
  expect(again.submitted).toBeUndefined();

  // Why Acme 上次问过：答案在缓存里，这次一次 API 调用都没有
  await expect(review.getByRole('textbox', { name: 'Why do you want to work at Acme?' })).toHaveValue(
    'Because Acme builds robots that sort recycling.',
  );
  expect(await claudeCalls(context)).toHaveLength(2);
});

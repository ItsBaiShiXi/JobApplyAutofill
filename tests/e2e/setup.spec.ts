// 第一次使用的向导，从头走到尾：传简历 → 读出来的填进表单 → 中途关掉再打开接着填 → 只能我自己答的题（不预选）
// → 存进 profile → 在练习页上 Fill。还有让 Claude 读简历（假的 API）。
import type { BrowserContext, Page } from '@playwright/test';
import { expect, openOptions, test } from './fixtures';
import { samplePdf } from './samplePdf';
import { allApplications } from './seed';

const RESUME = samplePdf([
  'Ada Lovelace',
  'San Francisco, CA 94110 | (415) 555-0100 | ada.lovelace@example.com | linkedin.com/in/adalovelace',
  'University of California, Berkeley, B.S. Computer Science, May 2026',
  'Analytical Engines, Software Engineer Intern, Jun 2025 - Sep 2025',
]);

async function openSetup(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html#setup`);
  await expect(page.getByRole('heading', { name: 'Set up Apply Autofill' })).toBeVisible();
  return page;
}

const uploadResume = (page: Page) =>
  page.getByLabel('Choose a PDF…').setInputFiles({ name: 'Ada_Lovelace.pdf', mimeType: 'application/pdf', buffer: RESUME });

const pick = (page: Page, question: string, answer: string) =>
  page.getByRole('radiogroup', { name: question }).getByRole('radio', { name: answer, exact: true }).check();

test('from a resume to a filled practice form, with a break in the middle', async ({ context, extensionId }, testInfo) => {
  let page = await openSetup(context, extensionId);
  await uploadResume(page);
  await expect(page.getByText(/^Saved Ada_Lovelace\.pdf\. Filled in: first name, last name, email, phone, city, state, ZIP code, LinkedIn\./)).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue('ada.lovelace@example.com');

  await page.getByRole('button', { name: 'Add a school' }).click();
  await page.getByRole('textbox', { name: 'School' }).fill('University of California, Berkeley');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('combobox', { name: 'Degree' })).toBeFocused(); // 没填全，不往下走
  await page.screenshot({ path: testInfo.outputPath('step1.png'), fullPage: true });

  // 关掉再打开：填的都在
  await page.close();
  page = await openSetup(context, extensionId);
  await expect(page.getByText('Using Ada_Lovelace.pdf')).toBeVisible();
  await page.getByRole('combobox', { name: 'Degree' }).fill('Bachelor of Science');
  await page.getByRole('textbox', { name: 'Major' }).fill('Computer Science');
  await page.getByLabel('Graduation (or expected)').fill('2026-05');
  await page.getByRole('button', { name: 'Next' }).click();

  const heading = page.getByRole('heading', { name: 'Questions only you can answer' });
  await expect(heading).toBeFocused();
  await expect(page.getByRole('listitem').filter({ hasText: 'Questions only you can answer' })).toHaveAttribute('aria-current', 'step');
  // 工作授权一个都不预选；不选不给存
  for (const question of ['Are you a U.S. citizen?', 'Are you authorized to work in the U.S.?', 'Do you need visa sponsorship now?']) {
    await expect(page.getByRole('radiogroup', { name: question }).getByRole('radio', { checked: true })).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.getByText('Choose Yes or No.')).toHaveCount(4);
  await expect(page.getByRole('radiogroup', { name: 'Are you a U.S. citizen?' }).getByRole('radio', { name: 'Yes' })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('step2.png'), fullPage: true });
  await pick(page, 'Are you a U.S. citizen?', 'No');
  await pick(page, 'Are you authorized to work in the U.S.?', 'Yes');
  await pick(page, 'Do you need visa sponsorship now?', 'No');
  await pick(page, 'Will you need visa sponsorship now or in the future?', 'Yes');
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.getByRole('heading', { name: 'Try it' })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('step3.png'), fullPage: true });

  const [practice] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Open the practice form' }).click()]);
  const panel = practice.getByRole('dialog', { name: 'Apply Autofill' });
  await expect(panel.getByLabel('Resume')).toHaveValue('resume-default');
  await panel.getByRole('button', { name: 'Fill', exact: true }).click();
  await expect(panel.getByRole('status').first()).toHaveText(/^Filled/, { timeout: 30_000 });
  await expect(practice.getByLabel('First name *')).toHaveValue('Ada');
  await expect(practice.getByLabel('School')).toHaveValue('University of California, Berkeley');
  await expect(practice.getByLabel(/legally authorized/)).toHaveValue('Yes');
  await expect(practice.getByLabel(/require visa sponsorship/)).toHaveValue('Yes');
  await expect(practice.getByLabel('Desired salary')).toHaveValue('');
  expect(await practice.getByLabel('Resume *').evaluate((el: HTMLInputElement) => el.files?.[0]?.name)).toBe('Ada_Lovelace.pdf');
  await panel.getByRole('button', { name: 'Apply answers (1)' }).click();
  await expect(practice.locator('#why')).toHaveValue(/^This is a sample draft\./);
  await practice.screenshot({ path: testInfo.outputPath('practice.png') });
  await practice.getByRole('button', { name: 'Submit application' }).click();
  await expect(practice.getByText(/nothing was sent/)).toBeVisible();
  expect(await allApplications(context)).toEqual([]);

  // Done：回到设置页，不再提示没填完
  await page.bringToFront();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('heading', { name: 'Apply Autofill — Settings' })).toBeVisible();
  await expect(page.getByText('Open the setup guide again')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('settings.png'), fullPage: true });
  await page.getByRole('link', { name: 'Open the setup guide again' }).click();
  await expect(page.getByRole('textbox', { name: 'First name', exact: true })).toHaveValue('Ada'); // 从存着的 profile 开始
});

test('Claude reads the resume when I ask it to, and what is not in the resume is dropped', async ({ context, extensionId }) => {
  const requests: { headers: Record<string, string>; body: string }[] = [];
  await context.route('https://api.anthropic.com/**', async (route) => {
    const request = route.request();
    requests.push({ headers: await request.allHeaders(), body: request.postData() ?? '' });
    const read = {
      firstName: 'Wrong', lastName: 'Lovelace', email: 'x@example.com', phone: '', city: '', state: '', zip: '', linkedin: '', github: '', portfolio: '',
      education: [{ school: 'University of California, Berkeley', degree: 'Bachelor of Science', major: 'Computer Science', start: '', end: '2026-05', gpa: '4.0' }],
      experience: [
        { company: 'Analytical Engines', title: 'Software Engineer Intern', location: '', start: '2025-06', end: '2025-09', current: false, bullets: [] },
        { company: 'Made Up Inc', title: 'CEO', location: '', start: '2020-01', end: '', current: true, bullets: [] },
      ],
      skills: [],
    };
    const events: [string, unknown][] = [
      ['message_start', { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: JSON.stringify(read) } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }],
      ['message_stop', { type: 'message_stop' }],
    ];
    await route.fulfill({
      headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' },
      body: events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join(''),
    });
  });

  const page = await openSetup(context, extensionId);
  await uploadResume(page);
  await page.getByText(/^Have a Claude API key\?/).click();
  await page.getByLabel('Claude API key', { exact: true }).fill('sk-ant-test-123');
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.getByText('Key saved.')).toBeVisible();
  expect(requests).toEqual([]); // 没点就不发
  await page.getByRole('button', { name: 'Read it with Claude' }).click();
  await expect(page.getByText('Filled in: education, experience. Check them below.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'First name', exact: true })).toHaveValue('Ada'); // 已经填了的不动
  await expect(page.getByRole('textbox', { name: 'Major' })).toHaveValue('Computer Science');
  await expect(page.getByRole('textbox', { name: 'GPA' })).toHaveValue('');
  await expect(page.getByRole('textbox', { name: 'Company' })).toHaveCount(1);
  expect(requests).toHaveLength(1);
  expect(requests[0]?.headers.authorization).toBe('Bearer sk-ant-test-123');
});

test('without a profile, Settings offers the guide, and so does the toolbar popup', async ({ context, extensionId }) => {
  const options = await context.newPage();
  await openOptions(options, extensionId);
  await options.getByRole('link', { name: 'Start setup' }).click();
  await expect(options.getByRole('heading', { name: 'Set up Apply Autofill' })).toBeVisible();
  await options.getByRole('textbox', { name: 'First name', exact: true }).fill('Ada');
  await options.getByRole('link', { name: 'Settings' }).click();
  await expect(options.getByRole('link', { name: 'Continue setup' })).toBeVisible();

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.getByRole('button', { name: 'Finish setup' })).toBeVisible();
});

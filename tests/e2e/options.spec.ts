import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, openOptions, section, test } from './fixtures';
import { samplePdf } from './samplePdf';

const VALID_PROFILE = {
  personal: {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    phone: '555-0100',
    location: { city: 'San Francisco', state: 'CA', country: 'United States' },
  },
  workAuth: { usCitizen: true, authorizedUS: true, needsSponsorshipNow: false, needsSponsorshipFuture: false },
};

/** Profile 下面的 Advanced：直接改 JSON */
async function openJson(page: Page) {
  const profile = section(page, 'Profile');
  await profile.getByText('Advanced: import, back up or edit as JSON').click();
  const json = profile.locator('details');
  return { profile, json, editor: profile.getByRole('textbox', { name: 'Profile JSON' }), save: profile.getByRole('button', { name: 'Save JSON' }) };
}

test('profile form: errors show after I leave a field or press Save; saving keeps my saved answers', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await openOptions(page, extensionId);
  const { profile, editor, save: saveJson } = await openJson(page);
  await editor.fill(JSON.stringify({ ...VALID_PROFILE, answers: { 'which office': 'New York' } }));
  await saveJson.click();

  // JSON 存了，表单跟着更新
  const first = profile.getByRole('textbox', { name: 'First name', exact: true });
  await expect(first).toHaveValue('Ada');
  await expect(profile.getByRole('radiogroup', { name: 'Are you a U.S. citizen?' }).getByRole('radio', { name: 'Yes' })).toBeChecked();

  await first.fill('');
  await expect(profile.getByText('First name is required.').first()).toBeHidden(); // 还在这一格：不说
  await first.blur();
  await expect(first).toHaveAccessibleDescription(/First name is required\./);
  await expect(first).toHaveAttribute('aria-invalid', 'true');
  await first.fill('Augusta');
  await expect(first).toHaveAttribute('aria-invalid', 'false');

  await profile.getByRole('button', { name: 'Add a job' }).click();
  await profile.getByRole('textbox', { name: 'Company' }).fill('Acme');
  const save = profile.getByRole('button', { name: 'Save profile' });
  await save.click();
  await expect(profile.getByText('Not saved: fix the fields marked in red.')).toBeVisible();
  const title = profile.getByRole('textbox', { name: 'Job title' });
  await expect(title).toBeFocused(); // 第一个有问题的
  await title.fill('Engineer');
  await profile.getByRole('textbox', { name: 'Start', exact: true }).fill('2025-06');
  await profile.getByRole('checkbox', { name: 'I work here now' }).check();
  await save.click();
  const bar = page.getByRole('form', { name: 'Profile' });
  await expect(bar.getByText('Saved.', { exact: true })).toBeVisible();
  await expect(bar.getByText('Saved profile', { exact: true })).toBeVisible();

  await page.reload();
  await expect(first).toHaveValue('Augusta');
  await openJson(page);
  await expect(editor).toHaveValue(/"title": "Engineer"/);
  await expect(editor).toHaveValue(/"which office": "New York"/); // 答案库没丢
});

test('profile JSON: the blank template cannot be saved; a valid profile can, and it persists', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openOptions(page, extensionId);
  const { json, editor, save } = await openJson(page);

  await expect(json.getByText('No profile saved yet')).toBeVisible();
  await json.getByRole('button', { name: 'Load template' }).click();
  await expect(json.getByText(/^workAuth\.usCitizen:/)).toBeVisible();
  await expect(save).toBeDisabled();

  await editor.fill(JSON.stringify(VALID_PROFILE));
  await expect(json.getByText('Valid. Click Save JSON to store it.')).toBeVisible();
  await save.click();
  await expect(json.getByText('Saved.', { exact: true })).toBeVisible();

  await page.reload();
  await openJson(page);
  await expect(json.getByText('Saved profile', { exact: true })).toBeVisible();
  const stored = await editor.inputValue();
  expect(stored).toContain('"firstName": "Ada"');
  expect(stored).toContain('"remote": "any"'); // 存进去的是补全默认值后的版本
});

test('saved answers: listed by question, edited or deleted, stored only with Save changes; the profile editor follows', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openOptions(page, extensionId);
  const answers = section(page, 'Saved answers');
  const { json, editor, save: saveJson } = await openJson(page);
  await expect(answers.getByText('No profile yet: save one above first.')).toBeVisible();

  // Profile 那里存进去的答案，这里不用刷新就出现
  const withAnswers = {
    ...VALID_PROFILE,
    answers: { 'which office would you prefer': 'New York', 'are you willing to travel': 'Yes, up to 25%' },
  };
  await editor.fill(JSON.stringify(withAnswers));
  await saveJson.click();
  const form = page.getByRole('form', { name: 'Saved answers' });
  const office = form.getByRole('textbox', { name: 'which office would you prefer' });
  await expect(office).toHaveValue('New York');
  await expect(answers.getByText('2 saved answers')).toBeVisible();
  const save = answers.getByRole('button', { name: 'Save changes' });
  const discard = answers.getByRole('button', { name: 'Discard changes' });
  const deleteTravel = answers.getByRole('button', { name: 'Delete the answer to “are you willing to travel”' });
  await expect(save).toBeDisabled();

  // 改了、删了，没点 Save changes 就不算；Discard 换回存着的
  await office.fill('Remote');
  await deleteTravel.click();
  await expect(answers.getByText('Unsaved changes')).toBeVisible();
  await discard.click();
  await expect(office).toHaveValue('New York');
  await expect(form.getByRole('textbox')).toHaveCount(2);

  await office.fill('Remote');
  await deleteTravel.click();
  await save.click();
  await expect(answers.getByText('Saved.', { exact: true })).toBeVisible();
  await expect(answers.getByText('1 saved answer', { exact: true })).toBeVisible();
  // Profile 编辑器没有未保存的修改：跟着更新，不会拿旧内容盖掉
  await expect(editor).toHaveValue(/"which office would you prefer": "Remote"/);
  expect(await editor.inputValue()).not.toContain('travel');
  expect(await editor.inputValue()).toContain('"email": "ada@example.com"'); // 只换掉 answers，别的不动
  await expect(json.getByText('Saved profile', { exact: true })).toBeVisible();

  await page.reload();
  await expect(office).toHaveValue('Remote');
  await expect(form.getByRole('textbox')).toHaveCount(1);
  await openJson(page);

  // Profile 编辑器正在改的时候答案变了：不覆盖我在改的内容，提醒我
  await editor.fill(JSON.stringify({ ...withAnswers, personal: { ...withAnswers.personal, firstName: 'Augusta' } }));
  await office.fill('Hybrid');
  await save.click();
  await expect(answers.getByText('Saved.', { exact: true })).toBeVisible();
  await expect(json.getByText(/^The saved profile changed in the meantime/)).toBeVisible();
  await expect(editor).toHaveValue(/Augusta/);

  // 反过来：这里正在改答案的时候 profile 变了：不覆盖我在改的，提醒我
  await office.fill('Onsite');
  await saveJson.click();
  await expect(answers.getByText(/^Saved answers changed in the meantime/)).toBeVisible();
  await expect(office).toHaveValue('Onsite');
  await expect(form.getByRole('textbox')).toHaveCount(1);
});

test('documents: upload a PDF, extract its text, download it back, rename it', async ({ context, extensionId }, testInfo) => {
  const page = await context.newPage();
  await openOptions(page, extensionId);
  const docs = section(page, 'Documents');
  const pdf = samplePdf(['Ada Lovelace', 'Software Engineer, Acme']);

  // 拖放区：点它就是点隐藏的 #doc-file；选中文件后变绿并显示文件名和大小
  const dropZone = docs.locator('label[for="doc-file"]').filter({ hasText: 'Choose PDF…' });
  await expect(dropZone).toContainText('or drop a PDF here');
  await docs.locator('#doc-file').setInputFiles({ name: 'Resume_VersionA_SWE.pdf', mimeType: 'application/pdf', buffer: pdf });
  const chosen = docs.locator('label[for="doc-file"]').filter({ hasText: 'Change…' });
  await expect(chosen).toContainText(/Resume_VersionA_SWE\.pdf · \d+ KB/);
  await expect(chosen).toHaveClass(/border-green-400/);
  await page.screenshot({ path: testInfo.outputPath('documents-file-chosen.png'), fullPage: true, animations: 'disabled' });

  await docs.getByRole('button', { name: 'Save document' }).click();
  await expect(docs.getByText(/^Saved "resume-default" \(\d+ characters of text extracted\)\.$/)).toBeVisible();

  // 抽出的文字：证明 pdf.js 的 worker 在 MV3 扩展里能正常加载
  await docs.getByRole('button', { name: 'Text', exact: true }).click();
  expect(await docs.locator('pre').textContent()).toBe('Ada Lovelace\nSoftware Engineer, Acme');

  // 下载回来的文件和上传的逐字节一致（base64 存取没有损坏）
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    docs.getByRole('button', { name: 'Download' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Resume_VersionA_SWE.pdf');
  expect(await readFile(await download.path())).toEqual(pdf);

  // Edit：改 ID、上传文件名和标签，不用重新上传
  const row = docs.locator('tbody tr');
  await row.getByRole('button', { name: 'Edit' }).click();
  await row.getByLabel('ID').fill('resume-swe');
  await row.getByLabel('Upload as').fill('Ada_Lovelace_Resume.pdf');
  await row.getByLabel('Tags').fill('swe');
  await row.getByRole('button', { name: 'Save' }).click();
  await expect(docs.getByText('Updated "resume-swe". Renamed from "resume-default".')).toBeVisible();
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('resume-swe');
  await expect(row).toContainText('Ada_Lovelace_Resume.pdf');
  await page.screenshot({ path: testInfo.outputPath('documents-saved.png'), fullPage: true, animations: 'disabled' });
});

test('documents: a file that is not a PDF is rejected', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await openOptions(page, extensionId);
  const docs = section(page, 'Documents');

  await docs.locator('#doc-file').setInputFiles({ name: 'fake.pdf', mimeType: 'application/pdf', buffer: Buffer.from('hello') });
  await docs.getByRole('button', { name: 'Save document' }).click();
  await expect(docs.getByText('Upload failed: fake.pdf is not a PDF')).toBeVisible();
  await expect(docs.getByText('No documents yet.')).toBeVisible();
});

test('API key: shown masked, persists, never stored in chrome.storage.local, removable', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openOptions(page, extensionId);
  const apiKey = section(page, 'Claude API');

  await expect(apiKey.getByText('not set')).toBeVisible();
  await apiKey.getByPlaceholder('sk-ant-…').fill('sk-ant-test-1234567890abcd');
  await apiKey.getByRole('button', { name: 'Save key' }).click();
  await expect(apiKey.getByText('sk-ant-…abcd')).toBeVisible();

  await page.reload();
  await expect(apiKey.getByText('sk-ant-…abcd')).toBeVisible();

  // content script 能读 storage.local，所以 key 绝不能出现在那里
  const local = await page.evaluate(async () => {
    type StorageLocal = { get(keys: null): Promise<Record<string, unknown>> };
    const { chrome } = globalThis as unknown as { chrome: { storage: { local: StorageLocal } } };
    return JSON.stringify(await chrome.storage.local.get(null));
  });
  expect(local).not.toContain('sk-ant-test');

  page.once('dialog', (dialog) => void dialog.accept());
  await apiKey.getByRole('button', { name: 'Remove' }).click();
  await expect(apiKey.getByText('not set')).toBeVisible();
});

test('model: Opus 5.5 by default; a different choice is saved only with Save model and persists', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openOptions(page, extensionId);
  const api = section(page, 'Claude API');
  const save = api.getByRole('button', { name: 'Save model' });

  await expect(api.getByRole('radio', { name: 'Claude Opus 5.5 (in use)' })).toBeChecked();
  await expect(save).toBeDisabled();

  await api.getByRole('radio', { name: /^Claude Haiku 5\.5/ }).check();
  await expect(api.getByRole('radio', { name: /^Claude Haiku 5\.5/ })).toHaveAccessibleDescription(/about \$0\.002 per application page/);
  await page.reload();
  await expect(api.getByRole('radio', { name: 'Claude Opus 5.5 (in use)' })).toBeChecked(); // 没点 Save：没存

  await api.getByRole('radio', { name: /^Claude Haiku 5\.5/ }).check();
  await save.click();
  await expect(api.getByText('Model saved.')).toBeVisible();
  await page.reload();
  await expect(api.getByRole('radio', { name: 'Claude Haiku 5.5 (in use)' })).toBeChecked();
});

test('consent: auto-agree is on by default; turning it off is saved only with Save and persists', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openOptions(page, extensionId);
  const consent = section(page, 'Consent questions');
  const toggle = consent.getByRole('checkbox', { name: 'Agree automatically to required acknowledgments' });
  const save = consent.getByRole('button', { name: 'Save', exact: true });

  await expect(toggle).toBeChecked();
  await expect(toggle).toHaveAccessibleDescription(/AI usage policies, privacy notices/);
  await expect(consent).toContainText('Arbitration agreements are never agreed to automatically');
  await expect(save).toBeDisabled();

  await toggle.uncheck();
  await expect(save).toBeEnabled();
  await page.reload();
  await expect(toggle).toBeChecked(); // 没点 Save：没存

  await toggle.uncheck();
  await save.click();
  await expect(consent.getByText('Saved.')).toBeVisible();
  await expect(save).toBeDisabled();
  await page.reload();
  await expect(toggle).not.toBeChecked();
  const stored = await page.evaluate(() => {
    type StorageLocal = { get(key: string): Promise<Record<string, unknown>> };
    const { chrome } = globalThis as unknown as { chrome: { storage: { local: StorageLocal } } };
    return chrome.storage.local.get('autoAgree');
  });
  expect(stored).toEqual({ autoAgree: false });
});

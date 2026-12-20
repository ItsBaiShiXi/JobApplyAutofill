import { readFile } from 'node:fs/promises';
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

test('profile: the blank template cannot be saved; a valid profile can, and it persists', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await openOptions(page, extensionId);
  const profile = section(page, 'Profile');
  const save = profile.getByRole('button', { name: 'Save', exact: true });

  await expect(profile.getByText('No profile saved yet')).toBeVisible();
  await profile.getByRole('button', { name: 'Load template' }).click();
  await expect(profile.getByText(/^workAuth\.usCitizen:/)).toBeVisible();
  await expect(save).toBeDisabled();

  await profile.locator('textarea').fill(JSON.stringify(VALID_PROFILE));
  await expect(profile.getByText('Valid. Click Save to store it.')).toBeVisible();
  await save.click();
  await expect(profile.getByText('Saved.', { exact: true })).toBeVisible();

  await page.reload();
  await expect(profile.getByText('Saved profile', { exact: true })).toBeVisible();
  const stored = await profile.locator('textarea').inputValue();
  expect(stored).toContain('"firstName": "Ada"');
  expect(stored).toContain('"remote": "any"'); // 存进去的是补全默认值后的版本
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

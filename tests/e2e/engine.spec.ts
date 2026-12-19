// 引擎在真实 Chromium + 真实 React / react-select 上的表现：写进去之后 React state 要真的更新。
// 测试页是 tests/e2e/harness（npm run e2e 会先打包），用 context.route 挂在一个假域名上，不访问外网。
import type { Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures';

const HARNESS_DIR = fileURLToPath(new URL('../../.output/e2e-harness', import.meta.url));
const HARNESS_URL = 'https://harness.test/';

test.beforeEach(async ({ context, page }) => {
  if (!existsSync(join(HARNESS_DIR, 'index.html'))) {
    throw new Error('Harness is not built: run "npm run e2e" (it builds tests/e2e/harness first)');
  }
  await context.route(`${HARNESS_URL}**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ path: join(HARNESS_DIR, path === '/' ? 'index.html' : path) });
  });
  await page.goto(HARNESS_URL);
  await expect(page.locator('#application-form')).toBeVisible();
});

async function reactState(page: Page): Promise<Record<string, unknown>> {
  return JSON.parse((await page.locator('#state').textContent()) ?? '{}') as Record<string, unknown>;
}

test('text, textarea and number inputs update React state', async ({ page }) => {
  await page.evaluate(() => {
    const { setText } = window.engine;
    setText(document.querySelector<HTMLInputElement>('#first_name')!, 'Ada');
    setText(document.querySelector<HTMLTextAreaElement>('#why')!, 'Because of the mission.');
    setText(document.querySelector<HTMLInputElement>('#end_year')!, '2027');
  });
  expect(await reactState(page)).toMatchObject({ first_name: 'Ada', why: 'Because of the mission.', end_year: '2027' });
  await expect(page.locator('#first_name')).toHaveValue('Ada');
});

test('native select updates React state', async ({ page }) => {
  const chosen = await page.evaluate(() =>
    window.engine.chooseNativeOption(document.querySelector<HTMLSelectElement>('#degree')!, ['Master']),
  );
  expect(chosen).toBe("Master's Degree");
  expect(await reactState(page)).toMatchObject({ degree: 'ms' });
});

test('react-select: reads the options and closes the menu without choosing', async ({ page }) => {
  const options = await page.evaluate(() =>
    window.engine.readReactSelectOptions(document.querySelector<HTMLInputElement>('#gender')!),
  );
  expect(options).toEqual(['Decline To Self Identify', 'Female', 'Male']);
  await expect(page.locator('#gender')).toHaveAttribute('aria-expanded', 'false');
  expect(await reactState(page)).not.toHaveProperty('gender');
});

test('react-select: chooses an option and React state follows', async ({ page }) => {
  const chosen = await page.evaluate(() =>
    window.engine.chooseReactSelect(document.querySelector<HTMLInputElement>('#sponsor')!, ['No']),
  );
  expect(chosen).toBe('No');
  expect(await reactState(page)).toMatchObject({ sponsor: 'No' });
  await expect(page.locator('.select__single-value').first()).toHaveText('No');
  await expect(page.locator('#sponsor')).toHaveAttribute('aria-expanded', 'false');
});

test('react-select: no match → FillError with the label, nothing selected, menu closed', async ({ page }) => {
  await expect(
    page.evaluate(() =>
      window.engine.chooseReactSelect(document.querySelector<HTMLInputElement>('#sponsor')!, ['Maybe']),
    ),
  ).rejects.toThrow(/Will you require sponsorship\?: no single option matches \["Maybe"\]/);
  await expect(page.locator('#sponsor')).toHaveAttribute('aria-expanded', 'false');
  expect(await reactState(page)).not.toHaveProperty('sponsor');
});

test('react-select that shows only part of the chosen option ("United States +1" shows "+1")', async ({ page }) => {
  const chosen = await page.evaluate(() =>
    window.engine.chooseReactSelect(document.querySelector<HTMLInputElement>('#country')!, ['United States +1'], {
      mode: 'strict',
    }),
  );
  expect(chosen).toBe('United States +1');
  expect(await reactState(page)).toMatchObject({ country: 'United States +1' });
  await expect(page.locator('#country').locator('xpath=..').locator('..')).toContainText('+1');
});

test('react-select: a search with no results closes the menu and leaves the field', async ({ page }) => {
  await expect(
    page.evaluate(() =>
      window.engine.chooseReactSelect(document.querySelector<HTMLInputElement>('#gender')!, ['Woman'], {
        search: 'Woman',
      }),
    ),
  ).rejects.toThrow(/Gender: no single option matches \["Woman"\] \(0 options\)/);
  await expect(page.locator('#gender')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#gender')).not.toBeFocused();
  await expect(page.locator('#gender')).toHaveValue('');
  expect(await reactState(page)).not.toHaveProperty('gender');
});

test('react-select with a debounced search: waits through "No options" for the results', async ({ page }) => {
  const chosen = await page.evaluate(() =>
    window.engine.chooseReactSelect(
      document.querySelector<HTMLInputElement>('#location')!,
      ['San Francisco, California, United States'],
      { search: 'San Francisco' },
    ),
  );
  expect(chosen).toBe('San Francisco, California, United States');
  expect(await reactState(page)).toMatchObject({ location: 'San Francisco, California, United States' });
});

test('react-select search: "San Francisco" alone is ambiguous (South San Francisco), so it is not guessed', async ({
  page,
}) => {
  await expect(
    page.evaluate(() =>
      window.engine.chooseReactSelect(document.querySelector<HTMLInputElement>('#location')!, ['San Francisco'], {
        search: 'San Francisco',
      }),
    ),
  ).rejects.toThrow(/Location \(City\): no single option matches \["San Francisco"\] \(2 options\)/);
  expect(await reactState(page)).not.toHaveProperty('location');
});

test('file input receives the file and the page sees it', async ({ page }) => {
  await page.evaluate(() => {
    const { docToFile, setFiles } = window.engine;
    const file = docToFile({ base64: 'JVBERi0xLjQK', fileName: 'Ada_Resume.pdf', mime: 'application/pdf' });
    setFiles(document.querySelector<HTMLInputElement>('#resume')!, [file]);
  });
  await expect(page.locator('#resume-filename')).toHaveText('Ada_Resume.pdf (9 bytes, application/pdf)');
});

test('checkbox updates React state', async ({ page }) => {
  await page.evaluate(() => window.engine.setChecked(document.querySelector<HTMLInputElement>('#agree')!, true));
  expect(await reactState(page)).toMatchObject({ agree: true });
});

test('Ashby Yes/No buttons: pressing updates React state; pressing again leaves it', async ({ page }) => {
  await page.evaluate(async () => {
    const no = document.querySelector<HTMLElement>('[data-field-path="authorized"] button[data-option="no"]')!;
    await window.engine.pressToggle(no, 'authorized');
    await window.engine.pressToggle(no, 'authorized'); // 已经按下：不再点（再点会取消选中）
  });
  expect(await reactState(page)).toMatchObject({ authorized: false });
  await expect(page.locator('[data-field-path="authorized"] button[data-option="no"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-field-path="authorized"] button[data-option="yes"]')).toHaveAttribute('aria-pressed', 'false');
});

test('ARIA combobox (Ashby location): searches, picks from the portal list, React state follows', async ({ page }) => {
  const picked = await page.evaluate(() =>
    window.engine.chooseAriaOption(
      document.querySelector<HTMLInputElement>('[data-field-path="_systemfield_location"] input')!,
      ['San Francisco, CA', 'San Francisco, California, United States'],
      { search: 'San Francisco, CA', mode: 'strict' },
    ),
  );
  expect(picked).toBe('San Francisco, California, United States');
  expect(await reactState(page)).toMatchObject({ ashby_location: 'San Francisco, California, United States' });
  await expect(page.locator('[data-field-path="_systemfield_location"] input')).toHaveValue('San Francisco, California, United States');
  await expect(page.locator('[role=listbox]')).toHaveCount(0);
});

test('ARIA combobox with no exact match: nothing chosen, box cleared', async ({ page }) => {
  await expect(
    page.evaluate(() =>
      window.engine.chooseAriaOption(
        document.querySelector<HTMLInputElement>('[data-field-path="_systemfield_location"] input')!,
        ['San Francisco, CA'],
        { search: 'San', mode: 'strict' },
      ),
    ),
  ).rejects.toThrow(/no option matches/);
  await expect(page.locator('[data-field-path="_systemfield_location"] input')).toHaveValue('');
  expect(await reactState(page)).not.toHaveProperty('ashby_location');
});

test('labelFor reads the same labels in a real browser', async ({ page }) => {
  const labels = await page.evaluate(() =>
    ['#first_name', '#sponsor', '#location', '#agree', '#resume'].map((s) =>
      window.engine.labelFor(document.querySelector(s)!),
    ),
  );
  expect(labels).toEqual(['First Name', 'Will you require sponsorship?', 'Location (City)', 'Send me updates', 'Attach']);
});

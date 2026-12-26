// adapter 在真实 Chromium 里读 fixture 页面：jsdom 没有 checkVisibility，也不算样式，
// 这里确认浏览器的可见性判断不会多丢或多收字段（结果要和不用 checkVisibility 时一样，后者在单元测试里对照过 API）。
// 例外是页面本来就藏着、要等我做了选择才出现的字段，逐个列在 HIDDEN_UNTIL_SHOWN 里。
// fixture 挂在假域名上，注入 harness 打包的 assets/fixture.js；其余请求（字体、CDN 样式）一律拦掉，不访问外网。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';

const HARNESS_DIR = fileURLToPath(new URL('../../.output/e2e-harness', import.meta.url));

type Ats = 'greenhouse' | 'lever' | 'ashby' | 'generic' | 'workday';
// [ATS, fixture, 页面上 display:none、选了别的题才出现的字段]
const FIXTURES: [Ats, string, string[]][] = [
  ['greenhouse', 'anthropic', []],
  ['greenhouse', 'anduril', []],
  ['greenhouse', 'nuro-embed', []],
  ['greenhouse', 'discord', []],
  ['greenhouse', 'databricks-embed', []],
  // Lever 的样式表内联在页面里，fixture 带着它
  ['lever', 'zoox', []],
  // 残障表的签名栏：选了残障答案才出现
  ['lever', 'palantir', ['eeo[disabilitySignature] text', 'eeo[disabilitySignatureDate] text']],
  ['lever', 'wealthfront', []],
  // Ashby 的样式表在 CDN 上、被拦掉了：Yes/No 旁边藏起来的 checkbox 这里看得见，adapter 本来就不收它
  ['ashby', 'openai', []],
  ['ashby', 'notion', []],
  ['ashby', 'skydio', []],
  // Generic 兜底：三家的样式表都在 CDN 上、被拦掉了
  ['generic', 'workable-crazymaple', []],
  ['generic', 'jazzhr-h2oai', []],
  // Breezy 的文件框一直是行内 display:none（点 “Upload Resume” 按钮才弹出选文件）：Chromium 里不算一道题，
  // resumeInput 照样找得到它（generic.spec.ts 真的传过）
  ['generic', 'breezy-lava', ['main-attachment file *']],
];

// Greenhouse 的样式表在 CDN 上、被拦掉了；补上它藏文件框用的 visually-hidden（标准写法），
// 确认这种只在视觉上藏起来的框不会被当成隐藏字段丢掉
const VISUALLY_HIDDEN = `<style>.visually-hidden{position:absolute;width:1px;height:1px;margin:-1px;padding:0;
  overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}</style>`;

/** 把 fixture 挂到假域名上打开，等 harness 把 adapter 挂到 window.adapters */
async function openFixture({ context, page }: { context: BrowserContext; page: Page }, ats: Ats, name: string) {
  if (!existsSync(join(HARNESS_DIR, 'assets/fixture.js'))) {
    throw new Error('Harness is not built: run "npm run e2e" (it builds tests/e2e/harness first)');
  }
  const html = readFileSync(`fixtures/${ats}/${name}.html`, 'utf8')
    .replace('</head>', `${VISUALLY_HIDDEN}</head>`)
    .replace('</body>', '<script type="module" src="/assets/fixture.js"></script></body>');
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.host !== 'harness.test') return route.abort();
    if (url.pathname === '/fixture') return route.fulfill({ contentType: 'text/html', body: html });
    // 页面自己的相对路径资源（Lever 的 /styles/select2.min.css）也落在假域名上：只给 harness 的打包产物
    if (!url.pathname.startsWith('/assets/')) return route.abort();
    return route.fulfill({ path: join(HARNESS_DIR, url.pathname) });
  });
  await page.goto('https://harness.test/fixture');
  await page.waitForFunction(() => 'adapters' in window);
}

// Lever 的简历解析提示平时由页面样式表藏着，解析时 jQuery 的 show() 给它行内 display: inline。
// 页面自己的脚本在这里不运行，手动切换行内样式；判断走浏览器的 checkVisibility
test('lever.resumeParsing in Chromium follows the "working" note', async ({ context, page }) => {
  await openFixture({ context, page }, 'lever', 'zoox');
  const states = await page.evaluate(() => {
    const note = document.querySelector<HTMLElement>('.resume-upload-working');
    const parsing = () => window.adapters.lever.resumeParsing?.(document);
    const before = parsing();
    if (note) note.style.display = 'inline';
    const during = parsing();
    if (note) note.style.display = 'none';
    return [before, during, parsing()];
  });
  expect(states).toEqual([false, true, false]);
});

/** collectFields 跑两遍：用浏览器的 checkVisibility，和假装没有它（单元测试里 jsdom 的情况） */
function collectTwice(page: Page, ats: Ats): Promise<{ withVisibility: string[]; without: string[] }> {
  return page.evaluate((ats) => {
    // Greenhouse、Workday 的字段按 id 认，Lever 的按 name 认，Ashby 的按外层的 data-field-path 认
    const key = (f: { el: Element; inputs?: HTMLInputElement[] }) =>
      ats === 'ashby'
        ? f.el.closest('[data-field-path]')?.getAttribute('data-field-path')
        : (f.inputs?.[0]?.name ?? (f.el.id || f.el.getAttribute('name')));
    const names = () =>
      window.adapters[ats].collectFields(document).map((f) => `${key(f)} ${f.kind}${f.required ? ' *' : ''}`);
    const withVisibility = names();
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'checkVisibility');
    Object.defineProperty(Element.prototype, 'checkVisibility', { value: undefined, configurable: true });
    const without = names();
    if (original) Object.defineProperty(Element.prototype, 'checkVisibility', original);
    return { withVisibility, without };
  }, ats);
}

for (const [ats, name, hiddenUntilShown] of FIXTURES) {
  test(`${ats}.collectFields in Chromium: ${name}`, async ({ context, page }) => {
    await openFixture({ context, page }, ats, name);

    const { withVisibility, without } = await collectTwice(page, ats);
    expect(withVisibility).toEqual(without.filter((f) => !hiddenUntilShown.includes(f)));
    expect(without).toEqual(expect.arrayContaining(hiddenUntilShown));
    expect(withVisibility.length).toBeGreaterThanOrEqual(10); // 最短的是 Breezy：10 道题
    // Greenhouse 的简历框 id 是 resume，Lever 的是 resume-upload-input，Ashby 的 path 是 _systemfield_resume；
    // Generic 按题目、name、id 里的 resume 找
    if (ats === 'generic') {
      expect(await page.evaluate(() => window.adapters.generic.resumeInput(document) !== null)).toBe(true);
    } else {
      expect(withVisibility.some((f) => /^(resume(-upload-input)?|_systemfield_resume) file/.test(f))).toBe(true);
    }
  });
}

// Workday：每一步一个 fixture，题数和单元测试（tests/workday.test.ts）对照过的一样。
// Workday 的样式在 CDN 上、被拦掉了：下拉框旁边存选中项 id 的那个框这里看得见，adapter 本来就不收它
const WORKDAY: [string, number][] = [
  ['adobe-my-information', 15],
  ['adobe-my-experience', 16], // 经历块 7 题 + 教育块 6 题 + Skills、简历、LinkedIn
  ['adobe-questions-1', 6],
  ['adobe-questions-2', 5],
  ['adobe-disclosures', 4],
];
for (const [name, count] of WORKDAY) {
  test(`workday.collectFields in Chromium: ${name}`, async ({ context, page }) => {
    await openFixture({ context, page }, 'workday', name);
    const { withVisibility, without } = await collectTwice(page, 'workday');
    expect(withVisibility).toEqual(without);
    expect(withVisibility).toHaveLength(count);
  });
}

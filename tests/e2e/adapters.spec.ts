// adapter 在真实 Chromium 里读 fixture 页面：jsdom 没有 checkVisibility，也不算样式，
// 这里确认浏览器的可见性判断不会多丢或多收字段（结果要和不用 checkVisibility 时一样，后者在单元测试里对照过 API）。
// fixture 挂在假域名上，注入 harness 打包的 assets/fixture.js；其余请求（字体、CDN 样式）一律拦掉，不访问外网。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures';

const HARNESS_DIR = fileURLToPath(new URL('../../.output/e2e-harness', import.meta.url));
const FIXTURES = ['anthropic', 'anduril', 'nuro-embed', 'discord', 'databricks-embed'];

// Greenhouse 的样式表在 CDN 上、被拦掉了；补上它藏文件框用的 visually-hidden（标准写法），
// 确认这种只在视觉上藏起来的框不会被当成隐藏字段丢掉
const VISUALLY_HIDDEN = `<style>.visually-hidden{position:absolute;width:1px;height:1px;margin:-1px;padding:0;
  overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}</style>`;

for (const name of FIXTURES) {
  test(`greenhouse.collectFields in Chromium: ${name}`, async ({ context, page }) => {
    if (!existsSync(join(HARNESS_DIR, 'assets/fixture.js'))) {
      throw new Error('Harness is not built: run "npm run e2e" (it builds tests/e2e/harness first)');
    }
    const html = readFileSync(`fixtures/greenhouse/${name}.html`, 'utf8')
      .replace('</head>', `${VISUALLY_HIDDEN}</head>`)
      .replace('</body>', '<script type="module" src="/assets/fixture.js"></script></body>');
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.host !== 'harness.test') return route.abort();
      if (url.pathname === '/fixture') return route.fulfill({ contentType: 'text/html', body: html });
      return route.fulfill({ path: join(HARNESS_DIR, url.pathname) });
    });
    await page.goto('https://harness.test/fixture');
    await page.waitForFunction(() => 'adapters' in window);

    const { withVisibility, without } = await page.evaluate(() => {
      const names = () =>
        window.adapters.greenhouse
          .collectFields(document)
          .map((f) => `${f.inputs?.[0]?.name ?? f.el.id} ${f.kind}${f.required ? ' *' : ''}`);
      const withVisibility = names();
      const original = Object.getOwnPropertyDescriptor(Element.prototype, 'checkVisibility');
      Object.defineProperty(Element.prototype, 'checkVisibility', { value: undefined, configurable: true });
      const without = names();
      if (original) Object.defineProperty(Element.prototype, 'checkVisibility', original);
      return { withVisibility, without };
    });
    expect(withVisibility).toEqual(without);
    expect(withVisibility.length).toBeGreaterThan(10);
    expect(withVisibility.some((f) => f.startsWith('resume file'))).toBe(true);
  });
}

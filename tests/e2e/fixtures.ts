import { test as base, chromium, type BrowserContext, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const EXTENSION_PATH = fileURLToPath(new URL('../../.output/chrome-mv3-e2e', import.meta.url));

export const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  // 每个测试一个全新的浏览器 profile，加载构建好的扩展
  // eslint-disable-next-line no-empty-pattern -- Playwright 要求第一个参数用解构写法
  context: async ({}, use) => {
    if (!existsSync(`${EXTENSION_PATH}/manifest.json`)) {
      throw new Error(`Extension is not built: run "npm run e2e" (it builds first) (${EXTENSION_PATH})`);
    }
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium', // 新版 headless，支持加载扩展
      args: [
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
        // 保险：所有域名都解析不到，测试碰不到外网。context.route 应答的请求在 DNS 之前就处理了，不受影响；
        // 扩展自己 tabs.create 开的标签页，第一个请求 Playwright 拦不到（sidepanel.spec.ts），有这条也出不去
        '--host-resolver-rules=MAP * ~NOTFOUND',
      ],
    });
    // 刚装上、没有 profile：扩展自己打开向导（lib/profile/openSetup.ts）。等它出来、关掉再开始，不然它会半路插进来
    await closeSetupGuide(context);
    await use(context);
    await context.close();
  },

  // 扩展 ID 从 background service worker 的 URL 里取：chrome-extension://<id>/background.js
  extensionId: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(new URL(worker.url()).host);
  },
});

export const expect = test.expect;

/** 等刚装上时自动打开的向导出来，关掉它 */
export async function closeSetupGuide(context: BrowserContext): Promise<void> {
  const isGuide = (page: Page) => page.url().endsWith('/options.html#setup');
  await expect.poll(() => context.pages().some(isGuide), { message: 'the setup guide opens after installing' }).toBe(true);
  await context.pages().find(isGuide)?.close();
}

export async function openOptions(page: Page, extensionId: string): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(page.getByRole('heading', { name: 'Apply Autofill — Settings' })).toBeVisible();
}

/** options 页里标题为 title 的那一块 */
export function section(page: Page, title: string) {
  return page.locator('section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
}

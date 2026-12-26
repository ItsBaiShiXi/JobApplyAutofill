import { defineConfig } from '@playwright/test';

// 端到端测试：在真实 Chromium 里加载构建好的 .output/chrome-mv3-e2e（npm run e2e 会先构建；
// 和日常加载的 .output/chrome-mv3 分开，测试不会动到我正在用的那一份）。
// 不访问真实招聘网站：ATS 页面一律用 context.route 拦截，返回本地 HTML。
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  reporter: 'list',
});

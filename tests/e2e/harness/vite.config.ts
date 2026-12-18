import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// 把引擎测试用的 React 表单打包到 .output/e2e-harness（npm run e2e 会先构建）。
// apply.html 是浮层 e2e 用的申请页；fixture.ts 打成固定文件名的 assets/fixture.js，e2e 把它注入 fixture 页面
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const here = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  resolve: { alias: { '@': repoRoot } },
  build: {
    outDir: `${repoRoot}/.output/e2e-harness`,
    emptyOutDir: true,
    minify: false,
    rolldownOptions: {
      input: { index: here('index.html'), apply: here('apply.html'), fixture: here('fixture.ts') },
      output: { entryFileNames: 'assets/[name].js' },
    },
  },
  logLevel: 'warn',
});

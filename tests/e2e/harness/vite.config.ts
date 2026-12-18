import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// 把引擎测试用的 React 表单打包到 .output/e2e-harness（npm run e2e 会先构建）
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  resolve: { alias: { '@': repoRoot } },
  build: {
    outDir: `${repoRoot}/.output/e2e-harness`,
    emptyOutDir: true,
    minify: false,
  },
  logLevel: 'warn',
});

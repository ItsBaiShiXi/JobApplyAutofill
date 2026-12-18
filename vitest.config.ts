import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

// WxtVitest：提供 fake browser（browser.storage 等用内存实现）、WXT 的自动导入和 @/ 别名
export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    include: ['tests/**/*.test.ts'],
  },
});

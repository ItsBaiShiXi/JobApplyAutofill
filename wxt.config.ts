import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';
import { ATS_MATCHES } from './lib/adapters/ats';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'Apply Autofill',
    // activeTab：我点工具栏图标时临时放行当前标签页，“Fill this page” 靠它把 Generic 兜底注进没有专门 adapter 的网站
    permissions: ['storage', 'unlimitedStorage', 'tabs', 'sidePanel', 'scripting', 'activeTab'],
    // 公司官网内嵌的 Greenhouse / Ashby iframe 按 iframe 自己的 URL 匹配，ATS 域名已经覆盖，不需要额外的 host 权限
    host_permissions: [...ATS_MATCHES, 'https://api.anthropic.com/*'],
    // 快捷键（lib/background/commands.ts）；chrome://extensions/shortcuts 里可以改。
    // Chrome 自己占着的组合不分配给扩展（不报错，按键是空的）：Alt+Shift+ N / R / X / B / C / D / P / W / Z 都是，
    // 所以 PLAN 里的 Alt+Shift+N 换成了 J（next Job）
    commands: {
      'fill-page': { suggested_key: { default: 'Alt+Shift+F' }, description: 'Fill the application form on this page' },
      'open-next': { suggested_key: { default: 'Alt+Shift+J' }, description: 'Open the next job in the queue' },
    },
  },
});

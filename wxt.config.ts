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
    permissions: ['storage', 'unlimitedStorage', 'tabs', 'sidePanel', 'scripting'],
    // 公司官网内嵌的 Greenhouse / Ashby iframe 按 iframe 自己的 URL 匹配，ATS 域名已经覆盖，不需要额外的 host 权限
    host_permissions: [...ATS_MATCHES, 'https://api.anthropic.com/*'],
  },
});

// 给 fixture 页面用的入口：把 adapter 挂到 window.adapters 上。
// e2e 把保存的真实 ATS 页面挂在假域名上、注入这个脚本，在真实 Chromium 里跑 collectFields。
import { ashby } from '@/lib/adapters/ashby';
import { generic } from '@/lib/adapters/generic';
import { greenhouse } from '@/lib/adapters/greenhouse';
import { lever } from '@/lib/adapters/lever';
import { workday } from '@/lib/adapters/workday';

const adapters = { greenhouse, lever, ashby, generic, workday };

declare global {
  interface Window {
    adapters: typeof adapters;
  }
}

window.adapters = adapters;

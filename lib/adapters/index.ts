// 自动挂的 adapter：ats.content 按 URL 挑一个；都不认识就不挂浮层。
// Generic 兜底（generic.ts）不在这里：别的网站要我点工具栏里的 “Fill this page” 才注入。

import { ashby } from './ashby';
import { greenhouse } from './greenhouse';
import { lever } from './lever';
import type { AtsAdapter } from './types';
import { workday } from './workday';

export const ADAPTERS: readonly AtsAdapter[] = [greenhouse, lever, ashby, workday];

export function detectAdapter(url: URL, doc: Document): AtsAdapter | undefined {
  return ADAPTERS.find((adapter) => adapter.detect(url, doc));
}

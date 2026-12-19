// 已实现的 adapter。content script 按 URL 挑一个；都不认识就不挂浮层（Generic 兜底在 Phase 2）。

import { greenhouse } from './greenhouse';
import { lever } from './lever';
import type { AtsAdapter } from './types';

export const ADAPTERS: readonly AtsAdapter[] = [greenhouse, lever];

export function detectAdapter(url: URL, doc: Document): AtsAdapter | undefined {
  return ADAPTERS.find((adapter) => adapter.detect(url, doc));
}

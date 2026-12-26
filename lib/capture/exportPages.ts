// 导出存下来的页面（side panel 的 Export saved pages）：一个 .json.gz 文件，里面是问题汇总和每一份页面的 HTML。
// 文件里有我填进去的真实信息：放进 private/，用 scripts/unpack-pages.ts 拆开；做成 fixture 之前照常换成假数据。

import type { SavedPage } from '@/utils/db';
import { summarize, type ProblemSummary } from './summary';

export const PAGES_FORMAT = 'apply-autofill-pages';

export type PagesExport = {
  format: typeof PAGES_FORMAT;
  version: 1;
  exportedAt: string;
  summary: ProblemSummary[];
  pages: (SavedPage & { html: string })[];
};

export function buildPagesExport(rows: readonly { page: SavedPage; html: string }[], now: Date = new Date()): PagesExport {
  return {
    format: PAGES_FORMAT,
    version: 1,
    exportedAt: now.toISOString(),
    summary: summarize(rows.map((r) => r.page)),
    pages: rows.map(({ page, html }) => ({ ...page, html })),
  };
}

/** apply-autofill-pages-2026-12-25-1530.json.gz（本地时间） */
export function pagesFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `${PAGES_FORMAT}-${date}-${pad(now.getHours())}${pad(now.getMinutes())}.json.gz`;
}

/** JSON 压成 gzip：一份 Workday 页面 15 万字左右，压完大约十分之一 */
export async function gzipJson(value: unknown): Promise<Blob> {
  const body = new Response(JSON.stringify(value)).body;
  if (!body) throw new Error('[autofill] could not read the export');
  return new Response(body.pipeThrough(new CompressionStream('gzip')), {
    headers: { 'content-type': 'application/gzip' },
  }).blob();
}

// 一次 Fill 的结果 → 投递记录（经 background 按 URL upsert 进 applications）。

import type { JobMeta } from '@/lib/adapters/types';
import type { FillRecord } from '@/utils/messages';
import type { FillReport } from './fillForm';

const MAX_LABEL = 300;

export function toFillRecord(
  report: FillReport,
  job: { url: string; ats: string; meta: JobMeta; resumeId: string },
): FillRecord {
  return {
    url: job.url,
    company: job.meta.company.slice(0, MAX_LABEL),
    title: job.meta.title.slice(0, MAX_LABEL),
    ats: job.ats,
    resumeId: job.resumeId,
    // 填完之后有值的题：这次填的 + 页面上本来就有的（再点一次 Fill，上次填的都算 kept）
    filledFields: report.fields.filter((r) => r.status !== 'unfilled').length,
    unfilledLabels: report.fields.filter((r) => r.status === 'unfilled').map((r) => r.field.label.slice(0, MAX_LABEL)),
    llmAnswers: [], // Phase 3
    status: 'filled',
  };
}

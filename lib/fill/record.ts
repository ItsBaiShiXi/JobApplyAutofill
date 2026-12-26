// 一次 Fill 的结果 → 投递记录（经 background 按 URL upsert 进 applications）。

import type { JobMeta } from '@/lib/adapters/types';
import type { AnswerConfidence, FillRecord } from '@/utils/messages';
import type { FillReport } from './fillForm';

const MAX_LABEL = 300;
const MAX_ANSWER = 20_000;

/** 写进页面的一条 Claude 答案（type 里 sensitive 代替题型）：按题型统计我改了多少，以后逐步放开自动写入 */
export type LlmAnswerRecord = Omit<FillRecord['llmAnswers'][number], 'confidence'> & { confidence: AnswerConfidence };

const CONFIDENCE: Record<AnswerConfidence, number> = { high: 0.9, medium: 0.6, low: 0.3 };

export function toFillRecord(
  report: FillReport,
  job: { url: string; ats: string; meta: JobMeta; resumeId: string; step?: string | undefined },
  llmAnswers: readonly LlmAnswerRecord[] = [],
): FillRecord {
  return {
    url: job.url,
    company: job.meta.company.slice(0, MAX_LABEL),
    title: job.meta.title.slice(0, MAX_LABEL),
    ats: job.ats,
    resumeId: job.resumeId,
    ...(job.step ? { step: job.step.slice(0, MAX_LABEL) } : {}),
    // 填完之后有值的题：这次填的 + 页面上本来就有的（再点一次 Fill，上次填的都算 kept）
    filledFields: report.fields.filter((r) => r.status !== 'unfilled').length,
    unfilledLabels: report.fields.filter((r) => r.status === 'unfilled').map((r) => r.field.label.slice(0, MAX_LABEL)),
    llmAnswers: llmAnswers.slice(0, 200).map((a) => ({
      ...a,
      question: a.question.slice(0, 2000),
      answer: a.answer.slice(0, MAX_ANSWER),
      confidence: CONFIDENCE[a.confidence],
    })),
    status: 'filled',
  };
}

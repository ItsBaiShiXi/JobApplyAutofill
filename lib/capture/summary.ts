// 存下来的页面里的问题汇总，和什么时候提醒我导出（background 设工具栏角标、side panel 显示提示都用这里）。
// 提醒两种：上次导出以后又存了 REMIND_AFTER 份；或者同一个“写的时候出错”或“填了被我改掉”的问题在 REPEAT_JOBS 次不同的申请里都出现了。

import { normLabel } from '@/lib/mapping/rules';
import type { SavedPage } from '@/utils/db';
import type { ProblemKind } from './problems';

export const REMIND_AFTER = 100;
export const REPEAT_JOBS = 3;

export type ProblemSummary = {
  ats: string;
  label: string;
  reason: string;
  kind: ProblemKind;
  /** 出现在几次申请里（按岗位数，同一个岗位 Fill 几次只算一次） */
  jobs: number;
  /** 哪几家公司（最多 5 家） */
  companies: string[];
};

/** 按 ATS + 题目 + 原因归在一起；出现在越多申请里的越前面，一样多时写错的、被我改掉的排在规则不认得的前面 */
export function summarize(pages: readonly SavedPage[]): ProblemSummary[] {
  const groups = new Map<string, { first: ProblemSummary; jobs: Set<string>; companies: Set<string> }>();
  for (const page of pages) {
    for (const problem of page.problems) {
      const key = [page.ats, problem.kind, normLabel(problem.label), problem.reason].join('\u0000');
      let group = groups.get(key);
      if (!group) {
        const { label, reason, kind } = problem; // detail（具体的值）每次不一样，不进汇总
        group = { first: { ats: page.ats, label, reason, kind, jobs: 0, companies: [] }, jobs: new Set(), companies: new Set() };
        groups.set(key, group);
      }
      group.jobs.add(page.job);
      if (page.company) group.companies.add(page.company);
    }
  }
  return [...groups.values()]
    .map(({ first, jobs, companies }) => ({ ...first, jobs: jobs.size, companies: [...companies].slice(0, 5) }))
    .sort((a, b) => b.jobs - a.jobs || kindOrder(a.kind) - kindOrder(b.kind));
}

const KIND_ORDER: Record<ProblemKind, number> = { failed: 0, corrected: 1, unmatched: 2 };

function kindOrder(kind: ProblemKind): number {
  return KIND_ORDER[kind];
}

export type PagesReminder = { reason: 'count'; pages: number } | { reason: 'repeat'; problem: ProblemSummary };

/** 该不该提醒我导出：只看还没导出的 */
export function reminderFor(pages: readonly SavedPage[]): PagesReminder | undefined {
  const pending = pages.filter((p) => p.exportedAt === 0);
  if (pending.length >= REMIND_AFTER) return { reason: 'count', pages: pending.length };
  const repeated = summarize(pending).find((s) => s.kind !== 'unmatched' && s.jobs >= REPEAT_JOBS);
  return repeated ? { reason: 'repeat', problem: repeated } : undefined;
}

/** 没到提醒的程度，但最早的一份已经放了这么久，也自动导出：Claude 改代码时手边总有最近的页面 */
export const EXPORT_AFTER_MS = 24 * 60 * 60 * 1000;

/** 该不该自动导出（lib/background/autoExport.ts）：到了提醒的程度，或者没导出的里面最早的一份存了一天以上 */
export function exportDue(pages: readonly SavedPage[], now: number): boolean {
  if (reminderFor(pages)) return true;
  return pages.some((p) => p.exportedAt === 0 && now - p.savedAt >= EXPORT_AFTER_MS);
}

export function reminderText(reminder: PagesReminder): string {
  if (reminder.reason === 'count') {
    return `${reminder.pages} pages saved since your last export. Export them so the fill rules can be fixed.`;
  }
  const { label, reason, jobs } = reminder.problem;
  return `“${label}” went wrong on ${jobs} applications (${reason}). Export the saved pages so it can be fixed.`;
}

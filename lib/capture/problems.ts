// 一次 Fill 里要修的问题，跟着存下来的页面一起记（lib/capture/save.ts）：
// failed = 知道填什么、写的时候出了错（多半是 adapter / 引擎要改）；
// unmatched = 规则不认得这道题、profile 里没有答案、选项对不上（也许该加一条规则，也许是 profile 空着）；
// corrected = Fill 照规则 / profile 填的，我点 Next 之前改掉了（规则或选项挑错了，lib/learn/learn.ts 发现的）。
// 留给我答的题（同意类、薪资、多选、上传文件、没选简历）不算问题。

import { NO_ANSWER, NO_OPTION, NO_RULE, type FillReport } from '@/lib/fill/fillForm';

export type ProblemKind = 'failed' | 'unmatched' | 'corrected';

/** detail：具体的值（corrected：Fill 写的和我改成的），汇总时不按它分组 */
export type PageProblem = { label: string; reason: string; kind: ProblemKind; detail?: string };

/** 和 utils/messages.ts 里 savePage 的上限一样 */
export const MAX_PROBLEMS = 300;
const MAX_LABEL = 300;
const MAX_REASON = 500;

const UNMATCHED: ReadonlySet<string> = new Set([NO_ANSWER, NO_OPTION, NO_RULE]);

export function problemsOf(report: FillReport): PageProblem[] {
  const problems: PageProblem[] = [];
  for (const result of report.fields) {
    if (result.status !== 'unfilled') continue;
    const reason = result.reason ?? '';
    const kind: ProblemKind | undefined = result.failed ? 'failed' : UNMATCHED.has(reason) ? 'unmatched' : undefined;
    if (!kind) continue;
    problems.push({ label: result.field.label.slice(0, MAX_LABEL), reason: reason.slice(0, MAX_REASON), kind });
  }
  return problems.slice(0, MAX_PROBLEMS);
}

// 哪些题型 Claude 的答案可以不经 Review 直接写进页面（PLAN「逐步自动化」的 L2）：
// 这个题型我确认过至少 20 条，而且最近 20 条里改过的不到 10%。改得多了就自动降回全部 Review。
// 自动写进去的那些，要等这个岗位提交了才算数（我提交前看过整页）；提交前我在页面上改掉的算“改过”（overlay.ts 记的）。
// 敏感题永远不在里面：记录里它们的题型是 sensitive，Review 那边也再挡一次。

import type { ApplicationRecord } from '@/utils/db';
import type { AnsweredType } from '@/utils/messages';

export const TRUST_AFTER = 20;
export const MAX_EDIT_RATE = 0.1;

const TYPES: readonly AnsweredType[] = ['why_company', 'why_role', 'experience_with_x', 'availability', 'other'];

export function trustedTypes(records: readonly ApplicationRecord[]): AnsweredType[] {
  const newestFirst = records.toSorted((a, b) => b.updatedAt - a.updatedAt);
  return TYPES.filter((type) => {
    const answers = newestFirst.flatMap((record) =>
      record.llmAnswers.filter((a) => a.type === type && (!a.auto || a.edited || record.status === 'submitted')),
    );
    if (answers.length < TRUST_AFTER) return false;
    const edited = answers.slice(0, TRUST_AFTER).filter((a) => a.edited).length;
    return edited / TRUST_AFTER < MAX_EDIT_RATE;
  });
}

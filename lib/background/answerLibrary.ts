// 答案库（profile.answers）：我在 Review 里确认过、写进页面的答案，按规范化的题目（有说明文字时连说明一起，见 answerKey）存。
// 下次 Fill 遇到同样的题，fieldMatcher 直接用（敏感题只接受和选项一字不差的，见 matchField）。
// 由 background 写：和设置页一样读出 profile、改 answers、校验后存回。同意类、薪资题不存（硬规则：它们从不自动答）。

import { answerKey, normLabel } from '@/lib/mapping/rules';
import { sensitiveCategory } from '@/lib/mapping/sensitive';
import type { Reply } from '@/utils/messages';
import { parseProfile } from '@/utils/profile';
import { profileItem } from '@/utils/storage';

export type AnswerEntry = { label: string; description?: string; answer: string };

export async function saveAnswers(entries: readonly AnswerEntry[]): Promise<Reply> {
  const raw = await profileItem.getValue();
  if (raw === null) return { ok: false, error: 'No profile yet: fill it in on the Settings page.' };
  const parsed = parseProfile(raw);
  if (!parsed.ok) return { ok: false, error: 'The saved profile is invalid: fix it on the Settings page.' };

  const answers = { ...parsed.profile.answers };
  let saved = 0;
  for (const { label, description, answer } of entries) {
    const key = answerKey(label, description);
    const text = answer.trim();
    const question = normLabel(label);
    const category = question ? sensitiveCategory(question) : undefined;
    if (!key || !text || category === 'consent' || category === 'salary') continue;
    answers[key] = text;
    saved++;
  }
  if (saved === 0) return { ok: true };
  const checked = parseProfile({ ...parsed.profile, answers });
  if (!checked.ok) return { ok: false, error: `could not save the answers: ${checked.errors.join('; ')}` };
  await profileItem.setValue(checked.profile);
  console.log('[autofill] saved answers', saved);
  return { ok: true };
}

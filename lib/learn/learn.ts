// 我点 Next / Submit 的那一下（lib/capture/watch.ts 发现的），看我自己填了、改了哪些题（PLAN「字段映射与 LLM 答题 → 记下我自己填的答案」）：
//   - Fill 没填、我自己填的（或者没点 Fill、我全自己填的）：Fill 下次会查答案库的题，记下来等我在 side panel 里确认
//   - Fill 从答案库 / Claude 的答案填的，我改掉了（没点 Fill、我填的和答案库里的不一样也算）：也记下来，确认后换掉答案库里的
//   - Fill 照规则 / profile 填的，我改掉了：答案库管不到（规则有值时不查答案库），记成要修的问题（corrected），跟着页面存下来
// 不记：上传、勾选框、多选、经历 / 教育块里的题（照 profile 填）、页面上本来就有的值、同意类、薪资、
// 敏感题（工作授权、EEO、背景调查：只按 profile 里的事实答，规则认不出就是规则要改）、和这家公司 / 这个岗位有关的题。
// 只读页面，不写；在点击的当下同步算完（页面马上要换走）。

import type { FieldDescriptor, JobMeta } from '@/lib/adapters/types';
import type { PageProblem } from '@/lib/capture/problems';
import { whyNotSaved } from '@/lib/fill/answers';
import { currentValue, type FillReport } from '@/lib/fill/fillForm';
import { consultsAnswers, matchField } from '@/lib/mapping/fieldMatcher';
import { answerKey, normLabel } from '@/lib/mapping/rules';
import { sensitiveCategory } from '@/lib/mapping/sensitive';
import type { Profile } from '@/utils/profile';

/** typed = Fill 没填、我填的；corrected = 答案库 / Claude 的答案我改掉了（was 是原来的答案） */
export type LearnedHow = 'typed' | 'corrected';

export type LearnedInput = { label: string; description?: string; answer: string; how: LearnedHow; was?: string };

export type LearnResult = { answers: LearnedInput[]; corrections: PageProblem[] };

/** 和 utils/messages.ts 里 learnAnswers 的上限一样 */
export const MAX_LEARNED = 60;
/** 显示在 side panel 的提醒里（“City” went wrong on 3 applications (…)），所以对我说 you */
export const CORRECTED_REASON = 'you changed what Fill wrote from a rule or the profile';

export function answersToLearn({
  fields,
  report,
  profile,
  job,
}: {
  /** 页面上现在的题（adapter.collectFields） */
  fields: readonly FieldDescriptor[];
  /** 这一页最近一次 Fill 的结果；没点 Fill 是 undefined */
  report: FillReport | undefined;
  profile: Profile;
  job: Pick<JobMeta, 'company' | 'title'>;
}): LearnResult {
  const before = new Map(report?.fields.map((r) => [r.field.el, r]));
  const answers = new Map<string, LearnedInput>();
  const corrections: PageProblem[] = [];
  const learnable = (field: FieldDescriptor) =>
    consultsAnswers(field, profile) && !whyNotSaved(field, 'other', job) && !sensitiveCategory(normLabel(field.label));
  const remember = (field: FieldDescriptor, answer: string, how: LearnedHow, was?: string) => {
    const key = answerKey(field.label, field.description);
    if (!key || answers.has(key)) return;
    answers.set(key, {
      label: field.label.slice(0, 2000),
      ...(field.description ? { description: field.description.slice(0, 4000) } : {}),
      answer: answer.slice(0, 20_000),
      how,
      ...(was !== undefined ? { was: was.slice(0, 20_000) } : {}),
    });
  };

  for (const field of fields) {
    if (field.entry || field.kind === 'file' || field.kind === 'checkbox' || field.multiple) continue;
    const now = currentValue(field);
    if (now === undefined) continue;
    const result = before.get(field.el);
    if (result && result.status !== 'unfilled' && same(now, result.value)) continue; // Fill 写的、本来就有的，我没动

    if (result?.status === 'kept') {
      // 页面上本来就有的值（网站记着上次申请时填的、浏览器自动填的），我改了：和我自己填的一样
      if (learnable(field)) remember(field, now, 'typed');
    } else if (result?.status === 'filled') {
      const fromLibrary = result.match?.source === 'answers' || result.answered === true;
      if (fromLibrary && learnable(field)) {
        remember(field, now, 'corrected', result.value);
      } else if (!fromLibrary) {
        corrections.push({
          label: field.label.slice(0, 300),
          reason: CORRECTED_REASON,
          kind: 'corrected',
          detail: `Fill wrote "${clip(result.value ?? '')}"; you changed it to "${clip(now)}"`,
        });
      }
    } else if (learnable(field)) {
      // Fill 没填上的；或者这一页没点 Fill（后来才出现的题也是）：答案库里有这道题的，和库里不一样才记
      const saved = result ? undefined : savedAnswer(field, profile);
      if (saved === undefined) remember(field, now, 'typed');
      else if (!same(now, saved)) remember(field, now, 'corrected', saved);
    }
  }
  return { answers: [...answers.values()].slice(0, MAX_LEARNED), corrections: corrections.slice(0, 100) };
}

/** 答案库里这道题的答案（learnable 的题 matchField 只可能从答案库找到） */
function savedAnswer(field: FieldDescriptor, profile: Profile): string | undefined {
  const match = matchField(field, profile);
  return match?.source === 'answers' && match.value.type === 'text' ? match.value.text : undefined;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

function same(a: string, b: string | undefined): boolean {
  return b !== undefined && squash(a) === squash(b);
}

function clip(s: string): string {
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
}

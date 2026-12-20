// 浮层上显示的文字（纯函数，单元测试直接测）。

import type { ResumeChoice } from '@/lib/docs/pickResume';
import type { FieldResult, FillReport, ResumeResult } from '@/lib/fill/fillForm';
import type { HighlightState } from './highlight';

export type Note = { text: string; warn: boolean };

/** 简历下拉框下面的说明：为什么默认选了这一份 */
export function resumeHint(choice: ResumeChoice | undefined, resumeCount: number): Note {
  if (resumeCount === 0) return { text: 'No resume saved yet: add one in Settings.', warn: true };
  if (!choice) return { text: 'Could not pick a resume for this title: choose one.', warn: true };
  switch (choice.reason) {
    case 'queue':
      return { text: 'Chosen in the queue.', warn: false };
    case 'title':
      return { text: `Matched: ${choice.matched.join(', ')}`, warn: false };
    case 'default':
      return { text: 'Default resume (no tag matched the title).', warn: false };
    case 'only':
      return { text: 'Your only resume.', warn: false };
  }
}

export function fillSummary(report: FillReport): string {
  const count = (status: FieldResult['status']) => report.fields.filter((r) => r.status === status).length;
  const answered = report.fields.filter((r) => r.answered).length;
  const fromClaude = answered > 0 ? ` (${answered} from Claude)` : '';
  return `Filled ${count('filled')}${fromClaude} · already had a value ${count('kept')} · not filled ${count('unfilled')}`;
}

export type ResultSection = { title: string; results: FieldResult[]; detail: (r: FieldResult) => string };

/** 浮层里的结果列表：没填的、填好后被页面改掉又写回的、从答案库填的、填了的敏感题；空的列表不显示 */
export function resultSections(report: FillReport): ResultSection[] {
  const pick = (test: (r: FieldResult) => boolean) => report.fields.filter(test);
  const value = (r: FieldResult) => r.value ?? '';
  const sections: ResultSection[] = [
    // 还没同意的仲裁协议另外列在 “Arbitration agreements” 里（overlay.ts），这里不重复
    {
      title: 'Not filled',
      results: pick((r) => r.status === 'unfilled' && r.consent !== 'arbitration'),
      detail: (r) => r.reason ?? '',
    },
    {
      title: 'Changed by the page after reading your resume, written back',
      results: pick((r) => r.status === 'filled' && r.restored === true),
      detail: value,
    },
    {
      // 答案库里我确认过的答案（敏感题的列在下面那组）
      title: 'From your saved answers',
      results: pick((r) => r.status === 'filled' && r.match?.source === 'answers' && r.sensitive === undefined),
      detail: value,
    },
    {
      // 选了“同意”的同意类题：自动同意的确认类，和我在面板里点了同意的仲裁协议
      title: 'Agreed: check them',
      results: pick((r) => r.status === 'filled' && r.match?.source === 'consent'),
      detail: value,
    },
    {
      title: 'Sensitive answers: check them',
      results: pick((r) => r.status === 'filled' && r.sensitive !== undefined),
      detail: value,
    },
  ];
  return sections.filter((s) => s.results.length > 0);
}

export function resumeNote(resume: ResumeResult): Note {
  switch (resume.status) {
    case 'uploaded':
      return { text: `Resume uploaded: ${resume.fileName}`, warn: false };
    case 'kept':
      return { text: `Resume already attached: ${resume.fileName}`, warn: false };
    case 'none':
      return { text: 'No resume chosen: nothing uploaded.', warn: true };
    case 'no-input':
      return { text: 'No resume upload box found on this page.', warn: true };
    case 'unconfirmed':
    case 'error':
      return { text: `Resume ${resume.fileName}: ${resume.reason}`, warn: true };
  }
}

const STATE_TEXT: Record<HighlightState, string> = {
  found: 'recognized',
  filled: 'filled',
  kept: 'already had a value',
  unfilled: 'not filled',
  answered: 'answered by Claude, checked by you',
};

/** 高亮字段的 title：题目、状态、匹配到的 profile key 或没填的原因 */
export function fieldTip(label: string, state: HighlightState, detail?: { key?: string; reason?: string }): string {
  const parts = [`${STATE_TEXT[state]}`];
  if (detail?.key) parts.push(detail.key);
  if (detail?.reason) parts.push(detail.reason);
  return `${label || '(no label)'}\n[autofill] ${parts.join(' · ')}`;
}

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
  return `Filled ${count('filled')} · already had a value ${count('kept')} · not filled ${count('unfilled')}`;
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
};

/** 高亮字段的 title：题目、状态、匹配到的 profile key 或没填的原因 */
export function fieldTip(label: string, state: HighlightState, detail?: { key?: string; reason?: string }): string {
  const parts = [`${STATE_TEXT[state]}`];
  if (detail?.key) parts.push(detail.key);
  if (detail?.reason) parts.push(detail.reason);
  return `${label || '(no label)'}\n[autofill] ${parts.join(' · ')}`;
}

// 浮层上显示的文字（纯函数，单元测试直接测）。

import type { ResumeChoice } from '@/lib/docs/pickResume';
import { SAME_COMPANY_DAYS, SAME_COMPANY_LIMIT } from '@/lib/queue/sameCompany';
import type { CompanyHistory } from '@/utils/messages';
import type { EntryNote } from '@/lib/fill/entries';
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

/** 浮层上关于这家公司的提醒：这个岗位已经交过；最近同一家公司投得太多（列出来是哪几个） */
export type CompanyNotes = {
  submitted?: string;
  recent?: { heading: string; items: string[]; hint: string };
};

/** 没什么要提醒的返回 undefined。日期按英文写（浮层是英文的） */
export function companyNotes(company: string, history: CompanyHistory | undefined): CompanyNotes | undefined {
  if (!history) return undefined;
  const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
  const notes: CompanyNotes = {};
  if (history.submittedAt !== undefined) notes.submitted = `You already submitted this job on ${day.format(history.submittedAt)}.`;
  const n = history.others.length;
  if (n >= SAME_COMPANY_LIMIT) {
    notes.recent = {
      heading: `You filled or submitted ${n} other jobs at ${company} in the last ${SAME_COMPANY_DAYS} days:`,
      items: history.others.map((o) =>
        o.status === 'submitted' ? `${o.title} · submitted ${day.format(o.at)}` : `${o.title} · filled ${day.format(o.at)}, not submitted`,
      ),
      hint: 'Some companies limit how many applications they accept: apply to the ones that fit best.',
    };
  }
  return notes.submitted || notes.recent ? notes : undefined;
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
      // 我几乎不改的题型，没等我点 Apply 就写了（lib/llm/trust.ts）
      title: 'Written by Claude without asking: check them',
      results: pick((r) => r.status === 'filled' && r.auto === true),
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

/** 经历 / 教育块（Workday）：Fill 点 Add 加了几块；profile 里还有几条没加上块（为什么） */
export function entryNotes(entries: readonly EntryNote[] = []): Note[] {
  return entries.map(({ section, added, missing, reason }) => {
    const done = added > 0 ? `added ${added} block${added === 1 ? '' : 's'} from your profile` : '';
    if (missing === 0) return { text: `${section}: ${done}`, warn: false };
    const left = `${missing} more in your profile ${missing === 1 ? 'has' : 'have'} no block${reason ? ` (${reason})` : ''}`;
    return { text: `${section}: ${done ? `${done}; ` : ''}${left}`, warn: true };
  });
}

/** multiStep：表单分好几步（Workday），简历框只在其中一步，别的步骤没有是正常的，不提 */
export function resumeNote(resume: ResumeResult, multiStep = false): Note | undefined {
  switch (resume.status) {
    case 'uploaded':
      return { text: `Resume uploaded: ${resume.fileName}`, warn: false };
    case 'kept':
      return { text: `Resume already attached: ${resume.fileName}`, warn: false };
    case 'none':
      return { text: 'No resume chosen: nothing uploaded.', warn: true };
    case 'no-input':
      return multiStep ? undefined : { text: 'No resume upload box found on this page.', warn: true };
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
export function fieldTip(label: string, state: HighlightState, detail?: { key?: string; reason?: string; auto?: boolean }): string {
  const parts = [detail?.auto ? 'answered by Claude, not checked yet' : STATE_TEXT[state]];
  if (detail?.key) parts.push(detail.key);
  if (detail?.reason) parts.push(detail.reason);
  return `${label || '(no label)'}\n[autofill] ${parts.join(' · ')}`;
}

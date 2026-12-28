// 记下一次投递：popup 的 “I applied to this job”（先填好这一页上认出来的）和岗位页的 “Add application”（全部自己写）共用。

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { announceApplicationsChange } from '@/lib/applications/changes';
import type { Prefill } from '@/lib/applications/prefill';
import { boardJobUrl } from '@/lib/applications/readPage';
import { SOURCE_LABEL, isSource, sourceChoices } from '@/lib/applications/source';
import { exportApplicationsCsv } from '@/lib/background/autoExport';
import { addSubmitted, undoSubmitted, type SubmittedResult } from '@/utils/db';
import { Button, INPUT, Status, errorMessage } from './components';

const FIELD = `${INPUT} w-full bg-white`;

/** 本地日期 "YYYY-MM-DD"（<input type=date> 的格式） */
export function localDate(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** 今天的记现在的时间；以前的只知道是哪天，记那天中午 */
export function submittedAtFrom(date: string, now: number): number {
  return !date || date === localDate(now) ? now : new Date(`${date}T12:00:00`).getTime();
}

export function ApplicationForm({
  initial,
  full = false,
  onSaved,
  children,
}: {
  initial?: Prefill | undefined;
  /** 投递页：链接、日期、备注也能写 */
  full?: boolean;
  onSaved(result: SubmittedResult): void;
  /** Save 旁边的按钮（Cancel） */
  children?: ReactNode;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const today = localDate(Date.now());
  // popup 里都认出来了：焦点直接放在 Save 上，按回车就行
  const ready = !full && Boolean(initial?.company && initial.title);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    const source = text('source');
    setBusy(true);
    setError('');
    try {
      const company = text('company');
      const title = text('title');
      if (!company || !title) throw new Error('Company and job title are both needed.');
      const link = text('url');
      const result = await addSubmitted({
        url: full ? link && (boardJobUrl(link) ?? link) : initial?.url,
        company,
        title,
        source: isSource(source) ? source : undefined,
        notes: text('notes') || undefined,
        submittedAt: submittedAtFrom(text('date'), Date.now()),
        addedBy: 'me',
      });
      announceApplicationsChange();
      void exportApplicationsCsv();
      onSaved(result);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const label = (name: string, text: string, control: ReactNode) => (
    <div className="space-y-1">
      <label htmlFor={`${id}-${name}`} className="block font-medium">
        {text}
      </label>
      {control}
    </div>
  );

  return (
    <form className="space-y-3" aria-label="Record an application" onSubmit={(e) => void save(e)}>
      {label(
        'company',
        'Company',
        <input id={`${id}-company`} name="company" required maxLength={300} defaultValue={initial?.company} autoFocus={!ready} className={FIELD} />,
      )}
      {label(
        'title',
        'Job title',
        <input id={`${id}-title`} name="title" required maxLength={300} defaultValue={initial?.title} className={FIELD} />,
      )}
      {label(
        'source',
        'How you found it',
        <select id={`${id}-source`} name="source" defaultValue={initial?.source ?? ''} className={FIELD}>
          <option value="">Not set</option>
          {sourceChoices(initial?.source).map((source) => (
            <option key={source} value={source}>
              {SOURCE_LABEL[source]}
            </option>
          ))}
        </select>,
      )}
      {full && (
        <>
          {label(
            'url',
            'Link (optional)',
            <input id={`${id}-url`} name="url" type="url" pattern="https?://.+" title="A link that starts with https://" className={FIELD} />,
          )}
          {label(
            'date',
            'Date you applied',
            <input id={`${id}-date`} name="date" type="date" required max={today} defaultValue={today} className={FIELD} />,
          )}
          {label(
            'notes',
            'Notes (optional)',
            <textarea id={`${id}-notes`} name="notes" rows={3} maxLength={2000} className={FIELD} />,
          )}
        </>
      )}
      <div role="status">
        <Status message={error ? { tone: 'error', text: error } : null} />
      </div>
      <div className="flex justify-end gap-2">
        {children}
        <Button type="submit" variant="primary" disabled={busy} autoFocus={ready}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** 记下以后的那句话，加上撤回 */
export function SavedApplication({ result, onUndone }: { result: SubmittedResult; onUndone(): void }) {
  const [error, setError] = useState('');
  const { record, outcome } = result;
  const name = `${record.title} at ${record.company}`;
  const day = new Date(record.submittedAt ?? record.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const text =
    outcome === 'already' ? `Already recorded: ${name}, submitted ${day}.` : `Recorded as submitted: ${name}, ${day}.`;

  async function undo() {
    try {
      await undoSubmitted(record.id);
      announceApplicationsChange();
      void exportApplicationsCsv();
      onUndone();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Status message={error ? { tone: 'error', text: error } : { tone: outcome === 'already' ? 'info' : 'ok', text }} />
      {outcome !== 'already' && (
        <Button small onClick={() => void undo()}>
          Undo
        </Button>
      )}
    </div>
  );
}

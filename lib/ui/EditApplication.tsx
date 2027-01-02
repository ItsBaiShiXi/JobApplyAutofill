// 投递页的 Edit：改公司、职位、投的日期、备注。来源和进展直接在列表里选。

import { useEffect, useId, useRef, type FormEvent } from 'react';
import { appliedAt } from '@/lib/applications/stats';
import type { ApplicationEdit, ApplicationRecord } from '@/utils/db';
import { localDate, submittedAtFrom } from '@/lib/applications/date';
import { Button, INPUT } from './components';

const FIELD = `${INPUT} w-full bg-white`;

export function EditApplication({
  record,
  onSave,
  onClose,
}: {
  record: ApplicationRecord;
  onSave(edit: ApplicationEdit): void;
  onClose(): void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const date = localDate(appliedAt(record));

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    const picked = text('date');
    onSave({
      company: text('company') || record.company, // 只打了空格的不算
      title: text('title') || record.title,
      notes: text('notes') || undefined,
      // 日期没改就不动：记着的还有几点几分
      ...(picked && picked !== date ? { submittedAt: submittedAtFrom(picked, Date.now()) } : {}),
    });
    dialog.current?.close(); // 焦点回到打开它的 Edit 按钮
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
      className="m-auto w-96 max-w-[calc(100vw-2rem)] rounded-lg p-6 shadow-xl backdrop:bg-slate-900/40"
    >
      <h1 id={`${id}-heading`} className="mb-4 text-base font-semibold">
        Edit application
      </h1>
      <form className="space-y-3" onSubmit={save}>
        <div className="space-y-1">
          <label htmlFor={`${id}-company`} className="block font-medium">
            Company
          </label>
          <input id={`${id}-company`} name="company" required maxLength={300} defaultValue={record.company} className={FIELD} />
        </div>
        <div className="space-y-1">
          <label htmlFor={`${id}-title`} className="block font-medium">
            Job title
          </label>
          <input id={`${id}-title`} name="title" required maxLength={300} defaultValue={record.title} className={FIELD} />
        </div>
        {record.status === 'submitted' && (
          <div className="space-y-1">
            <label htmlFor={`${id}-date`} className="block font-medium">
              Date you applied
            </label>
            <input id={`${id}-date`} name="date" type="date" required max={localDate(Date.now())} defaultValue={date} className={FIELD} />
          </div>
        )}
        <div className="space-y-1">
          <label htmlFor={`${id}-notes`} className="block font-medium">
            Notes
          </label>
          <textarea id={`${id}-notes`} name="notes" rows={4} maxLength={2000} defaultValue={record.notes} className={FIELD} />
        </div>
        <div className="flex justify-end gap-2">
          <Button onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </div>
      </form>
    </dialog>
  );
}

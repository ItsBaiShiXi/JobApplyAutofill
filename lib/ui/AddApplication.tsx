// 投递页的 “Add application”：HR 邮件、朋友直接递的这类没有申请页的投递，自己写一条。

import { useRef, useState } from 'react';
import type { SubmittedResult } from '@/utils/db';
import { ApplicationForm, SavedApplication } from './ApplicationForm';
import { Button } from './components';

export function useAddApplication() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [round, setRound] = useState(0); // 每次打开都是一张空表
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<SubmittedResult>();

  const button = (
    <Button
      onClick={() => {
        setRound((n) => n + 1);
        setOpen(true);
        dialog.current?.showModal();
      }}
    >
      Add application
    </Button>
  );

  const element = (
    <>
      <div role="status">{result && <SavedApplication key={round} result={result} onUndone={() => setResult(undefined)} />}</div>
      <dialog
        ref={dialog}
        aria-labelledby="add-application-title"
        onClose={() => setOpen(false)}
        className="m-auto w-96 max-w-[calc(100vw-2rem)] rounded-lg p-6 shadow-xl backdrop:bg-slate-900/40"
      >
        <h1 id="add-application-title" className="mb-1 text-base font-semibold">
          Add an application
        </h1>
        <p className="mb-4 text-slate-500">For jobs you applied to somewhere else: by email, through a friend, on LinkedIn.</p>
        {open && (
          <ApplicationForm
            key={round}
            full
            onSaved={(saved) => {
              setResult(saved);
              dialog.current?.close();
            }}
          >
            <Button onClick={() => dialog.current?.close()}>Cancel</Button>
          </ApplicationForm>
        )}
      </dialog>
    </>
  );
  return { button, element };
}

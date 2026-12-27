// 粘贴导入：在 Duet 里复制每天的职位推送，这里点一下（或者在页面上按 Ctrl+V）就进队列（lib/queue/pasteJobs.ts）。

import { useEffect } from 'react';
import type { ParsedJobs } from '@/lib/queue/importJobs';
import { parsePastedJobs } from '@/lib/queue/pasteJobs';
import { Button } from './components';

/** 剪贴板里的网页格式和纯文字（manifest 的 clipboardRead：不弹窗问） */
async function readClipboard(): Promise<{ html: string; text: string }> {
  const read = async (type: string) => {
    for (const item of items) if (item.types.includes(type)) return (await item.getType(type)).text();
    return '';
  };
  const items = await navigator.clipboard.read();
  return { html: await read('text/html'), text: await read('text/plain') };
}

export function PasteJobs({
  busy,
  importParsed,
  className,
}: {
  busy: boolean;
  importParsed: (read: () => Promise<ParsedJobs>) => Promise<void>;
  className?: string;
}) {
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      // 在输入框里粘贴的是给输入框的。正忙着时粘贴的也照样导入，不能悄悄丢掉（写队列是一个事务，不会互相打断）
      if (e.target instanceof Element && e.target.closest('input, textarea')) return;
      const html = e.clipboardData?.getData('text/html') ?? '';
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!html && !text) return;
      e.preventDefault();
      void importParsed(async () => parsePastedJobs({ html, text }));
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [importParsed]);

  return (
    <Button
      className={className}
      disabled={busy}
      aria-describedby="paste-hint"
      onClick={() => void importParsed(async () => parsePastedJobs(await readClipboard()))}
    >
      Paste jobs
    </Button>
  );
}

export function PasteHint() {
  return (
    <p id="paste-hint" className="text-xs text-slate-500">
      Copy the whole message with today&apos;s jobs from Claude Duet, then press Paste jobs (or Ctrl+V on this page). Jobs
      already in the queue are left as they are.
    </p>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { onPagesChange, refreshPagesBadge } from '@/lib/capture/badge';
import { buildPagesExport, gzipJson, pagesFileName } from '@/lib/capture/exportPages';
import { reminderFor, reminderText } from '@/lib/capture/summary';
import { listPages, markPagesExported, pagesToExport, type SavedPage } from '@/utils/db';
import { Button, errorMessage, type StatusMessage } from './components';
import { downloadBlob } from './download';

// side panel 的 Export 里：自动存下来的页面（lib/capture/）。该导出了（存够 100 份，或者同一个问题在 3 次申请里都出现）
// 就在按钮上面说一声，工具栏图标上也有 “!”。导出的是上次导出以后存的那些，导出完提醒清掉。
// 结果显示在 side panel 共用的那一行状态里（run，和队列的按钮一样）。
export function SavedPagesExport({
  busy,
  run,
}: {
  busy: boolean;
  run: (action: () => Promise<StatusMessage>) => Promise<void>;
}) {
  const [pages, setPages] = useState<SavedPage[] | null>(null); // null = 还在读
  const [readError, setReadError] = useState('');

  const reload = useCallback(async () => {
    try {
      setPages(await listPages());
      setReadError('');
    } catch (e) {
      setReadError(`Could not read the saved pages: ${errorMessage(e)}`);
    }
  }, []);

  useEffect(() => {
    void reload();
    return onPagesChange(() => void reload());
  }, [reload]);

  async function exportPages(): Promise<StatusMessage> {
    const rows = await pagesToExport();
    if (rows.length === 0) return { tone: 'info', text: 'No new pages to export.' };
    const name = pagesFileName();
    downloadBlob(name, await gzipJson(buildPagesExport(rows)));
    await markPagesExported(rows.map((r) => r.page.id));
    await refreshPagesBadge();
    await reload();
    return { tone: 'ok', text: `Exported ${rows.length} saved pages to ${name} in your Downloads folder.` };
  }

  const pending = pages?.filter((p) => p.exportedAt === 0).length ?? 0;
  const reminder = pages ? reminderFor(pages) : undefined;
  const count = readError || (pages === null ? 'Reading the saved pages…' : `${pending} new since your last export.`);
  return (
    <>
      {reminder && (
        <p id="pages-reminder" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">
          {reminderText(reminder)}
        </p>
      )}
      <Button
        disabled={busy || pending === 0}
        aria-describedby={reminder ? 'pages-reminder pages-hint' : 'pages-hint'}
        onClick={() => void run(exportPages)}
      >
        Export saved pages
      </Button>
      <p id="pages-hint" className="text-xs text-slate-500">
        {count} Pages are saved when you open a dropdown list, press Next or Submit, and after Fill, so the fill rules can
        be fixed. They include what you typed: keep the file to yourself.
      </p>
    </>
  );
}

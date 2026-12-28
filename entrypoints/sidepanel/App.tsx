import { useState, type ChangeEvent } from 'react';
import { CSV_FILE_NAME, applicationsCsv } from '@/lib/queue/exportCsv';
import { parseJobsFile } from '@/lib/queue/importJobs';
import { openListPage } from '@/lib/queue/open';
import { STATUSES, STATUS_LABEL, exportSummary, jobName } from '@/lib/queue/text';
import { Button, type StatusMessage } from '@/lib/ui/components';
import { downloadText } from '@/lib/ui/download';
import { ImportResult } from '@/lib/ui/ImportResult';
import { JobActions } from '@/lib/ui/JobActions';
import { JobsFeed } from '@/lib/ui/JobsFeed';
import { LearnedAnswers } from '@/lib/ui/LearnedAnswers';
import { PasteHint, PasteJobs } from '@/lib/ui/PasteJobs';
import { SavedPagesExport } from '@/lib/ui/SavedPagesExport';
import { Keys, useShortcut } from '@/lib/ui/shortcuts';
import { useQueue, type Run } from '@/lib/ui/useQueue';
import { listApplications, type QueueItem, type QueueStatus } from '@/utils/db';

// side panel：岗位队列。粘贴或导入 Duet 找到的岗位、按状态筛选、Open next（按优先级打开下一个，快捷键 Alt+Shift+J）、
// 单条打开 / 跳过 / 移除 / 标成已提交（可撤回）、导出投递记录 applications.csv、导出自动存下来的页面、
// 确认我在申请页上自己填的答案（有待确认的才显示）。在各个标签页之间一直开着。
// 大屏幕上看全部岗位用岗位页（entrypoints/jobs），两边共用 lib/ui/useQueue.ts。

type Filter = 'all' | QueueStatus;

export default function App() {
  const { items, next, message, errorLines, busy, run, importParsed, openNextJob, jobsHeading } = useQueue();
  const [filter, setFilter] = useState<Filter>('all');
  const openNextKeys = useShortcut('open-next');

  async function importFile(e: ChangeEvent<HTMLInputElement>): Promise<void> {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = ''; // 同一个文件改了再选一次也要触发 change
    if (!file) return;
    await importParsed(async () => parseJobsFile(await file.text()));
  }

  async function exportApplications(): Promise<StatusMessage> {
    const records = await listApplications();
    if (records.length > 0) downloadText(CSV_FILE_NAME, applicationsCsv(records), 'text/csv;charset=utf-8');
    const submitted = records.filter((r) => r.status === 'submitted').length;
    return { tone: records.length > 0 ? 'ok' : 'info', text: exportSummary(records.length, submitted, CSV_FILE_NAME) };
  }

  const shown = items?.filter((i) => filter === 'all' || i.status === filter) ?? [];
  const count = (status: Filter) => (status === 'all' ? (items?.length ?? 0) : (items?.filter((i) => i.status === status).length ?? 0));

  return (
    <main className="space-y-4 p-4 font-sans text-sm text-slate-800">
      <header className="space-y-1">
        <h1 className="text-base font-semibold">Job queue</h1>
        <p className="text-slate-500">Opens the jobs from your search one by one. Fill and submit on each page yourself.</p>
      </header>

      <section className="space-y-2" aria-labelledby="next-heading">
        <h2 id="next-heading" className="sr-only">
          Next job
        </h2>
        <Button
          variant="primary"
          className="w-full"
          disabled={busy || !next}
          aria-describedby="next-job"
          onClick={() => void openNextJob()}
        >
          Open next
        </Button>
        <p id="next-job" className="text-slate-600">
          {items === null ? 'Reading the queue…' : next ? `Next: ${jobName(next)}` : 'Nothing left to open.'}
        </p>
        {openNextKeys && (
          <p className="text-xs text-slate-500">
            Shortcut: <Keys keys={openNextKeys} />, from any tab
          </p>
        )}
        <Button className="w-full" onClick={() => void openListPage('/jobs.html')}>
          See all jobs in a full page
        </Button>
        <Button className="w-full" onClick={() => void openListPage('/applications.html')}>
          See my applications
        </Button>
      </section>

      <JobsFeed />

      <LearnedAnswers busy={busy} run={run} />

      <section className="space-y-2" aria-labelledby="import-heading">
        <h2 id="import-heading" className="font-medium">
          Import
        </h2>
        <PasteJobs busy={busy} importParsed={importParsed} className="w-full" />
        <PasteHint />
        <input
          id="import-file"
          type="file"
          accept="application/json,.json"
          className="peer sr-only"
          disabled={busy}
          aria-describedby="import-hint"
          onChange={(e) => void importFile(e)}
        />
        {/* 原生文件框太不显眼：label 当按钮用；焦点在隐藏的 input 上时给 label 画焦点框 */}
        <label
          htmlFor="import-file"
          className="inline-block cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium hover:bg-slate-50 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-slate-900 peer-disabled:cursor-not-allowed peer-disabled:opacity-40"
        >
          Import jobs (JSON)…
        </label>
        <p id="import-hint" className="text-xs text-slate-500">
          A jobs-YYYY-MM-DD.json file from your job search. Jobs already in the queue are left as they are.
        </p>
      </section>

      <section className="space-y-2" aria-labelledby="export-heading">
        <h2 id="export-heading" className="font-medium">
          Export
        </h2>
        <Button disabled={busy} aria-describedby="export-hint" onClick={() => void run(exportApplications)}>
          Export {CSV_FILE_NAME}
        </Button>
        <p id="export-hint" className="text-xs text-slate-500">
          Every job you filled here and whether you submitted it: for your tracker, and to leave them out of the next job
          search.
        </p>
        <SavedPagesExport busy={busy} run={run} />
      </section>

      <ImportResult message={message} errorLines={errorLines} />

      <section className="space-y-2" aria-labelledby="jobs-heading">
        <h2 id="jobs-heading" ref={jobsHeading} tabIndex={-1} className="font-medium focus:outline-none">
          Jobs
        </h2>
        <search>
          <label htmlFor="status-filter" className="mr-2">
            Show
          </label>
          <select
            id="status-filter"
            name="status"
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            className="rounded-md border border-slate-400 bg-white px-2 py-1"
          >
            <option value="all">All ({count('all')})</option>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABEL[status]} ({count(status)})
              </option>
            ))}
          </select>
        </search>

        {items !== null && items.length === 0 && (
          <p className="text-slate-500">No jobs yet. Paste the jobs from Claude Duet, or import a JSON file.</p>
        )}
        {items !== null && items.length > 0 && shown.length === 0 && (
          <p className="text-slate-500">No jobs with this status.</p>
        )}
        <ul className="space-y-2">
          {shown.map((item) => (
            <li key={item.id}>
              <JobCard item={item} busy={busy} run={run} />
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

function JobCard({ item, busy, run }: { item: QueueItem; busy: boolean; run: Run }) {
  return (
    <article className="space-y-1 rounded-md border border-slate-200 bg-white p-3 shadow-sm">
      <h3 className="font-medium">{item.title}</h3>
      <p className="text-slate-600">
        {item.company}
        {item.location ? ` · ${item.location}` : ''}
      </p>
      <p className="text-xs text-slate-500">
        <span className="font-medium text-slate-700">{STATUS_LABEL[item.status]}</span> · Priority {item.priority}
        {item.resumeId ? ` · Resume: ${item.resumeId}` : ''}
      </p>
      {item.notes && <p className="text-xs whitespace-pre-line text-slate-600">{item.notes}</p>}
      <footer className="pt-1">
        <JobActions item={item} busy={busy} run={run} />
      </footer>
    </article>
  );
}

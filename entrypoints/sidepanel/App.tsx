import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { exportApplicationsCsv } from '@/lib/background/autoExport';
import { onQueueChange } from '@/lib/queue/changes';
import { CSV_FILE_NAME, applicationsCsv } from '@/lib/queue/exportCsv';
import { parseJobsFile, type ImportError } from '@/lib/queue/importJobs';
import { openNext, openQueueItem } from '@/lib/queue/open';
import { STATUSES, STATUS_LABEL, exportSummary, importErrorLines, importSummary, jobName } from '@/lib/queue/text';
import { Button, Status, errorMessage, type StatusMessage } from '@/lib/ui/components';
import { downloadText } from '@/lib/ui/download';
import { LearnedAnswers } from '@/lib/ui/LearnedAnswers';
import { SavedPagesExport } from '@/lib/ui/SavedPagesExport';
import { Keys, useShortcut } from '@/lib/ui/shortcuts';
import {
  compareQueue,
  deleteQueueItem,
  importQueue,
  listApplications,
  listQueue,
  markSubmitted,
  setQueueStatus,
  undoSubmitted,
  type QueueItem,
  type QueueStatus,
} from '@/utils/db';

// side panel：岗位队列。导入 Duet 的 JSON、按状态筛选、Open next（按优先级打开下一个，快捷键 Alt+Shift+J）、
// 单条打开 / 跳过 / 移除 / 标成已提交（可撤回）、导出投递记录 applications.csv、导出自动存下来的页面、
// 确认我在申请页上自己填的答案（有待确认的才显示）。
// 在各个标签页之间一直开着；Fill 记下投递、别处打开岗位、确认页自动标 submitted 时，
// 经 BroadcastChannel 收到通知重新读（lib/queue/changes.ts）。

type Filter = 'all' | QueueStatus;

const SKIPPABLE: ReadonlySet<QueueStatus> = new Set(['queued', 'opened', 'error']);
/** 手动标已提交：确认页认不出来的（Ashby、别的网站）靠它；跳过的先放回队列 */
const SUBMITTABLE: ReadonlySet<QueueStatus> = new Set(['queued', 'opened', 'filled', 'error']);

export default function App() {
  const [items, setItems] = useState<QueueItem[] | null>(null); // null = 还在读
  const [filter, setFilter] = useState<Filter>('all');
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const [errorLines, setErrorLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const jobsHeading = useRef<HTMLHeadingElement>(null);
  const openNextKeys = useShortcut('open-next');

  const reload = useCallback(async () => {
    try {
      setItems((await listQueue()).sort(compareQueue));
    } catch (e) {
      setMessage({ tone: 'error', text: `Could not read the queue: ${errorMessage(e)}` });
    }
  }, []);

  useEffect(() => {
    void reload();
    return onQueueChange(() => void reload());
  }, [reload]);

  /** 做完一件事：重新读；点的按钮跟着那一条消失了，焦点放到列表标题上，别掉到页面最上面 */
  async function after(text: StatusMessage): Promise<void> {
    setMessage(text);
    await reload();
    requestAnimationFrame(() => {
      if (!document.activeElement || document.activeElement === document.body) jobsHeading.current?.focus();
    });
  }

  async function run(action: () => Promise<StatusMessage>): Promise<void> {
    setBusy(true);
    try {
      await after(await action());
    } catch (e) {
      setMessage({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function importFile(e: ChangeEvent<HTMLInputElement>): Promise<void> {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = ''; // 同一个文件改了再选一次也要触发 change
    if (!file) return;
    setErrorLines([]);
    await run(async () => {
      const { jobs, errors } = parseJobsFile(await file.text());
      const result = jobs.length > 0 ? await importQueue(jobs) : undefined;
      setErrorLines(importErrorLines(errors));
      const imported = (result?.added ?? 0) + (result?.alreadyApplied ?? 0);
      return { tone: errors.length > 0 ? 'warn' : imported > 0 ? 'ok' : 'info', text: importSummary(result, errors) };
    });
  }

  async function exportApplications(): Promise<StatusMessage> {
    const records = await listApplications();
    if (records.length > 0) downloadText(CSV_FILE_NAME, applicationsCsv(records), 'text/csv;charset=utf-8');
    const submitted = records.filter((r) => r.status === 'submitted').length;
    return { tone: records.length > 0 ? 'ok' : 'info', text: exportSummary(records.length, submitted, CSV_FILE_NAME) };
  }

  const next = items?.filter((i) => i.status === 'queued')[0]; // 已经按 compareQueue 排好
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
          onClick={() =>
            void run(async () => {
              const opened = await openNext();
              return opened
                ? { tone: 'ok', text: `Opened ${jobName(opened)}.` }
                : { tone: 'info', text: 'Nothing left to open.' };
            })
          }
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
      </section>

      <LearnedAnswers busy={busy} run={run} />

      <section className="space-y-2" aria-labelledby="import-heading">
        <h2 id="import-heading" className="font-medium">
          Import
        </h2>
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

      {/* 一直在页面里，内容变了读屏软件才会念 */}
      <div role="status" className="space-y-1">
        <Status message={message} />
        {errorLines.length > 0 && (
          <ul className="list-inside list-disc text-xs text-amber-700">
            {errorLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </div>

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
          <p className="text-slate-500">No jobs yet. Import the JSON file from your job search.</p>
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

function JobCard({
  item,
  busy,
  run,
}: {
  item: QueueItem;
  busy: boolean;
  run: (action: () => Promise<StatusMessage>) => Promise<void>;
}) {
  const name = jobName(item);
  // 按钮的可见文字一样（Open、Skip……），读屏软件的按钮列表里分不清是哪一条：补上看不见的岗位名
  const which = <span className="sr-only"> {name}</span>;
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
      <footer className="flex flex-wrap gap-2 pt-1">
        <Button
          small
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await openQueueItem(item);
              return { tone: 'ok', text: `Opened ${name}.` };
            })
          }
        >
          Open{which}
        </Button>
        {item.status === 'skipped' ? (
          <Button
            small
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await setQueueStatus(item.id, 'queued');
                return { tone: 'ok', text: `Back in the queue: ${name}.` };
              })
            }
          >
            Back to queue{which}
          </Button>
        ) : (
          SKIPPABLE.has(item.status) && (
            <Button
              small
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await setQueueStatus(item.id, 'skipped');
                  return { tone: 'ok', text: `Skipped ${name}.` };
                })
              }
            >
              Skip{which}
            </Button>
          )
        )}
        {SUBMITTABLE.has(item.status) && (
          <Button
            small
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await markSubmitted(item.url, { onlyFilled: false });
                void exportApplicationsCsv();
                return { tone: 'ok', text: `Marked submitted: ${name}.` };
              })
            }
          >
            Mark submitted{which}
          </Button>
        )}
        {item.status === 'submitted' && (
          <Button
            small
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const restored = await undoSubmitted(item.url);
                void exportApplicationsCsv();
                return restored
                  ? { tone: 'ok', text: `${name}: back to ${STATUS_LABEL[restored]}.` }
                  : { tone: 'info', text: `${name} was not marked submitted.` };
              })
            }
          >
            Undo submitted{which}
          </Button>
        )}
        <Button
          small
          variant="danger"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await deleteQueueItem(item.id);
              return { tone: 'ok', text: `Removed ${name}.` };
            })
          }
        >
          Remove{which}
        </Button>
      </footer>
    </article>
  );
}

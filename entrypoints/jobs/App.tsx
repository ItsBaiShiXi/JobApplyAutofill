import { useState } from 'react';
import { STATUSES, STATUS_LABEL, jobName, siteName } from '@/lib/queue/text';
import { matchesStatus, matchesText, sortJobs, type Sort, type SortKey, type StatusFilter } from '@/lib/queue/view';
import { Button, INPUT } from '@/lib/ui/components';
import { ImportResult } from '@/lib/ui/ImportResult';
import { JobActions } from '@/lib/ui/JobActions';
import { JobsFeed } from '@/lib/ui/JobsFeed';
import { PasteHint, PasteJobs } from '@/lib/ui/PasteJobs';
import { Keys, useShortcut } from '@/lib/ui/shortcuts';
import { useQueue, type Run } from '@/lib/ui/useQueue';
import type { QueueItem, QueueStatus } from '@/utils/db';

// 岗位页（jobs.html，可以收藏）：在大屏幕上看全部岗位。粘贴 Duet 的推送、搜索、按状态筛选、按列排序，
// 打开 / 跳过 / 标成已提交都和 side panel 一样（lib/ui/useQueue.ts、JobActions.tsx），两边开着会互相更新。

const FILTERS: readonly { value: StatusFilter; label: string }[] = [
  { value: 'todo', label: 'To do' },
  { value: 'all', label: 'All' },
  ...STATUSES.map((status) => ({ value: status, label: STATUS_LABEL[status] })),
];

const STATUS_TONE: Record<QueueStatus, string> = {
  queued: 'bg-blue-50 text-blue-800',
  opened: 'bg-amber-50 text-amber-800',
  filled: 'bg-violet-50 text-violet-800',
  submitted: 'bg-green-50 text-green-800',
  skipped: 'bg-slate-100 text-slate-600',
  error: 'bg-red-50 text-red-800',
};

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

export default function App() {
  const { items, next, message, errorLines, busy, run, importParsed, openNextJob, jobsHeading } = useQueue();
  const [filter, setFilter] = useState<StatusFilter>('todo');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>();
  const openNextKeys = useShortcut('open-next');

  const all = items ?? [];
  const shown = sortJobs(
    all.filter((i) => matchesStatus(i, filter) && matchesText(i, query)),
    sort,
  );
  const count = (value: StatusFilter) => all.filter((i) => matchesStatus(i, value)).length;

  const header = (key: SortKey, label: string) => {
    const direction = sort?.key === key ? (sort.descending ? 'descending' : 'ascending') : undefined;
    return (
      <th scope="col" aria-sort={direction}>
        <button
          type="button"
          aria-description="Sortable"
          onClick={() => setSort({ key, descending: direction === 'ascending' })}
        >
          {label}
          <span aria-hidden="true" className="sort-arrow">
            ▲
          </span>
        </button>
      </th>
    );
  };

  return (
    <main className="mx-auto max-w-screen-2xl space-y-4 p-6 font-sans text-sm text-slate-800">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">All jobs</h1>
          <p className="text-slate-500">
            {count('queued')} to open · {count('filled')} filled, not submitted · {count('submitted')} submitted
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <PasteJobs busy={busy} importParsed={importParsed} />
          <Button variant="primary" disabled={busy || !next} aria-describedby="next-job" onClick={() => void openNextJob()}>
            Open next
          </Button>
        </div>
      </header>

      <div className="space-y-1">
        <PasteHint />
        <p id="next-job" className="text-xs text-slate-500">
          {items === null ? 'Reading the queue…' : next ? `Next: ${jobName(next)}` : 'Nothing left to open.'}
          {next && openNextKeys && (
            <>
              {' '}
              (<Keys keys={openNextKeys} /> from any tab)
            </>
          )}
        </p>
      </div>

      <JobsFeed editable />

      <ImportResult message={message} errorLines={errorLines} />

      <section className="space-y-3" aria-labelledby="jobs-heading">
        <h2 id="jobs-heading" ref={jobsHeading} tabIndex={-1} className="sr-only">
          Jobs
        </h2>
        <search className="flex flex-wrap items-center gap-3">
          <label>
            <span className="mr-2">Show</span>
            <select
              name="status"
              value={filter}
              onChange={(e) => setFilter(e.target.value as StatusFilter)}
              className="rounded-md border border-slate-400 bg-white px-2 py-1.5"
            >
              {FILTERS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label} ({count(value)})
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mr-2">Search</span>
            <input
              type="search"
              name="query"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="company, title, location, notes"
              className={`${INPUT} w-72 bg-white`}
            />
          </label>
        </search>

        {items !== null && all.length === 0 && (
          <p className="text-slate-500">No jobs yet. Copy today&apos;s jobs from Claude Duet and press Paste jobs.</p>
        )}
        {all.length > 0 && shown.length === 0 && <p className="text-slate-500">No jobs match.</p>}
        {shown.length > 0 && (
          <div className="jobs-table-wrapper rounded-lg border border-slate-200 bg-white shadow-sm">
            <table className="jobs-table" aria-labelledby="jobs-heading">
              <thead>
                <tr>
                  {header('company', 'Job')}
                  <th scope="col">Notes</th>
                  <th scope="col">Site</th>
                  <th scope="col">Resume</th>
                  {header('priority', 'Priority')}
                  {header('status', 'Status')}
                  {header('added', 'Added')}
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((item) => (
                  <JobRow key={item.id} item={item} busy={busy} run={run} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

function JobRow({ item, busy, run }: { item: QueueItem; busy: boolean; run: Run }) {
  const added = new Date(item.addedAt);
  return (
    <tr>
      <th scope="row" className="min-w-56 font-normal">
        <span className="block font-semibold">{item.company}</span>
        <span className="block">{item.title}</span>
        {item.location && <span className="block text-xs text-slate-500">{item.location}</span>}
      </th>
      <td className="max-w-xl text-xs whitespace-pre-line text-slate-600">{item.notes}</td>
      <td data-label="Site" className="text-xs">
        {siteName(item)}
        {/* 认不出的网站浮层不会自己出来（popup 的 Fill this page） */}
        {item.ats === 'other' && <span className="block text-amber-700">Not filled by itself</span>}
      </td>
      <td data-label="Resume" className="text-xs">
        {item.resumeId ?? 'By title'}
      </td>
      <td data-label="Priority">{item.priority}</td>
      <td data-label="Status">
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_TONE[item.status]}`}>
          {STATUS_LABEL[item.status]}
        </span>
      </td>
      <td data-label="Added" className="text-xs whitespace-nowrap">
        <time dateTime={added.toISOString()}>{DAY.format(added)}</time>
      </td>
      <td className="min-w-44">
        <JobActions item={item} busy={busy} run={run} />
      </td>
    </tr>
  );
}

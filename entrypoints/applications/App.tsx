import { useState } from 'react';
import { CSV_FILE_NAME, applicationsCsv } from '@/lib/applications/exportCsv';
import { STAGES, STAGE_LABEL, currentStage, isStage, withStage } from '@/lib/applications/progress';
import { SOURCE_LABEL, isSource, sourceChoices, sourceOf } from '@/lib/applications/source';
import { jobName, siteName } from '@/lib/applications/text';
import {
  PERIODS,
  PERIOD_LABEL,
  appliedAt,
  binApplications,
  inPeriod,
  percent,
  totals,
  totalsBySource,
  type Bin,
  type Period,
  type SourceTotals,
} from '@/lib/applications/stats';
import {
  matchesFilter,
  matchesSearch,
  sortApplications,
  type ApplicationFilter,
  type ApplicationSort,
  type ApplicationSortKey,
} from '@/lib/applications/view';
import { downloadText } from '@/lib/ui/download';
import { useAddApplication } from '@/lib/ui/AddApplication';
import { ApplicationsChart, binName } from '@/lib/ui/ApplicationsChart';
import { Button, INPUT, SELECT, Status } from '@/lib/ui/components';
import { EditApplication } from '@/lib/ui/EditApplication';
import { SortHeader } from '@/lib/ui/SortHeader';
import { useApplications, type Apply } from '@/lib/ui/useApplications';
import {
  deleteApplication,
  editApplication,
  markSubmitted,
  restoreApplication,
  undoSubmitted,
  type ApplicationEdit,
  type ApplicationRecord,
} from '@/utils/db';

// 投递页（applications.html，可以收藏）：投了几个、每天投多少、哪个来源回复多，下面是全部投递的列表。
// 来源、进展（测评 / 面试 / Offer / 拒信）直接在列表里选，每一步都能撤回。
// 最上面的时间范围管整页的数字；搜索和状态只管列表。

const FILTERS: readonly { value: ApplicationFilter; label: string }[] = [
  { value: 'submitted', label: 'All submitted' },
  { value: 'waiting', label: 'Waiting for a reply' },
  ...STAGES.map((stage) => ({ value: stage, label: STAGE_LABEL[stage] })),
  { value: 'filled', label: 'Filled, not submitted' },
];

function dayText(ms: number, now: number): string {
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

export default function App() {
  const { loaded, message, undo, apply, dismiss, heading } = useApplications();
  const [period, setPeriod] = useState<Period>('all');
  const [range, setRange] = useState<Bin>(); // 在图上点了一根柱子
  const [filter, setFilter] = useState<ApplicationFilter>('submitted');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<ApplicationSort>({ key: 'applied', descending: true });
  const [editing, setEditing] = useState<ApplicationRecord>();
  const addApplication = useAddApplication();

  const now = loaded?.now ?? Date.now();
  const all = loaded?.records ?? [];
  const records = all.filter((r) => inPeriod(appliedAt(r), period, now));
  const submitted = records.filter((r) => r.status === 'submitted');
  const { unit, bins } = binApplications(submitted.map(appliedAt), period, now);
  const inRange = records.filter((r) => !range || (appliedAt(r) >= range.start && appliedAt(r) < range.end));
  const count = (value: ApplicationFilter) => inRange.filter((r) => matchesFilter(r, value)).length;
  const shown = sortApplications(
    inRange.filter((r) => matchesFilter(r, filter) && matchesSearch(r, query)),
    sort,
  );
  const filled = records.length - submitted.length;

  const header = (key: ApplicationSortKey, label: string) => (
    <SortHeader sortKey={key} label={label} sort={sort} onSort={setSort} />
  );

  return (
    <main className="mx-auto max-w-screen-2xl space-y-4 p-6 pb-24 font-sans text-sm text-slate-800">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-semibold">My applications</h1>
        <div className="flex flex-wrap items-center gap-3">
          <label>
            <span className="mr-2">Period</span>
            <select
              name="period"
              value={period}
              onChange={(e) => {
                setPeriod(PERIODS.find((p) => p === e.target.value) ?? 'all');
                setRange(undefined);
              }}
              className={SELECT}
            >
              {PERIODS.map((value) => (
                <option key={value} value={value}>
                  {PERIOD_LABEL[value]}
                </option>
              ))}
            </select>
          </label>
          {addApplication.button}
          {all.length > 0 && (
            // 选了时间段也导出全部：是给自己留底的，不是给这一页打印的
            <Button onClick={() => downloadText(CSV_FILE_NAME, applicationsCsv(all), 'text/csv;charset=utf-8')}>Export as CSV</Button>
          )}
        </div>
      </header>

      {addApplication.element}

      {loaded === null && <p className="text-slate-500">Reading your applications…</p>}
      {loaded && all.length === 0 && (
        <p className="text-slate-500">
          No applications yet. They show up here when you submit one, or press Add application for one you sent somewhere else.
        </p>
      )}

      {all.length > 0 && (
        <>
          <Tiles submitted={submitted} now={now} />

          <div className="grid items-start gap-4 lg:grid-cols-3">
            <div className="min-w-0 lg:col-span-2">
              <ApplicationsChart
                bins={bins}
                unit={unit}
                selected={range}
                onSelect={(bin) => {
                  setRange(bin);
                  if (bin) setFilter('submitted'); // 列表和柱子上的数对得上
                }}
              />
            </div>
            <Sources rows={totalsBySource(submitted)} />
          </div>

          {filled > 0 && filter !== 'filled' && (
            <p className="flex flex-wrap items-center gap-2 text-slate-600">
              {filled} filled but not marked submitted.
              <Button
                small
                onClick={() => {
                  setRange(undefined);
                  setQuery('');
                  setFilter('filled');
                  heading.current?.focus();
                }}
              >
                Show {filled === 1 ? 'it' : 'them'}
              </Button>
            </p>
          )}

          <section className="space-y-3" aria-labelledby="applications-heading">
            <h2 id="applications-heading" ref={heading} tabIndex={-1} className="text-base font-semibold focus:outline-none">
              Applications
            </h2>
            <search className="flex flex-wrap items-center gap-3">
              <label>
                <span className="mr-2">Show</span>
                <select
                  name="status"
                  value={filter}
                  onChange={(e) => setFilter(FILTERS.find((f) => f.value === e.target.value)?.value ?? 'submitted')}
                  className={SELECT}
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
                  placeholder="company, title, source, notes"
                  className={`${INPUT} w-72 bg-white`}
                />
              </label>
              {range && (
                <span className="flex items-center gap-2 text-slate-600">
                  Only {binName(range, unit)}
                  <Button small onClick={() => setRange(undefined)}>
                    Show all dates
                  </Button>
                </span>
              )}
            </search>

            {shown.length === 0 && <p className="text-slate-500">No applications match.</p>}
            {shown.length > 0 && (
              <div className="list-table-wrapper rounded-lg border border-slate-200 bg-white shadow-sm">
                <table className="list-table" aria-labelledby="applications-heading">
                  <thead>
                    <tr>
                      {header('company', 'Job')}
                      {header('applied', filter === 'filled' ? 'Filled' : 'Applied')}
                      {header('source', 'Source')}
                      {header('progress', 'Progress')}
                      <th scope="col">Notes</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((record) => (
                      <ApplicationRow key={record.id} record={record} now={now} apply={apply} onEdit={() => setEditing(record)} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {editing && (
        <EditApplication
          key={editing.id}
          record={editing}
          onClose={() => setEditing(undefined)}
          onSave={(edit) => void apply(() => edited(editing, edit, `Saved ${jobName({ ...editing, ...edit })}.`))}
        />
      )}

      {/* 列表很长，改的那一行可能在最下面：结果固定在屏幕底部 */}
      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-4 z-10 flex justify-center px-4">
        {message && (
          <div className="pointer-events-auto flex flex-wrap items-center gap-3 rounded-lg border border-slate-300 bg-white px-4 py-2 shadow-lg">
            <Status message={message} />
            {undo && (
              <Button small onClick={() => void undo()}>
                Undo
              </Button>
            )}
            <Button small aria-label="Dismiss" onClick={dismiss}>
              ✕
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}

/** 改一条，能撤回 */
async function edited(record: ApplicationRecord, edit: ApplicationEdit, text: string) {
  const before = await editApplication(record.id, edit);
  if (!before) throw new Error(`${jobName(record)} is no longer in your applications.`);
  return { text, undo: () => restoreApplication(before) };
}

function Tiles({ submitted, now }: { submitted: readonly ApplicationRecord[]; now: number }) {
  const { applied, replies, interviews, offers, rejected } = totals(submitted);
  const today = submitted.filter((r) => new Date(appliedAt(r)).toDateString() === new Date(now).toDateString()).length;
  const share = (n: number) => {
    const p = percent(n, applied);
    return p === undefined ? '' : `${p}% of applications`;
  };
  const tiles: [string, number, string][] = [
    ['Applied', applied, `${today} today`],
    ['Replies', replies, share(replies)],
    ['Interviews', interviews, share(interviews)],
    ['Offers', offers, share(offers)],
    ['Rejected', rejected, share(rejected)],
  ];
  return (
    <section aria-label="Totals" className="space-y-2">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {tiles.map(([label, value, hint]) => (
          <div key={label} className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
            <dt className="text-slate-600">{label}</dt>
            <dd className="text-3xl font-semibold">{value}</dd>
            <dd className="text-xs text-slate-500">{hint}</dd>
          </div>
        ))}
      </dl>
      {applied > 0 && replies === 0 && (
        <p className="text-slate-500">When a company replies, choose it under Progress in the list. Rejections count as replies.</p>
      )}
    </section>
  );
}

function Sources({ rows }: { rows: readonly SourceTotals[] }) {
  return (
    <section aria-labelledby="sources-heading" className="min-w-0 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <h2 id="sources-heading" className="font-semibold">
        Replies by source
      </h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-slate-500">Nothing submitted in this period.</p>
      ) : (
        <table className="mt-2 w-full tabular-nums" aria-labelledby="sources-heading">
          <thead className="text-xs text-slate-500">
            <tr>
              <th scope="col" className="py-1 text-left font-normal">
                Source
              </th>
              <th scope="col" className="px-2 py-1 text-right font-normal">
                Applied
              </th>
              <th scope="col" className="px-2 py-1 text-right font-normal">
                Replied
              </th>
              <th scope="col" className="w-1/3 py-1 text-left font-normal">
                Reply rate
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ source, applied, replies }) => {
              const rate = percent(replies, applied) ?? 0;
              return (
                <tr key={source ?? 'none'}>
                  <th scope="row" className="py-1.5 text-left font-normal">
                    {source ? SOURCE_LABEL[source] : 'Not set'}
                  </th>
                  <td className="px-2 text-right">{applied}</td>
                  <td className="px-2 text-right">{replies}</td>
                  <td>
                    <span className="flex items-center gap-2">
                      <span aria-hidden="true" className="rate-track">
                        <span style={{ inlineSize: `${rate}%` }} />
                      </span>
                      <span className="w-9 shrink-0 text-right">{rate}%</span>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function ApplicationRow({
  record,
  now,
  apply,
  onEdit,
}: {
  record: ApplicationRecord;
  now: number;
  apply: Apply;
  onEdit(): void;
}) {
  const name = jobName(record);
  const which = <span className="sr-only"> {name}</span>;
  const linked = /^https?:\/\//.test(record.url);
  const source = sourceOf(record);
  const stage = currentStage(record);
  const applied = new Date(appliedAt(record));
  const select = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1';

  return (
    <tr>
      <th scope="row" className="min-w-56 font-normal">
        <span className="block font-semibold">{record.company}</span>
        {linked ? (
          <a href={record.url} target="_blank" rel="noreferrer" className="block underline decoration-slate-300 hover:decoration-slate-800">
            {record.title}
          </a>
        ) : (
          <span className="block">{record.title}</span>
        )}
        <span className="block text-xs text-slate-500">
          {[linked && siteName(record), record.resumeId].filter(Boolean).join(' · ')}
        </span>
      </th>
      <td data-label="Date" className="whitespace-nowrap">
        <time dateTime={applied.toISOString()}>{dayText(applied.getTime(), now)}</time>
      </td>
      <td className="min-w-40">
        <select
          aria-label={`Source of ${name}`}
          value={source ?? ''}
          className={select}
          onChange={(e) => {
            const next = isSource(e.target.value) ? e.target.value : undefined;
            void apply(() => edited(record, { source: next }, `${name}: source is ${next ? SOURCE_LABEL[next] : 'not set'}.`));
          }}
        >
          {/* 有 queueId 的一定是 Duet 给的，没有“没写”这一说（sourceOf） */}
          {!record.queueId && <option value="">Not set</option>}
          {sourceChoices(source).map((value) => (
            <option key={value} value={value}>
              {SOURCE_LABEL[value]}
            </option>
          ))}
        </select>
      </td>
      <td className="min-w-44">
        {record.status === 'submitted' ? (
          <>
            <select
              aria-label={`Progress of ${name}`}
              value={stage ?? ''}
              className={select}
              onChange={(e) => {
                const next = isStage(e.target.value) ? e.target.value : undefined;
                const progress = withStage(record.progress, next, Date.now());
                void apply(() => edited(record, { progress }, `${name}: ${next ? STAGE_LABEL[next] : 'waiting for a reply'}.`));
              }}
            >
              <option value="">Waiting</option>
              {STAGES.map((value) => (
                <option key={value} value={value}>
                  {STAGE_LABEL[value]}
                </option>
              ))}
            </select>
            {record.progress && (
              <span className="mt-1 block text-xs text-slate-500">
                {record.progress.map((e) => `${STAGE_LABEL[e.stage]} ${dayText(e.at, now)}`).join(' → ')}
              </span>
            )}
          </>
        ) : (
          <span className="text-slate-500">Not submitted</span>
        )}
      </td>
      <td className="max-w-md text-xs whitespace-pre-line text-slate-600">{record.notes}</td>
      <td className="min-w-44">
        <div className="flex flex-wrap gap-2">
          <Button small onClick={onEdit}>
            Edit{which}
          </Button>
          {record.status === 'submitted' ? (
            <Button
              small
              onClick={() =>
                void apply(async () => {
                  const { removed } = await undoSubmitted(record.id);
                  return {
                    text: removed ? `Removed ${name}.` : `${name}: back to filled, not submitted.`,
                    undo: () => restoreApplication(record),
                  };
                })
              }
            >
              Not submitted{which}
            </Button>
          ) : (
            <>
              <Button
                small
                onClick={() =>
                  void apply(async () => {
                    await markSubmitted(record.url);
                    return { text: `Marked submitted: ${name}.`, undo: () => undoSubmitted(record.id) };
                  })
                }
              >
                Mark submitted{which}
              </Button>
              <Button
                small
                variant="danger"
                onClick={() =>
                  void apply(async () => {
                    const before = await deleteApplication(record.id);
                    return { text: `Removed ${name}.`, undo: before && (() => restoreApplication(before)) };
                  })
                }
              >
                Remove{which}
              </Button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

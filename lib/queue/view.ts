// 岗位页（entrypoints/jobs）的筛选和排序。

import { compareQueue, type QueueItem, type QueueStatus } from '@/utils/db';
import { STATUSES } from './text';

/** todo：还要我做点什么的（没打开、打开了、填了没交、出错） */
export type StatusFilter = 'todo' | 'all' | QueueStatus;

const TODO: ReadonlySet<QueueStatus> = new Set(['queued', 'opened', 'filled', 'error']);

export const matchesStatus = (item: QueueItem, filter: StatusFilter) =>
  filter === 'all' || (filter === 'todo' ? TODO.has(item.status) : item.status === filter);

/** 每个词都要出现在 texts 的某一处，不分大小写 */
export function matchesWords(texts: readonly (string | undefined)[], query: string): boolean {
  const haystack = texts.join('\n').toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => haystack.includes(word));
}

export const matchesText = (item: QueueItem, query: string) =>
  matchesWords([item.company, item.title, item.location, item.notes, item.resumeId, item.url], query);

export type SortKey = 'company' | 'priority' | 'status' | 'added';
export type Sort = { key: SortKey; descending: boolean };

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

const COMPARE: Record<SortKey, (a: QueueItem, b: QueueItem) => number> = {
  company: (a, b) => collator.compare(a.company, b.company) || collator.compare(a.title, b.title),
  priority: (a, b) => a.priority - b.priority,
  status: (a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status),
  added: (a, b) => a.addedAt - b.addedAt,
};

/** 没选排序就是队列的顺序（Open next 打开的顺序）；选了的，一样的那些之间也按队列的顺序 */
export function sortJobs(items: readonly QueueItem[], sort: Sort | undefined): QueueItem[] {
  const direction = sort?.descending ? -1 : 1;
  return [...items].sort((a, b) => (sort ? direction * COMPARE[sort.key](a, b) : 0) || compareQueue(a, b));
}

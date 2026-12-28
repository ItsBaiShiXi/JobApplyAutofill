// Applications 页的列表：筛选和排序。

import type { ApplicationRecord } from '@/utils/db';
import { STAGES, currentStage, type Stage } from './progress';
import { SOURCE_LABEL, SOURCES, sourceOf } from './source';
import { appliedAt } from './stats';

/** submitted：交了的全部；waiting：交了还没回音；filled：填了没交的 */
export type ApplicationFilter = 'submitted' | 'waiting' | Stage | 'filled';

export function matchesFilter(record: ApplicationRecord, filter: ApplicationFilter): boolean {
  if (filter === 'filled') return record.status === 'filled';
  if (record.status !== 'submitted') return false;
  if (filter === 'submitted') return true;
  return (currentStage(record) ?? 'waiting') === filter;
}

/** 每个词都要出现在某一处，不分大小写 */
export function matchesSearch(record: ApplicationRecord, query: string): boolean {
  const source = sourceOf(record);
  const texts = [record.company, record.title, record.notes, source && SOURCE_LABEL[source], record.resumeId, record.url];
  const haystack = texts.join('\n').toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => haystack.includes(word));
}

export type ApplicationSortKey = 'company' | 'applied' | 'source' | 'progress';
export type ApplicationSort = { key: ApplicationSortKey; descending: boolean };

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** 没有的排在最后 */
const rank = <T,>(all: readonly T[], value: T | undefined) => (value === undefined ? all.length : all.indexOf(value));

const COMPARE: Record<ApplicationSortKey, (a: ApplicationRecord, b: ApplicationRecord) => number> = {
  company: (a, b) => collator.compare(a.company, b.company) || collator.compare(a.title, b.title),
  applied: (a, b) => appliedAt(a) - appliedAt(b),
  source: (a, b) => rank(SOURCES, sourceOf(a)) - rank(SOURCES, sourceOf(b)),
  progress: (a, b) => rank(STAGES, currentStage(a)) - rank(STAGES, currentStage(b)),
};

/** 一样的那些之间，最近投的在前 */
export function sortApplications(records: readonly ApplicationRecord[], sort: ApplicationSort): ApplicationRecord[] {
  const direction = sort.descending ? -1 : 1;
  return [...records].sort((a, b) => direction * COMPARE[sort.key](a, b) || appliedAt(b) - appliedAt(a));
}

// Applications 页（entrypoints/applications）的数字：时间范围、分天 / 周 / 月的柱子、总数、按来源的回复率。
// 全部按本地日期算。只算交了的；填了没交的在页面上另外列。

import type { ApplicationRecord } from '@/utils/db';
import { hasReply, reached } from './progress';
import { SOURCES, sourceOf, type ApplicationSource } from './source';

export const PERIODS = ['all', '7', '30', '84'] as const;
export type Period = (typeof PERIODS)[number];

export const PERIOD_LABEL: Record<Period, string> = {
  all: 'All time',
  '7': 'Last 7 days',
  '30': 'Last 30 days',
  '84': 'Last 12 weeks',
};

/** 交了的按交的时间，填了没交的按第一次 Fill 的时间 */
export const appliedAt = (record: ApplicationRecord): number =>
  record.status === 'submitted' ? (record.submittedAt ?? record.createdAt) : record.createdAt;

/** 那天零点再加几天（按日历加，换夏令时的那天也对） */
function dayStart(ms: number, plusDays = 0): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + plusDays).getTime();
}

/** 两个时间隔几个日历日 */
const daysBetween = (from: number, to: number): number => Math.round((dayStart(to) - dayStart(from)) / 86_400_000);

/** 含今天在内的最近几天；all 不限 */
export function inPeriod(at: number, period: Period, now: number): boolean {
  return period === 'all' || at >= dayStart(now, 1 - Number(period));
}

export type BinUnit = 'day' | 'week' | 'month';
/** 一根柱子：[start, end) 里交了几个 */
export type Bin = { start: number; end: number; count: number };

/** 几天以内一天一根，再多按周（从今天往回数，每 7 天一根），一年以上按月 */
const MAX_DAYS = 45;
const MAX_WEEKS = 53;
/** 刚开始用、只投了一两天的，也至少画两周 */
const MIN_DAYS = 14;

export function binApplications(times: readonly number[], period: Period, now: number): { unit: BinUnit; bins: Bin[] } {
  const first = times.reduce((a, b) => Math.min(a, b), now);
  const days = period === 'all' ? Math.max(MIN_DAYS, daysBetween(first, now) + 1) : Number(period);
  const unit: BinUnit = days <= MAX_DAYS ? 'day' : days <= MAX_WEEKS * 7 ? 'week' : 'month';
  const edges: number[] = [];
  if (unit === 'month') {
    const from = new Date(first);
    const to = new Date(now);
    const months = (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth() + 1;
    for (let i = 0; i <= months; i++) edges.push(new Date(from.getFullYear(), from.getMonth() + i, 1).getTime());
  } else {
    const step = unit === 'day' ? 1 : 7;
    for (let i = Math.ceil(days / step); i >= 0; i--) edges.push(dayStart(now, 1 - i * step));
  }
  const bins = edges.slice(1).map((end, i) => {
    const start = edges[i] ?? end;
    return { start, end, count: times.filter((t) => t >= start && t < end).length };
  });
  return { unit, bins };
}

/** 纵轴的刻度：整数，从 0 开始，最多 5 个，最上面的不小于 max */
export function countTicks(max: number): number[] {
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500];
  const step = steps.find((s) => max <= s * 4) ?? Math.ceil(max / 4);
  const top = Math.max(1, Math.ceil(max / step));
  return Array.from({ length: top + 1 }, (_, i) => i * step);
}

export type Totals = { applied: number; replies: number; interviews: number; offers: number; rejected: number };

export function totals(submitted: readonly ApplicationRecord[]): Totals {
  const count = (test: (r: ApplicationRecord) => boolean) => submitted.filter(test).length;
  return {
    applied: submitted.length,
    replies: count(hasReply),
    interviews: count((r) => reached(r, 'interview')),
    offers: count((r) => reached(r, 'offer')),
    rejected: count((r) => reached(r, 'rejected')),
  };
}

/** 整数百分比；一个都没有的没有百分比 */
export const percent = (part: number, whole: number): number | undefined => (whole > 0 ? Math.round((100 * part) / whole) : undefined);

export type SourceTotals = Totals & { source: ApplicationSource | undefined };

/** 每个来源一行，投得多的在前；一样多的按 SOURCES 的顺序。没写来源的放最后 */
export function totalsBySource(submitted: readonly ApplicationRecord[]): SourceTotals[] {
  return [...SOURCES, undefined]
    .map((source) => ({ source, ...totals(submitted.filter((r) => sourceOf(r) === source)) }))
    .filter((t) => t.applied > 0)
    .sort((a, b) => Number(!a.source) - Number(!b.source) || b.applied - a.applied);
}

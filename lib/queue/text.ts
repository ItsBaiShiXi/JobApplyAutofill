// side panel 和岗位页上的文字：状态名、导入结果、导出结果。

import type { KnownAts } from '@/lib/adapters/ats';
import type { QueueImportResult, QueueItem, QueueStatus } from '@/utils/db';
import type { ImportError } from './importJobs';

/** 筛选框里的顺序 */
export const STATUSES: readonly QueueStatus[] = ['queued', 'opened', 'filled', 'submitted', 'skipped', 'error'];

export const STATUS_LABEL: Record<QueueStatus, string> = {
  queued: 'Queued',
  opened: 'Opened',
  filled: 'Filled',
  submitted: 'Submitted',
  skipped: 'Skipped',
  error: 'Error',
};

const ATS_LABEL: Partial<Record<string, string>> & Record<KnownAts, string> = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workday: 'Workday' };

/** 申请页在哪：认得的写名字（浮层自己会出来），别的写域名 */
export function siteName(item: { ats?: string; url: string }): string {
  return ATS_LABEL[item.ats ?? ''] ?? new URL(item.url).hostname.replace(/^www\./, '');
}

/** 一次导入的结果，一行：“Added 5 · already applied 1 · already in the queue 2 · not imported 1” */
export function importSummary(result: QueueImportResult | undefined, errors: readonly ImportError[]): string {
  const fileError = errors.find((e) => e.index < 0);
  if (fileError) return `Nothing imported: ${fileError.message}.`;
  const parts = [`Added ${result?.added ?? 0}`];
  if (result?.alreadyApplied) parts.push(`already applied ${result.alreadyApplied}`);
  if (result?.duplicates) parts.push(`already in the queue ${result.duplicates}`);
  if (errors.length > 0) parts.push(`not imported ${errors.length}`);
  return `${parts.join(' · ')}.`;
}

/** 导入不了的那几条，一条一行（“Job 4: url: must be an http(s) link”，从 1 数） */
export function importErrorLines(errors: readonly ImportError[], max = 10): string[] {
  const lines = errors.filter((e) => e.index >= 0).map((e) => `Job ${e.index + 1}: ${e.message}`);
  return lines.length > max ? [...lines.slice(0, max), `…and ${lines.length - max} more`] : lines;
}

/** 导出了几条：“Exported 3 applications (1 submitted) to applications.csv.” */
export function exportSummary(total: number, submitted: number, fileName: string): string {
  if (total === 0) return 'No applications yet: a job is recorded when you fill it or submit it.';
  return `Exported ${total} application${total === 1 ? '' : 's'} (${submitted} submitted) to ${fileName}.`;
}

/** “Robotics Software Engineer at Acme” */
export const jobName = (item: Pick<QueueItem, 'title' | 'company'>) => `${item.title} at ${item.company}`;

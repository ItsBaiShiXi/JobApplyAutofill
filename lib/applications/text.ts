// 投递页上的文字：申请页在哪个网站、岗位的叫法。

import type { KnownAts } from '@/lib/adapters/ats';

const ATS_LABEL: Partial<Record<string, string>> & Record<KnownAts, string> = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workday: 'Workday' };

/** 申请页在哪：认得的写名字，别的写域名 */
export function siteName(item: { ats?: string; url: string }): string {
  return ATS_LABEL[item.ats ?? ''] ?? new URL(item.url).hostname.replace(/^www\./, '');
}

/** “Robotics Software Engineer at Acme” */
export const jobName = (item: { title: string; company: string }) => `${item.title} at ${item.company}`;

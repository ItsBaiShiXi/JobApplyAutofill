// “I applied to this job” 的表单先填什么：这一页上认出来的岗位，加上扩展已经知道的（投递记录、队列）。
// 只在扩展页面里用：投递记录在扩展的 IndexedDB 里。

import { getApplication, getQueueItem, lastFilledOn, type ApplicationRecord } from '@/utils/db';
import { pickFrame, readJobPage, type PageFrame } from './readPage';
import { guessSource, sourceOf, type ApplicationSource } from './source';

export type Prefill = {
  url: string;
  company: string;
  title: string;
  source?: ApplicationSource | undefined;
  /** 这个岗位已经有的投递记录：填过还没交的，或者已经交过的 */
  record?: ApplicationRecord | undefined;
};

/** 提交后的页面认不出岗位时，往前找这么久之内在这个网站上填过的 */
const RECENT_MS = 24 * 60 * 60 * 1000;

export async function prefillFrom(
  frames: readonly PageFrame[],
  openerUrl: string | undefined,
  now: number = Date.now(),
): Promise<Prefill | undefined> {
  const frame = pickFrame(frames);
  if (!frame) return undefined;
  const page = readJobPage(frame);
  let record = page.url ? await getApplication(page.url) : undefined;
  if (!record && (page.confirmation || !page.title)) record = await lastFilledOn(new URL(frame.url).origin, now - RECENT_MS);
  if (record) {
    const { url, company, title } = record;
    return { url, company, title, source: sourceOf(record) ?? guessSource(url, openerUrl), record };
  }
  const queued = page.url ? await getQueueItem(page.url) : undefined;
  if (queued) {
    const { company, title } = queued;
    return { url: page.url, company, title, source: queued.source === 'duet' ? 'duet' : guessSource(page.url, openerUrl) };
  }
  // “Thank you for applying” 那一页的标题不是职位，网址也不是岗位的：空着，不拿它充数
  const { url, company, title } = page.confirmation ? { url: '', company: '', title: '' } : page;
  return { url, company, title, source: guessSource(frame.url, openerUrl) };
}

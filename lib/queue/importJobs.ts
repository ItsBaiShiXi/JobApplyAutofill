// 导入 Duet 产出的岗位 JSON（PLAN.md「与 Duet 搜索 / tracker 集成」）。
// 逐条校验，坏的那条单独报出来，不影响别的；链接补成申请表地址（Lever 加 /apply，Ashby 加 /application），
// 按 URL 推断 ATS，id 用 jobKey（和投递记录同一个 key，用来去重、对上投递记录）。
// 只收 http(s) 链接：Open next 会把它在新标签页里打开。多出来的字段不管，null 当没写。

import { z } from 'zod';
import { atsFromUrl } from '@/lib/adapters/ats';
import type { QueueItem } from '@/utils/db';
import { jobKey } from '@/utils/ids';

export const MAX_JOBS = 1000;
/** 没写 priority 的放中间（1 最高） */
export const DEFAULT_PRIORITY = 2;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((s) => s || undefined);

const ImportJobSchema = z.object({
  url: z.url({ protocol: /^https?$/, error: 'must be an http(s) link' }),
  company: z.string().trim().min(1).max(300),
  title: z.string().trim().min(1).max(300),
  location: optionalText(300),
  resume: optionalText(100),
  priority: z.number().int().min(1).max(99).nullish(),
  notes: optionalText(2000),
});

/** 导入不了的一条：index 从 0 数；-1 是整个文件的问题 */
export type ImportError = { index: number; message: string };

export type ParsedJobs = { jobs: QueueItem[]; errors: ImportError[] };

/** 读岗位 JSON 文件的文字。now 是导入时间；同一批按文件里的顺序依次加 1 毫秒，同优先级的按文件顺序排 */
export function parseJobsFile(text: string, now: number = Date.now()): ParsedJobs {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { jobs: [], errors: [{ index: -1, message: 'the file is not valid JSON' }] };
  }
  if (!Array.isArray(data)) return { jobs: [], errors: [{ index: -1, message: 'expected a JSON array of jobs' }] };
  if (data.length > MAX_JOBS) {
    return { jobs: [], errors: [{ index: -1, message: `too many jobs in one file (${data.length}; at most ${MAX_JOBS})` }] };
  }

  const result: ParsedJobs = { jobs: [], errors: [] };
  data.forEach((raw: unknown, index) => {
    const parsed = toQueueItem(raw, now + index);
    if (typeof parsed === 'string') result.errors.push({ index, message: parsed });
    else result.jobs.push(parsed);
  });
  return result;
}

/** 校验一条，变成队列里的一条；不行的返回原因（“url: must be an http(s) link”）。粘贴导入（pasteJobs.ts）也走这里 */
export function toQueueItem(raw: unknown, addedAt: number): QueueItem | string {
  const parsed = ImportJobSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return `${issue?.path.join('.') || 'job'}: ${issue?.message ?? 'invalid'}`;
  }
  const job = parsed.data;
  const url = applyUrl(job.url);
  return {
    id: jobKey(url),
    url,
    company: job.company,
    title: job.title,
    ...(job.location ? { location: job.location } : {}),
    ats: atsFromUrl(new URL(url)) ?? 'other',
    ...(job.resume ? { resumeId: job.resume } : {}),
    priority: job.priority ?? DEFAULT_PRIORITY,
    source: 'duet',
    status: 'queued',
    ...(job.notes ? { notes: job.notes } : {}),
    addedAt,
  };
}

/**
 * JD 页链接 → 申请表链接：Lever 的 /<公司>/<岗位> 加 /apply，Ashby 的加 /application。
 * 已经是申请表、或认不出的链接原样返回
 */
export function applyUrl(raw: string): string {
  const url = new URL(raw);
  const ats = atsFromUrl(url);
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length === 2 && (ats === 'lever' || ats === 'ashby')) {
    url.pathname = `/${parts.join('/')}/${ats === 'lever' ? 'apply' : 'application'}`;
  }
  return url.toString();
}

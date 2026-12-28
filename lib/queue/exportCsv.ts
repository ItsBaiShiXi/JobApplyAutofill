// 投递记录 → applications.csv：我自己的 tracker，也是下次让 Duet 搜岗位时“排除已投过的”那个附件（PLAN「与 Duet 集成」）。
// 一行一个投过（或填过）的岗位，按第一次 Fill 的时间排；没经 Fill 的按提交时间排，filledAt 空着。
// 手动加的可以没有链接。url 用 jobKey（归一化后的岗位链接：去掉跟踪参数、内嵌 iframe 每次都变的 token），和队列导入去重是同一个 key。
// 时间是本地时间 "YYYY-MM-DD HH:MM"，表格软件直接认成日期时间。
// unfilled 是没填上的题，用 " | " 隔开；多步表单（Workday）每题前面带步名，用来找 adapter 哪里要改。
// progress 是投出去以后走过的每一步（"Interview 2026-12-20 | Rejected 2026-12-24"），空的 = 还在等。
// 公司名、职位来自招聘页面：以 = + - @ 开头的格前面加 '，表格软件不会把它当公式执行（CSV 注入）。

import { STAGE_LABEL } from '@/lib/applications/progress';
import { sourceOf } from '@/lib/applications/source';
import type { ApplicationRecord } from '@/utils/db';

export const CSV_FILE_NAME = 'applications.csv';

export const CSV_COLUMNS = [
  'company',
  'title',
  'url',
  'ats',
  'resume',
  'status',
  'filledAt',
  'submittedAt',
  'unfilled_count',
  'unfilled',
  'source',
  'notes',
  'progress',
] as const;

/** 本地时间 "YYYY-MM-DD HH:MM" */
export function localDateTime(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

function cell(value: string | number | undefined): string {
  let text = value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function row(record: ApplicationRecord): string[] {
  return [
    record.company,
    record.title,
    record.url && record.id,
    record.ats,
    record.resumeId,
    record.status,
    record.addedBy ? '' : localDateTime(record.createdAt),
    record.submittedAt === undefined ? '' : localDateTime(record.submittedAt),
    String(record.unfilledLabels.length),
    record.unfilledLabels.join(' | '),
    sourceOf(record) ?? '',
    record.notes ?? '',
    (record.progress ?? []).map((e) => `${STAGE_LABEL[e.stage]} ${localDateTime(e.at).slice(0, 10)}`).join(' | '),
  ];
}

/** RFC 4180（CRLF 换行）；开头加 BOM，Excel 才按 UTF-8 读（公司名里的 é、中文不乱码） */
export function applicationsCsv(records: readonly ApplicationRecord[]): string {
  const lines = [[...CSV_COLUMNS], ...[...records].sort((a, b) => a.createdAt - b.createdAt).map(row)];
  return `\uFEFF${lines.map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`;
}

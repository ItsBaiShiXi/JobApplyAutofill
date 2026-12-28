// 投递是从哪来的：Duet、LinkedIn、Indeed、朋友推荐、HR 内推、别的。
// 能自动认的只有三种：队列里的（Duet）、链接里写着来源的（utm_source=linkedin）、从 LinkedIn / Indeed 的标签页点开的。
// 认不出就空着，我自己选；朋友推荐和 HR 内推都要我选。

export const SOURCES = ['duet', 'linkedin', 'indeed', 'friend', 'recruiter', 'other'] as const;
export type ApplicationSource = (typeof SOURCES)[number];

export const SOURCE_LABEL: Record<ApplicationSource, string> = {
  duet: 'Claude Duet',
  linkedin: 'LinkedIn',
  indeed: 'Indeed',
  friend: 'Friend referral',
  recruiter: 'Recruiter or HR',
  other: 'Other',
};

export const isSource = (value: unknown): value is ApplicationSource => (SOURCES as readonly unknown[]).includes(value);

/** 投递记录的来源。加上来源以前的记录没有这一项：在队列里的都是 Duet 给的 */
export function sourceOf(record: { source?: ApplicationSource; queueId?: string }): ApplicationSource | undefined {
  return record.source ?? (record.queueId ? 'duet' : undefined);
}

const JOB_BOARDS: readonly [ApplicationSource, RegExp, string][] = [
  ['linkedin', /^linked[\s_-]?in(?![a-z])/i, 'linkedin.com'],
  ['indeed', /^indeed(?![a-z])/i, 'indeed.com'],
];

/** 这个网址就在 LinkedIn / Indeed 上（包括 www.、uk. 这些子域名） */
export function boardOf(rawUrl: string | undefined): ApplicationSource | undefined {
  const host = rawUrl && URL.canParse(rawUrl) ? new URL(rawUrl).hostname : '';
  return JOB_BOARDS.find(([, , domain]) => host === domain || host.endsWith(`.${domain}`))?.[0];
}

/** 招聘链接里写来源的参数（Lever 的是 lever-source，有时写成 lever-source[]） */
const SOURCE_PARAM = /^(utm_source|source|src|ref|lever-source(\[\])?)$/i;

/** pageUrl：岗位页面；openerUrl：打开它的那个标签页 */
export function guessSource(pageUrl: string, openerUrl?: string): ApplicationSource | undefined {
  const own = boardOf(pageUrl);
  if (own) return own;
  if (URL.canParse(pageUrl)) {
    for (const [name, value] of new URL(pageUrl).searchParams) {
      if (!SOURCE_PARAM.test(name)) continue;
      const board = JOB_BOARDS.find(([, words]) => words.test(value.trim()));
      if (board) return board[0];
    }
  }
  return boardOf(openerUrl);
}

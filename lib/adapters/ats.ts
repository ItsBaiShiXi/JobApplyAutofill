// 支持的 ATS 及其域名：wxt.config.ts 的 host_permissions、content script 的 matches、
// 按 URL 推断 ATS（atsFromUrl），都从这一份清单派生，改域名只改这里。
// 只投美国岗位，不加欧洲域名（job-boards.eu.greenhouse.io、jobs.eu.lever.co）。

export type KnownAts = 'greenhouse' | 'lever' | 'ashby' | 'workday';

const ATS_HOSTS: Record<KnownAts, readonly string[]> = {
  // 公司官网内嵌的 /embed/job_app iframe 也在这两个域名下，content script 按 iframe 自己的 URL 匹配
  greenhouse: ['boards.greenhouse.io', 'job-boards.greenhouse.io'],
  lever: ['jobs.lever.co'],
  ashby: ['jobs.ashbyhq.com'],
  workday: ['*.myworkdayjobs.com'],
};

/** Chrome match patterns，例如 "https://jobs.lever.co/*" */
export const ATS_MATCHES: string[] = Object.values(ATS_HOSTS)
  .flat()
  .map((host) => `https://${host}/*`);

/** 按 URL 判断属于哪个 ATS；不认识的返回 undefined。 */
export function atsFromUrl(url: URL): KnownAts | undefined {
  if (url.protocol !== 'https:') return undefined;
  const entries = Object.entries(ATS_HOSTS) as [KnownAts, readonly string[]][];
  for (const [ats, hosts] of entries) {
    const hit = hosts.some((host) =>
      host.startsWith('*.') ? url.hostname.endsWith(host.slice(1)) : url.hostname === host,
    );
    if (hit) return ats;
  }
  return undefined;
}

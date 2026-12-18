// QueueItem.id 和 ApplicationRecord.id 都用 jobKey()，保证同一个岗位在两边是同一个 key。
// key 直接用归一化后的 URL（可读、不会碰撞、不需要异步的 hash）。

// 只去掉纯跟踪用的参数。gh_jid / ashby_jid 这类是岗位 id，不能去掉；
// Greenhouse 内嵌表单的 ?for=acme&token=123 也是岗位标识，同样保留。
const TRACKING_PARAM = /^(utm_.*|gh_src|lever-source|lever-origin)$/i;
// Lever 的 /apply、Ashby 的 /application：JD 页和申请页算同一个岗位
const APPLY_SUFFIX = /\/(apply|application)\/?$/i;

/** 同一个岗位的 JD 页 / 申请页 / 带跟踪参数的链接 → 同一个 key。URL 不合法时抛错。 */
export function jobKey(rawUrl: string): string {
  const url = new URL(rawUrl.trim());
  url.hash = '';
  for (const name of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(APPLY_SUFFIX, '').replace(/\/+$/, '') || '/';
  return url.toString();
}

const LEGAL_SUFFIX = /\b(inc|llc|ltd|limited|corp|corporation|co|plc|gmbh)\b/g;

/** 归一化公司名，用于同公司计数："Acme, Inc." 和 "ACME" → "acme" */
export function companyKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // 去掉重音符号：Café → Cafe
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(LEGAL_SUFFIX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

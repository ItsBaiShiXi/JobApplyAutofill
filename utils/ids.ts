// QueueItem.id 和 ApplicationRecord.id 都用 jobKey()，保证同一个岗位在两边是同一个 key。
// key 直接用归一化后的 URL（可读、不会碰撞、不需要异步的 hash）。

import { atsFromUrl } from '@/lib/adapters/ats';

// 只去掉纯跟踪用的参数。gh_jid / ashby_jid 这类是岗位 id，不能去掉
// （Greenhouse 的链接另外处理，见 greenhouseKey）。
const TRACKING_PARAM = /^(utm_.*|gh_src|lever-source|lever-origin)$/i;
// Lever 的 /apply、Ashby 的 /application：JD 页和申请页算同一个岗位
const APPLY_SUFFIX = /\/(apply|application)\/?$/i;

/**
 * Greenhouse 的几种链接 → 统一成 https://job-boards.greenhouse.io/<公司>/jobs/<岗位 id>：
 * 直链、旧域名 boards.greenhouse.io、公司官网内嵌的 /embed/job_app?for=<公司>&token=<岗位 id>
 * （内嵌地址里的 validityToken 每次打开都变，丢掉）。认不出的返回 undefined，走通用归一化
 */
function greenhouseKey(url: URL): string | undefined {
  if (atsFromUrl(url) !== 'greenhouse') return undefined;
  const direct = /^\/([^/]+)\/jobs\/(\d+)\/?$/.exec(url.pathname);
  const embed = /^\/embed\/job_app\/?$/.test(url.pathname);
  const board = direct ? direct[1] : embed ? url.searchParams.get('for') : null;
  const id = direct ? direct[2] : embed ? url.searchParams.get('token') : null;
  if (!board || !id || !/^\d+$/.test(id)) return undefined;
  return `https://job-boards.greenhouse.io/${board.toLowerCase()}/jobs/${id}`;
}

/**
 * Workday：https://<租户>.wdN.myworkdayjobs.com/[<语言>/]<站点>/(job|details)/[<地点>/]<岗位>_<编号>[/apply[/<方式>]]
 * → https://<host>/<站点>/job/<岗位>_<编号>。语言（en-US）、地点那一段（同一个岗位的链接有带的有不带的，
 * 页面自己的 canonical 也不带）、/apply 以后的部分（applyManually、autofillWithResume）都去掉；查询参数（?source=…）也去掉。
 * 认不出的返回 undefined，走通用归一化
 */
function workdayKey(url: URL): string | undefined {
  if (atsFromUrl(url) !== 'workday') return undefined;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] && /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(parts[0])) parts.shift();
  const [site, kind, ...rest] = parts;
  if (!site || (kind !== 'job' && kind !== 'details')) return undefined;
  const apply = rest.indexOf('apply');
  const job = (apply >= 0 ? rest.slice(0, apply) : rest).at(-1);
  if (!job) return undefined;
  return `https://${url.hostname.toLowerCase()}/${site}/job/${job}`;
}

/** 同一个岗位的 JD 页 / 申请页 / 带跟踪参数的链接 → 同一个 key。URL 不合法时抛错。 */
export function jobKey(rawUrl: string): string {
  const url = new URL(rawUrl.trim());
  const special = greenhouseKey(url) ?? workdayKey(url);
  if (special) return special;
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

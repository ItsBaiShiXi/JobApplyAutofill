// 同一家公司最近投了几个（PLAN「风险」：同一家公司投太多，招聘方观感差，有的公司还限制投递数量）。
// 按归一化的公司名（companyKey）查投递记录；交了的按交的时间、没交的按第一次 Fill 的时间算 30 天。
// 填了没交的也算，浮层里分开写，我自己判断。
// 只在 background 里用：投递记录在扩展的 IndexedDB 里。

import { getApplication, listApplicationsByCompany } from '@/utils/db';
import { companyKey, jobKey } from '@/utils/ids';
import type { CompanyHistory } from '@/utils/messages';
import { SAME_COMPANY_DAYS } from './sameCompany';

/** 浮层里最多列几个 */
const MAX_LISTED = 20;

const DAY = 24 * 60 * 60 * 1000;

export async function companyHistory(url: string, company: string, now: number = Date.now()): Promise<CompanyHistory> {
  const id = jobKey(url);
  const own = await getApplication(url);
  const history: CompanyHistory = {
    ...(own?.status === 'submitted' && own.submittedAt !== undefined ? { submittedAt: own.submittedAt } : {}),
    others: [],
  };
  if (companyKey(company) === '') return history; // 认不出公司名：不拿空名字去对所有记录
  // 索引按第一次 Fill 的时间排：35 天前填、20 天前才交的也要算，所以先取这家公司的全部（一家公司没几条）
  const since = now - SAME_COMPANY_DAYS * DAY;
  history.others = (await listApplicationsByCompany(company, 0))
    .filter((r) => r.id !== id)
    .map((r) => ({
      title: r.title,
      status: r.status,
      at: r.status === 'submitted' ? (r.submittedAt ?? r.createdAt) : r.createdAt,
    }))
    .filter((o) => o.at >= since)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_LISTED);
  return history;
}

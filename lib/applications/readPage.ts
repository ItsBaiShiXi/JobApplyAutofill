// popup 的 “I applied to this job”：从我开着的那一页上认出公司、职位、链接，填进表单让我核对。
// 页面的 HTML 用 DOMParser 读，不运行里面的脚本。认不准就空着，我自己写。
// LinkedIn、Indeed 登录后的页面没有真实样本，只用看得出对应关系的写法：标题的固定格式、岗位编号相同的链接。

import { detectAdapter } from '@/lib/adapters';
import { atsFromUrl } from '@/lib/adapters/ats';
import { confirmedJobUrl } from '@/lib/adapters/confirmation';
import { generic } from '@/lib/adapters/generic';
import { SUCCESS_TEXT } from '@/lib/fill/submitWatch';
import { boardOf } from './source';

/** 页面上一个 frame 的内容（popup 用 executeScript 取） */
export type PageFrame = { url: string; html: string };

export type PageJob = {
  /** 岗位的链接：LinkedIn 搜索页换成那个岗位自己的链接。这一页不是某个岗位的（LinkedIn 首页）是空的：不能拿它当岗位的 key */
  url: string;
  company: string;
  title: string;
  /** 页面上写着提交成功：很可能不是岗位页面，公司、职位认不准 */
  confirmation: boolean;
};

const squash = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const MAX_NAME = 300;

/** 官网里嵌着认得的 ATS 的申请表时用那个 frame：投递记录记的是它的网址 */
export function pickFrame(frames: readonly PageFrame[]): PageFrame | undefined {
  return frames.find((f) => URL.canParse(f.url) && atsFromUrl(new URL(f.url)) !== undefined) ?? frames[0];
}

export function readJobPage({ url, html }: PageFrame): PageJob {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const page = new URL(url);
  const board = boardOf(url);
  const job =
    board === 'linkedin' ? linkedinJob(page, doc) : board === 'indeed' ? indeedJob(page, doc) : siteJob(page, doc);
  return {
    url: job.url,
    company: squash(job.company).slice(0, MAX_NAME),
    title: squash(job.title).slice(0, MAX_NAME),
    confirmation: saysSubmitted(doc),
  };
}

type Found = { url: string; company: string; title: string };

function siteJob(page: URL, doc: Document): Found {
  const adapter = detectAdapter(page, doc) ?? generic;
  const { company, title } = adapter.getJobMeta(doc);
  return { url: confirmedJobUrl(page) ?? page.href, company, title };
}

/**
 * LinkedIn、Indeed 上一个岗位有好几种链接，换成它自己的那一种：
 * LinkedIn 的 /jobs/view/<编号>、搜索和推荐页右边开着的（?currentJobId=），Indeed 的 /viewjob?jk=、搜索页右边开着的（?vjk=）。
 * 认不出编号返回 undefined
 */
export function boardJobUrl(rawUrl: string): string | undefined {
  const page = new URL(rawUrl);
  if (boardOf(rawUrl) === 'linkedin') {
    const id = linkedinId(page) ?? page.searchParams.get('currentJobId') ?? '';
    return /^\d+$/.test(id) ? `https://www.linkedin.com/jobs/view/${id}` : undefined;
  }
  if (boardOf(rawUrl) === 'indeed') {
    const id = page.searchParams.get('jk') ?? page.searchParams.get('vjk') ?? '';
    return /^[0-9a-f]+$/i.test(id) ? `https://www.indeed.com/viewjob?jk=${id}` : undefined;
  }
  return undefined;
}

function linkedinJob(page: URL, doc: Document): Found {
  const url = boardJobUrl(page.href);
  const id = url && linkedinId(new URL(url));
  if (!url || !id) return { url: '', company: '', title: '' };

  // 岗位自己的页面：“(3) 职位 | 公司 | LinkedIn”
  const parts = squash(doc.title).replace(/^\(\d+\+?\)\s*/, '').split(' | ');
  if (linkedinId(page) && parts.length === 3 && parts[2] === 'LinkedIn') {
    return { url, title: parts[0] ?? '', company: parts[1] ?? '' };
  }

  // 列表页：这个编号的链接就是职位；往外找到公司主页的链接，中间不能夹着别的岗位
  const idOf = (a: Element) => {
    const href = a.getAttribute('href') ?? '';
    return URL.canParse(href, page.href) ? linkedinId(new URL(href, page.href)) : undefined;
  };
  const jobLinks = [...doc.querySelectorAll('a[href*="/jobs/view/"]')];
  let title = '';
  for (const link of jobLinks) {
    if (idOf(link) !== id) continue;
    // 给读屏软件的那份文字会重复一遍职位：只取看得见的
    const text = squash(link.querySelector('[aria-hidden="true"]')?.textContent) || squash(link.textContent);
    if (!text) continue;
    title ||= text;
    for (let box = link.parentElement; box && box !== doc.body; box = box.parentElement) {
      if (jobLinks.some((other) => box?.contains(other) && idOf(other) !== id)) break;
      const company = [...box.querySelectorAll('a[href*="/company/"]')].map((a) => squash(a.textContent)).find(Boolean);
      if (company) return { url, title: text, company };
    }
  }
  return { url, title, company: '' };
}

function linkedinId(url: URL): string | undefined {
  // /jobs/view/123 或 /jobs/view/software-engineer-at-acme-123
  return /^\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/.exec(url.pathname)?.[1];
}

function indeedJob(page: URL, doc: Document): Found {
  const testId = (name: string) => squash(doc.querySelector(`[data-testid="${name}"]`)?.textContent);
  return {
    url: boardJobUrl(page.href) ?? '',
    title: testId('jobsearch-JobInfoHeader-title').replace(/\s*- job post$/i, ''),
    company: testId('inlineHeader-companyName'),
  };
}

/** DOMParser 的文档没有布局，innerText 会带上脚本里的字：先去掉 */
function saysSubmitted(doc: Document): boolean {
  const body = doc.body.cloneNode(true) as HTMLElement;
  for (const el of body.querySelectorAll('script, style, template, noscript')) el.remove();
  return SUCCESS_TEXT.test(squash(body.textContent));
}

// 提交成功后 ATS 跳到的确认页 → 这是哪个岗位。只看网址：确认页上的文字各公司可以自己改，不看。
// 只收在公开的真实确认页上见过的格式（2026-12-20 查的，搜索引擎收录的确认页）：
//   Greenhouse 直链：job-boards.greenhouse.io/<公司>/jobs/<岗位 id>/confirmation
//   Greenhouse 内嵌：boards.greenhouse.io/embed/job_app/confirmation?for=<公司>&token=<岗位 id>
//   Lever：jobs.lever.co/<公司>/<岗位 id>/thanks（页面上写 “Application submitted!”）
// Greenhouse 的两个域名是同一套页面，两种路径在两个域名上都认。
// Ashby 提交后网址不变（还是 /application），成功提示是公司自己写的文字：这里不认，看页面（lib/fill/submitWatch.ts）。
// content script 和 background 都用：content script 看到就报告，background 按网址自己再判断一遍，不信页面说的。

import { atsFromUrl } from './ats';

const GREENHOUSE_DIRECT = /^\/([^/]+)\/jobs\/(\d+)\/confirmation\/?$/;
const GREENHOUSE_EMBED = /^\/embed\/job_app\/confirmation\/?$/;
const GREENHOUSE_BOARD = /^[\w-]+$/; // 内嵌地址里的公司名要拼进路径：只收字母数字、下划线、连字符
const LEVER_THANKS = /^\/([^/]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/thanks\/?$/i;

function greenhouseJob(url: URL): string | undefined {
  const direct = GREENHOUSE_DIRECT.exec(url.pathname);
  if (direct) return `https://job-boards.greenhouse.io/${direct[1]}/jobs/${direct[2]}`;
  if (!GREENHOUSE_EMBED.test(url.pathname)) return undefined;
  const board = url.searchParams.get('for');
  const id = url.searchParams.get('token');
  if (!board || !GREENHOUSE_BOARD.test(board) || !id || !/^\d+$/.test(id)) return undefined;
  return `https://job-boards.greenhouse.io/${board}/jobs/${id}`;
}

function leverJob(url: URL): string | undefined {
  const thanks = LEVER_THANKS.exec(url.pathname);
  return thanks ? `https://jobs.lever.co/${thanks[1]}/${thanks[2]}` : undefined;
}

/** 这一页是提交后的确认页：返回岗位的网址（jobKey 和申请页的一样）；不是就返回 undefined */
export function confirmedJobUrl(url: URL): string | undefined {
  switch (atsFromUrl(url)) {
    case 'greenhouse':
      return greenhouseJob(url);
    case 'lever':
      return leverJob(url);
    default:
      return undefined;
  }
}

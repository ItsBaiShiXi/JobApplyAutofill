// 提交之后：页面跳到 ATS 的确认页时告诉 background，由它把这个岗位标成 submitted。
// 只报告看到了哪个网址，不点任何按钮；认不认、标不标由 background 按网址和投递记录自己判断。

import { confirmedJobUrl } from '@/lib/adapters/confirmation';
import type { JobMeta } from '@/lib/adapters/types';
import { sendMessage, type Message, type Reply } from '@/utils/messages';

const MAX_NAME = 300;

/** 我点了 Submit：先告诉 background 是哪个岗位，看到提交成功时才收进投递记录（没按过 Fill 的也收） */
export function reportSubmitClick(url: string, job: JobMeta, send: (message: Message) => Promise<Reply> = sendMessage): void {
  const { company, title } = job;
  void send({ type: 'submitClicked', url, company: company.slice(0, MAX_NAME), title: title.slice(0, MAX_NAME) }).then(
    (reply) => {
      if (!reply.ok) console.warn('[autofill] submit click not noted:', reply.error);
    },
    (error: unknown) => console.warn('[autofill] submit click not noted:', error),
  );
}

/** 网址不变的网站：我点了 Submit、页面显示提交成功（submitWatch.ts），报告给 background；url 是岗位页面。
 * date：岗位页上写着的投递日期（watchApplied） */
export function reportSubmitted(url: string, date?: string, send: (message: Message) => Promise<Reply> = sendMessage): void {
  void send({ type: 'submittedHere', url, ...(date ? { date } : {}) }).then(
    (reply) => {
      if (!reply.ok) console.warn('[autofill] submission not recorded:', reply.error);
      else console.log(`[autofill] the page says it was submitted: ${reply.submitted ? 'marked' : 'nothing to mark'}`);
    },
    (error: unknown) => console.warn('[autofill] submission not recorded:', error),
  );
}

/** 这一页是确认页就报告给 background（不等结果）；返回是不是确认页 */
export function reportConfirmation(href: string, send: (message: Message) => Promise<Reply> = sendMessage): boolean {
  if (!confirmedJobUrl(new URL(href))) return false;
  void send({ type: 'confirmationPage', url: href }).then(
    (reply) => {
      if (!reply.ok) console.warn('[autofill] confirmation page not recorded:', reply.error);
      else if (reply.submitted) console.log('[autofill] confirmation page: marked the job submitted');
      else console.log('[autofill] confirmation page: nothing to mark (not submitted from here, or already recorded)');
    },
    (error: unknown) => console.warn('[autofill] confirmation page not recorded:', error),
  );
  return true;
}

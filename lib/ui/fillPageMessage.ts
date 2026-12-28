// popup 里 “Fill this page” 之后显示的话；返回 undefined 表示浮层挂上了，popup 直接关掉。

import type { Reply } from '@/utils/messages';

export function fillPageMessage(reply: Reply): string | undefined {
  if (!reply.ok) return reply.error;
  switch (reply.page) {
    case 'mounted':
    case 'filling':
      return undefined;
    case 'supported':
      return 'This site is supported, but there is no application form on this page yet. Open the form, then try again.';
    case 'no-form':
    case undefined:
      return 'No application form found on this page. Open the application form first, then try again.';
  }
}

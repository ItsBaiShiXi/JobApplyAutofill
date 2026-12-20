// content script 这一侧：经答题端口问 background（lib/background/answerPort.ts），等结果。
// 第二步的 Review 面板用它；API key 和模型都在 background，这里只拿到答案。

import { browser } from 'wxt/browser';
import { ANSWER_PORT, type AnswerPortMessage, type AnswerReply, type AnswerRequest } from '@/utils/messages';

export type AskOptions = {
  /** 到目前为止收到的字数（等待时用来显示进度） */
  onProgress?: (chars: number) => void;
  /** 取消（content script 失效时传 ctx.signal）：断开端口，background 那边跟着取消调用 */
  signal?: AbortSignal;
};

export function askForAnswers(request: AnswerRequest, options: AskOptions = {}): Promise<AnswerReply> {
  return new Promise((resolve) => {
    if (options.signal?.aborted) {
      resolve({ ok: false, error: 'Cancelled.' });
      return;
    }
    const port = browser.runtime.connect({ name: ANSWER_PORT });
    let settled = false;
    const finish = (reply: AnswerReply) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', cancel);
      resolve(reply);
    };
    const cancel = () => {
      port.disconnect();
      finish({ ok: false, error: 'Cancelled.' });
    };
    port.onMessage.addListener((message: AnswerPortMessage) => {
      if (message.type === 'progress') options.onProgress?.(message.chars);
      else finish(message.reply);
    });
    port.onDisconnect.addListener(() => finish({ ok: false, error: 'The extension stopped before the answers came back.' }));
    options.signal?.addEventListener('abort', cancel, { once: true });
    port.postMessage(request);
  });
}

// 练习页（entrypoints/practice）：第一次使用的向导最后一步，在编出来的申请表上试一次。
// 浮层、填表引擎、Generic adapter 都是真的，用的是我存的 profile 和简历；只有两样换掉：
// - 发给 background 的消息：不写投递记录、不进答案库
// - 问 Claude：给一条写好的示范答案，不花钱
// 这是扩展自己的页面，content script 不会进来，浮层在这里自己挂。

import { ContentScriptContext } from 'wxt/utils/content-script-context';
import { generic } from '@/lib/adapters/generic';
import { DEFAULT_LLM_MODEL } from '@/lib/llm/models';
import { sortQuestions } from '@/lib/llm/prompt';
import { createOverlayUi } from '@/lib/overlay/attach';
import overlayCss from '@/lib/overlay/overlay.css?inline';
import { sendMessage, type AnswerReply, type AnswerRequest, type Message, type Reply } from '@/utils/messages';

const SAMPLE =
  'This is a sample draft. On a real application Claude writes one from your resume and the job description, if you added an API key. Edit it here, then press Apply answers.';

export async function practiceSend(message: Message): Promise<Reply> {
  return message.type === 'openOptions' ? sendMessage(message) : { ok: true };
}

/** 该问 Claude 的题都给示范答案；不该问的（薪资、同意类）照样不答 */
export async function practiceAsk(request: AnswerRequest): Promise<AnswerReply> {
  const { general, skipped } = sortQuestions(request.questions);
  const answers = general.map((q) => {
    const text = q.kind === 'text' || q.kind === 'textarea';
    return { id: q.id, answer: text ? SAMPLE : '', needsInput: !text, confidence: 'medium' as const, type: 'why_company' as const, cached: false };
  });
  return { ok: true, model: DEFAULT_LLM_MODEL, answers, skipped };
}

export async function startPractice(): Promise<void> {
  const form = document.querySelector<HTMLFormElement>('#application');
  const submitted = document.querySelector('#submitted');
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submitted) submitted.textContent = 'That is all there is to it. This was practice, so nothing was sent.';
  });
  const ctx = new ContentScriptContext('practice');
  const ui = await createOverlayUi(ctx, generic, { css: overlayCss, replace: { send: practiceSend, ask: practiceAsk } });
  ui.mount();
}

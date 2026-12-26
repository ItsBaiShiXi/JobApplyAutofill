// Review（Phase 3）：Fill 之后剩下的题问 Claude，候选答案列在浮层里；我改过、勾上，点 Apply answers 才写进页面。
// - 敏感题（规则认不出、按固定事实答的）排最前面，标“敏感”，默认不勾：要我看过、自己勾上才写
// - Claude 说资料里没有答案的（needs input）标出来，留空、不勾；我填了就自动勾上
// - 写之前再看一眼页面：这道题已经有别的答案（我在页面上自己填了）就不动
// - 我几乎不改的题型（background 说的 trusted，lib/llm/trust.ts）里 high confidence 的直接写，照样列出来；敏感题永远不算
// - 写进去的答案存进答案库，下次同样的题 Fill 直接用；和这家公司、这个岗位有关的不存（whyNotSaved）
// - 等待时显示进度，可以停下；出错（没有 API key、网络）显示原因，可以重试
// 只填，不提交：这里没有任何点击 Submit / Next 的代码，也不能加。

import type { FieldDescriptor } from '@/lib/adapters/types';
import { FillError } from '@/lib/engine/fillError';
import { questionsToAsk, whyNotSaved, writeAnswer, type PendingQuestion } from '@/lib/fill/answers';
import { currentValue, type FieldResult } from '@/lib/fill/fillForm';
import type { AskOptions } from '@/lib/llm/ask';
import type { AnswerCandidate, AnswerReply, AnswerRequest, LlmQuestion } from '@/utils/messages';
import { onTrustedClick, type H, type OverlayEnv } from './dom';

export type ReviewRound = {
  results: readonly FieldResult[];
  job: AnswerRequest['job'];
  resumeId?: string;
};

/** 写进页面的一条答案 */
export type AppliedAnswer = {
  field: FieldDescriptor;
  /** 页面上写进去的值 */
  value: string;
  candidate: AnswerCandidate;
  /** 和 Claude 给的不一样：我改过 */
  edited: boolean;
  /** 存进答案库（下次同样的题 Fill 直接用）；和这家公司、这个岗位有关的不存，见 whyNotSaved；没经我看的也不存 */
  save: boolean;
  /** 没等我点 Apply 直接写的 */
  auto?: true;
};

export type ReviewDeps = {
  h: H;
  env: OverlayEnv;
  ask(request: AnswerRequest, options: AskOptions): Promise<AnswerReply>;
  jumpTo(field: FieldDescriptor): void;
  openSettings(): void;
  /** 写进页面之后：浮层更新结果、高亮和投递记录 */
  applied(answers: AppliedAnswer[]): void;
};

export type Review = {
  el: HTMLElement;
  /** Fill 之后调：挑题、问 Claude、列出候选答案 */
  start(round: ReviewRound): Promise<void>;
  /** 再点 Fill 之前调：停掉还在进行的提问，清空 */
  reset(): void;
  /** 正在点开页面上的下拉读选项、或者正在把答案写进页面 */
  busy(): boolean;
};

type Phase = 'idle' | 'reading' | 'asking' | 'failed' | 'ready' | 'applying';

type Item = {
  pending: PendingQuestion;
  candidate: AnswerCandidate;
  use: HTMLInputElement;
  read(): string;
  result: HTMLParagraphElement;
  /** 上次写进页面的值：再写一次时，页面上是它就不算“页面已有别的答案” */
  written?: string;
};

const SENSITIVE_TEXT: Record<NonNullable<AnswerCandidate['sensitive']>, string> = {
  work_auth: 'work authorization',
  eeo: 'EEO',
  background: 'background check',
};

/** 选项不多就列成单选框，一眼看全；多了用下拉框 */
const MAX_RADIOS = 5;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function createReview(deps: ReviewDeps): Review {
  const { h, env } = deps;
  const onClick = (el: HTMLElement, handler: () => void) => onTrustedClick(env, el, handler);

  const titleId = 'apply-autofill-review-title';
  const status = h('p', { role: 'status', class: 'review-status' });
  const progress = h('progress', { 'aria-label': 'Waiting for Claude' });
  const progressText = h('span', { class: 'hint' }); // 不放进 role=status：每秒变一次，读屏会一直念
  const stopButton = h('button', { type: 'button' }, 'Stop');
  const retryButton = h('button', { type: 'button' }, 'Try again');
  const settingsButton = h('button', { type: 'button' }, 'Open Settings');
  const controls = h('div', { class: 'review-controls' }, progress, progressText, stopButton, retryButton, settingsButton);
  const list = h('ul', { class: 'answers' });
  const applyButton = h('button', { type: 'button', class: 'primary' }, 'Apply answers');
  const body = h(
    'div',
    {},
    list,
    h('div', { class: 'actions' }, applyButton),
    h('p', { class: 'hint' }, 'Only ticked answers are written. Sensitive answers start unticked: check them first.'),
  );
  const el = h('section', { class: 'review', 'aria-labelledby': titleId }, h('h3', { id: titleId }, 'Answers from Claude'), status, controls, body);

  let phase: Phase = 'idle';
  let round: ReviewRound | undefined;
  let controller: AbortController | undefined;
  let pending: PendingQuestion[] = [];
  let items: Item[] = [];
  let chars = 0;
  let message = '';

  function render(): void {
    el.hidden = phase === 'idle';
    const waiting = phase === 'reading' || phase === 'asking';
    progress.hidden = !waiting;
    progressText.hidden = phase !== 'asking' || chars === 0;
    progressText.textContent = `${chars.toLocaleString('en-US')} characters so far`;
    stopButton.hidden = phase !== 'asking';
    retryButton.hidden = settingsButton.hidden = phase !== 'failed';
    controls.hidden = !waiting && phase !== 'failed';
    body.hidden = phase !== 'ready' && phase !== 'applying';
    status.classList.toggle('warn-text', phase === 'failed');
    if (phase === 'reading') status.textContent = 'Reading the remaining questions…';
    else if (phase === 'asking') status.textContent = `Asking Claude about ${plural(pending.length, 'question')}…`;
    else status.textContent = message;
    const ticked = items.filter((item) => item.use.checked).length;
    applyButton.disabled = phase !== 'ready' || ticked === 0;
    applyButton.textContent = phase === 'applying' ? 'Writing…' : `Apply answers (${ticked})`;
  }

  // ---------- 候选答案 ----------

  function editor(question: LlmQuestion, answer: string, index: number, labelId: string): { el: HTMLElement; read(): string } {
    const { options } = question;
    if (options && options.length <= MAX_RADIOS) {
      const name = `apply-autofill-answer-${index}`;
      const radios = options.map((option) => {
        const radio = h('input', { type: 'radio', name, value: option });
        radio.checked = option === answer;
        return radio;
      });
      return {
        el: h('div', { class: 'choices' }, ...radios.map((radio, i) => h('label', { class: 'check' }, radio, options[i] ?? ''))),
        read: () => radios.find((radio) => radio.checked)?.value ?? '',
      };
    }
    if (options) {
      const select = h(
        'select',
        { 'aria-labelledby': labelId },
        h('option', { value: '' }, 'Choose…'),
        ...options.map((option) => h('option', { value: option }, option)),
      );
      select.value = answer;
      return { el: select, read: () => select.value };
    }
    const box = question.kind === 'textarea' ? h('textarea', { 'aria-labelledby': labelId }) : h('input', { type: 'text', 'aria-labelledby': labelId });
    box.value = answer;
    return { el: box, read: () => box.value.trim() };
  }

  function buildItem(p: PendingQuestion, candidate: AnswerCandidate, index: number): { li: HTMLLIElement; item: Item } {
    const { field, question } = p;
    const labelId = `apply-autofill-answer-${index}-label`;
    const jump = h('button', { type: 'button', class: 'jump' }, h('span', { class: 'label', id: labelId }, field.label || '(no label)'));
    if (candidate.sensitive) jump.append(h('span', { class: 'tag' }, `sensitive: ${SENSITIVE_TEXT[candidate.sensitive]}`));
    if (field.required) jump.append(h('span', { class: 'tag' }, 'required'));
    if (candidate.needsInput) jump.append(h('span', { class: 'tag' }, 'needs your input'));
    else if (candidate.confidence !== 'high') jump.append(h('span', { class: 'tag muted' }, `${candidate.confidence} confidence`));
    onClick(jump, () => deps.jumpTo(field));

    const edit = editor(question, candidate.answer, index, labelId);
    const use = h('input', { type: 'checkbox' });
    // 敏感题不默认勾上：要我看过才写
    use.checked = !candidate.needsInput && candidate.answer !== '' && candidate.sensitive === undefined;
    const result = h('p', { class: 'item-result' });
    result.hidden = true;
    const item: Item = { pending: p, candidate, use, read: edit.read, result };

    // 改了答案就是要用它（清空了就不用）
    env.addEventListener(edit.el, 'input', () => {
      use.checked = edit.read() !== '';
      render();
    });
    env.addEventListener(use, 'change', render);

    const li = h(
      'li',
      { class: candidate.sensitive ? 'answer sensitive' : 'answer' },
      h('fieldset', {}, h('legend', {}, jump), edit.el, h('label', { class: 'check' }, use, 'Use this answer'), result),
    );
    return { li, item };
  }

  function showAnswers(answers: AnswerCandidate[]): void {
    const byId = new Map(pending.map((p) => [p.question.id, p]));
    const rows = answers.flatMap((candidate) => {
      const p = byId.get(candidate.id);
      return p ? [{ p, candidate }] : [];
    });
    // 敏感题排最前面，其余按页面上的顺序
    rows.sort((a, b) => Number(b.candidate.sensitive !== undefined) - Number(a.candidate.sensitive !== undefined));
    const built = rows.map(({ p, candidate }, i) => buildItem(p, candidate, i));
    items = built.map((b) => b.item);
    list.replaceChildren(...built.map((b) => b.li));
    const needs = items.filter((item) => item.candidate.needsInput).length;
    message = `${plural(items.length, 'answer')} to check${needs > 0 ? `; ${needs} need${needs === 1 ? 's' : ''} your input` : ''}.`;
    phase = items.length > 0 ? 'ready' : 'idle';
  }

  // ---------- 提问 ----------

  async function ask(): Promise<void> {
    if (!round) return;
    const mine = new AbortController();
    controller = mine;
    chars = 0;
    phase = 'asking';
    render();
    const request: AnswerRequest = {
      job: round.job,
      ...(round.resumeId ? { resumeId: round.resumeId } : {}),
      questions: pending.map((p) => p.question),
    };
    const reply = await deps.ask(request, {
      signal: AbortSignal.any([env.signal, mine.signal]),
      onProgress: (total) => {
        chars = total;
        render();
      },
    });
    if (controller !== mine || env.signal.aborted) return; // 已经换了一轮（又点了 Fill）
    if (!reply.ok) {
      console.warn('[autofill] no answers from Claude', reply.error);
      message = reply.error;
      phase = 'failed';
    } else {
      console.info(
        '[autofill] answers from Claude',
        reply.model,
        reply.answers.map((a) => ({ id: a.id, needsInput: a.needsInput, confidence: a.confidence, sensitive: a.sensitive, cached: a.cached })),
      );
      showAnswers(reply.answers);
      const trusted = new Set(reply.trusted);
      const auto = (item: Item) => isAutomatic(item, trusted);
      if (items.some(auto)) {
        await apply(auto);
        return;
      }
    }
    render();
  }

  async function start(next: ReviewRound): Promise<void> {
    reset();
    round = next;
    const mine = new AbortController();
    controller = mine;
    phase = 'reading';
    render();
    try {
      pending = await questionsToAsk(next.results, { signal: AbortSignal.any([env.signal, mine.signal]) });
    } catch (err) {
      if (controller !== mine || env.signal.aborted) return;
      message = `Could not read the remaining questions: ${err instanceof Error ? err.message : String(err)}`;
      phase = 'failed';
      render();
      return;
    }
    if (controller !== mine || env.signal.aborted) return;
    if (pending.length === 0) {
      phase = 'idle';
      render();
      return;
    }
    await ask();
  }

  function reset(): void {
    controller?.abort();
    controller = undefined;
    round = undefined;
    pending = [];
    items = [];
    list.replaceChildren();
    message = '';
    phase = 'idle';
    render();
  }

  // ---------- 写进页面 ----------

  function setResult(item: Item, text: string, warn: boolean): void {
    item.result.textContent = text;
    item.result.hidden = false;
    item.result.classList.toggle('warn-text', warn);
  }

  /** 不用我看就能写：题型信得过、Claude 很有把握、资料里有答案。敏感题不管什么题型都不行 */
  function isAutomatic({ candidate, use }: Item, trusted: ReadonlySet<AnswerCandidate['type']>): boolean {
    return use.checked && candidate.sensitive === undefined && !candidate.needsInput && candidate.confidence === 'high' && trusted.has(candidate.type);
  }

  /** 写勾上的；给了 auto 就只写它挑出来的那些（没等我点 Apply） */
  async function apply(auto?: (item: Item) => boolean): Promise<void> {
    if (phase !== 'ready') return;
    const mine = round;
    phase = 'applying';
    render();
    const done: AppliedAnswer[] = [];
    let tried = 0;
    for (const item of items) {
      if (round !== mine) return; // 写到一半我又点了 Fill：换了一轮
      if (!item.use.checked || (auto && !auto(item))) continue;
      tried++;
      const { field } = item.pending;
      const value = item.read();
      if (!field.el.isConnected) {
        setResult(item, 'This question is no longer on the page.', true);
        continue;
      }
      const current = currentValue(field);
      if (current !== undefined && current !== item.written) {
        setResult(item, `The page already has an answer here ("${current}"): not changed.`, true);
        continue;
      }
      try {
        const written = await writeAnswer(field, value, { signal: env.signal });
        item.written = written;
        item.use.checked = false;
        const notSaved = whyNotSaved(field, item.candidate.type, round?.job ?? { company: '', title: '' });
        setResult(
          item,
          auto ? 'Written to the page without asking: you rarely change this kind of answer. Check it.' : notSaved ? `Written to the page. Not saved for next time: ${notSaved}.` : 'Written to the page and saved for next time.',
          false,
        );
        done.push({
          field,
          value: written,
          candidate: item.candidate,
          edited: value !== item.candidate.answer,
          save: !auto && notSaved === undefined,
          ...(auto ? { auto: true as const } : {}),
        });
      } catch (err) {
        if (env.signal.aborted) return;
        const reason = err instanceof FillError ? err.reason : String(err);
        if (!(err instanceof FillError)) console.error('[autofill] writing an answer failed', err);
        setResult(item, `Not written: ${reason}`, true);
      }
    }
    if (round !== mine) return;
    message = auto
      ? `Wrote ${plural(done.length, 'answer')} without asking; ${items.length - done.length} left here to check.`
      : `Wrote ${done.length} of ${plural(tried, 'answer')} to the page. Check them there before you submit.`;
    phase = 'ready';
    render();
    if (done.length > 0) deps.applied(done);
  }

  onClick(applyButton, () => void apply());
  onClick(stopButton, () => controller?.abort());
  onClick(retryButton, () => void ask());
  onClick(settingsButton, deps.openSettings);

  render();
  return { el, start, reset, busy: () => phase === 'reading' || phase === 'applying' };
}

// @vitest-environment jsdom
// Review（lib/overlay/review.ts）：候选答案怎么列（敏感题在前、默认不勾；要我填的留空不勾）、改了就勾上、
// 点 Apply answers 只写勾上的、页面上已经有别的答案就不动；出错能重试，能停下，换了一轮旧的回复不算。
// 真实点击（isTrusted）在 e2e 里测；这里的假 env 直接用 isTrusted: true 调监听器。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectFields } from '@/lib/adapters/collect';
import type { FieldResult } from '@/lib/fill/fillForm';
import type { AskOptions } from '@/lib/llm/ask';
import { createH, type OverlayEnv } from '@/lib/overlay/dom';
import { createReview, type AppliedAnswer, type ReviewDeps } from '@/lib/overlay/review';
import type { AnswerCandidate, AnswerReply, AnswerRequest } from '@/utils/messages';

const PAGE = `
  <label for="why">Why do you want to work at Acme?</label><textarea id="why" required></textarea>
  <label for="office">Preferred office</label>
  <select id="office"><option value="">Select...</option><option>New York</option><option>Remote</option></select>
  <fieldset><legend>Have you ever been convicted of a felony?</legend>
    <label><input type="radio" name="f" value="y">Yes</label><label><input type="radio" name="f" value="n">No</label>
  </fieldset>
  <label for="years">Years of robotics experience</label><input id="years" required>
`;

const JOB: AnswerRequest['job'] = { url: 'https://job-boards.greenhouse.io/acme/jobs/1', company: 'Acme', title: 'Robotics Engineer' };

const candidate = (id: string, answer: string, extra: Partial<AnswerCandidate> = {}): AnswerCandidate => ({
  id,
  answer,
  needsInput: false,
  confidence: 'high',
  type: 'other',
  cached: false,
  ...extra,
});

// q0 why、q1 office、q2 felony（敏感）、q3 years（资料里没有）
const ANSWERS: AnswerCandidate[] = [
  candidate('q0', 'Because Acme builds robots.', { type: 'why_company' }),
  candidate('q1', 'Remote', { confidence: 'medium' }),
  candidate('q2', 'No', { sensitive: 'background' }),
  candidate('q3', '', { needsInput: true, confidence: 'low' }),
];

type Listener = (event: Event) => void;

function setup(reply: (request: AnswerRequest, options: AskOptions) => Promise<AnswerReply> = async () => ({
  ok: true,
  model: 'claude-opus-5-5',
  answers: ANSWERS,
  skipped: [],
})) {
  document.body.innerHTML = `<form id="page">${PAGE}</form><div id="panel"></div>`;
  const results: FieldResult[] = collectFields(document.getElementById('page') ?? document.body).map((field) => ({
    field,
    status: 'unfilled',
  }));
  const clicks = new Map<EventTarget, Listener[]>();
  const page = new AbortController();
  const env = {
    signal: page.signal,
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    addEventListener: (target: EventTarget, type: string, listener: Listener) => {
      if (type === 'click') clicks.set(target, [...(clicks.get(target) ?? []), listener]);
      target.addEventListener(type, listener); // 页面脚本的 click()（isTrusted 为 false）也会到这里
    },
  } as unknown as OverlayEnv;
  const applied: AppliedAnswer[][] = [];
  const ask = vi.fn(reply);
  const deps: ReviewDeps = {
    h: createH(document),
    env,
    ask,
    jumpTo: vi.fn(),
    openSettings: vi.fn(),
    applied: (answers) => applied.push(answers),
  };
  const review = createReview(deps);
  document.getElementById('panel')?.append(review.el);

  const button = (name: string | RegExp) => {
    const found = Array.from(review.el.querySelectorAll('button')).find((b) =>
      typeof name === 'string' ? b.textContent === name : name.test(b.textContent ?? ''),
    );
    if (!found) throw new Error(`no button ${String(name)}`);
    return found;
  };
  /** 真实点击：直接调监听器，isTrusted 为 true */
  const click = async (name: string | RegExp) => {
    const target = button(name);
    for (const listener of clicks.get(target) ?? []) listener({ isTrusted: true } as Event);
    // 写的时候按钮显示 Writing…，问的时候状态显示 Asking Claude…：等它们结束
    await vi.waitFor(() => {
      expect(button(/^(Apply answers|Writing…)/).textContent).not.toBe('Writing…');
      expect(review.el.querySelector('.review-status')?.textContent).not.toMatch(/…$/);
    });
  };
  const items = () => Array.from(review.el.querySelectorAll<HTMLLIElement>('li.answer'));
  const item = (label: string) => {
    const found = items().find((li) => li.querySelector('.label')?.textContent === label);
    if (!found) throw new Error(`no item ${label}`);
    return found;
  };
  const use = (label: string) => item(label).querySelector<HTMLInputElement>('input[type=checkbox]');
  const status = () => review.el.querySelector('.review-status')?.textContent;
  const start = async () => {
    await review.start({ results, job: JOB, resumeId: 'resume-robotics' });
  };
  return { review, deps, ask, applied, button, click, items, item, use, status, start, page, results };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Review: the list', () => {
  it('asks once with the job, the resume and the questions; sensitive answers come first', async () => {
    const r = setup();
    await r.start();
    expect(r.ask).toHaveBeenCalledTimes(1);
    const request = r.ask.mock.calls[0]?.[0];
    expect(request).toMatchObject({ job: JOB, resumeId: 'resume-robotics' });
    expect(request?.questions.map((q) => q.id)).toEqual(['q0', 'q1', 'q2', 'q3']);
    expect(r.items().map((li) => li.querySelector('.label')?.textContent)).toEqual([
      'Have you ever been convicted of a felony?',
      'Why do you want to work at Acme?',
      'Preferred office',
      'Years of robotics experience',
    ]);
    expect(r.item('Have you ever been convicted of a felony?').className).toBe('answer sensitive');
    expect(r.item('Have you ever been convicted of a felony?').textContent).toContain('sensitive: background check');
    expect(r.item('Preferred office').textContent).toContain('medium confidence');
    expect(r.item('Years of robotics experience').textContent).toContain('needs your input');
    expect(r.status()).toBe('4 answers to check; 1 needs your input.');
  });

  it('ticks ordinary answers; sensitive ones and the ones that need my input start unticked', async () => {
    const r = setup();
    await r.start();
    expect(r.use('Why do you want to work at Acme?')?.checked).toBe(true);
    expect(r.use('Preferred office')?.checked).toBe(true);
    expect(r.use('Have you ever been convicted of a felony?')?.checked).toBe(false);
    expect(r.use('Years of robotics experience')?.checked).toBe(false);
    expect(r.button(/^Apply answers/).textContent).toBe('Apply answers (2)');
  });

  it('shows few options as radio buttons, free text as a text box, each named by its question', async () => {
    const r = setup();
    await r.start();
    const office = r.item('Preferred office');
    expect(Array.from(office.querySelectorAll<HTMLInputElement>('input[type=radio]'), (x) => [x.value, x.checked])).toEqual([
      ['New York', false],
      ['Remote', true],
    ]);
    const why = r.item('Why do you want to work at Acme?').querySelector('textarea');
    expect(why?.value).toBe('Because Acme builds robots.');
    const labelId = why?.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(labelId)?.textContent).toBe('Why do you want to work at Acme?');
    expect(r.item('Years of robotics experience').querySelector<HTMLInputElement>('input[type=text]')?.value).toBe('');
  });

  it('typing an answer ticks it; clearing it unticks it', async () => {
    const r = setup();
    await r.start();
    const years = r.item('Years of robotics experience').querySelector<HTMLInputElement>('input[type=text]');
    if (!years) throw new Error('no box');
    years.value = '3';
    years.dispatchEvent(new Event('input', { bubbles: true }));
    expect(r.use('Years of robotics experience')?.checked).toBe(true);
    expect(r.button(/^Apply answers/).textContent).toBe('Apply answers (3)');
    years.value = ' ';
    years.dispatchEvent(new Event('input', { bubbles: true }));
    expect(r.use('Years of robotics experience')?.checked).toBe(false);
  });

  it('stays hidden when there is nothing to ask', async () => {
    const r = setup();
    for (const result of r.results) result.status = 'filled';
    await r.start();
    expect(r.ask).not.toHaveBeenCalled();
    expect(r.review.el.hidden).toBe(true);
  });
});

describe('Review: Apply answers', () => {
  it('writes only the ticked answers, reports each one, and unticks what it wrote', async () => {
    const r = setup();
    await r.start();
    await r.click(/^Apply answers/);
    expect((document.getElementById('why') as HTMLTextAreaElement).value).toBe('Because Acme builds robots.');
    expect((document.getElementById('office') as HTMLSelectElement).value).toBe('Remote');
    expect(document.querySelector<HTMLInputElement>('input[name=f]:checked')).toBeNull(); // 敏感题没勾：不写
    expect((document.getElementById('years') as HTMLInputElement).value).toBe('');
    // 存进答案库的、不存的（和这家公司有关）分别说清楚
    expect(r.item('Preferred office').querySelector('.item-result')?.textContent).toBe(
      'Written to the page and saved for next time.',
    );
    expect(r.item('Why do you want to work at Acme?').querySelector('.item-result')?.textContent).toBe(
      'Written to the page. Not saved for next time: it is about this company or role.',
    );
    expect(r.use('Preferred office')?.checked).toBe(false);
    expect(r.status()).toBe('Wrote 2 of 2 answers to the page. Check them there before you submit.');
    expect(r.applied).toHaveLength(1);
    expect(r.applied[0]?.map((a) => [a.field.label, a.value, a.edited, a.save])).toEqual([
      ['Why do you want to work at Acme?', 'Because Acme builds robots.', false, false],
      ['Preferred office', 'Remote', false, true],
    ]);
  });

  it('a sensitive answer is written once I tick it; an edited answer is marked as edited', async () => {
    const r = setup();
    await r.start();
    const felony = r.use('Have you ever been convicted of a felony?');
    if (!felony) throw new Error('no checkbox');
    felony.checked = true;
    felony.dispatchEvent(new Event('change'));
    const why = r.item('Why do you want to work at Acme?').querySelector('textarea');
    if (!why) throw new Error('no box');
    why.value = 'I like robots.';
    why.dispatchEvent(new Event('input', { bubbles: true }));
    await r.click(/^Apply answers/);
    expect(document.querySelector<HTMLInputElement>('input[name=f]:checked')?.value).toBe('n');
    expect(r.applied[0]?.map((a) => [a.field.label, a.value, a.edited, a.candidate.sensitive, a.save])).toEqual([
      ['Have you ever been convicted of a felony?', 'No', false, 'background', true],
      ['Why do you want to work at Acme?', 'I like robots.', true, undefined, false],
      ['Preferred office', 'Remote', false, undefined, true],
    ]);
  });

  it('leaves a question alone when the page already has another answer there', async () => {
    const r = setup();
    await r.start();
    (document.getElementById('why') as HTMLTextAreaElement).value = 'Typed on the page';
    await r.click(/^Apply answers/);
    expect((document.getElementById('why') as HTMLTextAreaElement).value).toBe('Typed on the page');
    expect(r.item('Why do you want to work at Acme?').querySelector('.item-result')?.textContent).toBe(
      'The page already has an answer here ("Typed on the page"): not changed.',
    );
    expect(r.applied[0]?.map((a) => a.field.label)).toEqual(['Preferred office']);
  });

  it('writing again after an edit replaces what it wrote before', async () => {
    const r = setup();
    await r.start();
    await r.click(/^Apply answers/);
    const why = r.item('Why do you want to work at Acme?').querySelector('textarea');
    if (!why) throw new Error('no box');
    why.value = 'Second draft.';
    why.dispatchEvent(new Event('input', { bubbles: true }));
    await r.click(/^Apply answers/);
    expect((document.getElementById('why') as HTMLTextAreaElement).value).toBe('Second draft.');
  });

  it('an untrusted click (a page script) does nothing', async () => {
    const r = setup();
    await r.start();
    r.button(/^Apply answers/).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((document.getElementById('why') as HTMLTextAreaElement).value).toBe('');
  });
});

describe('Review: kinds of answers I rarely change', () => {
  const trusting = (trusted: AnswerCandidate['type'][], answers = ANSWERS) => async (): Promise<AnswerReply> => ({
    ok: true,
    model: 'claude-opus-5-5',
    answers,
    skipped: [],
    trusted,
  });

  it('writes the confident ones by itself, leaves the rest, and does not save them to the library', async () => {
    const answers = ANSWERS.map((a) => (a.id === 'q1' ? { ...a, confidence: 'high' as const } : a));
    const t = setup(trusting(['other'], answers));
    await t.start();
    expect(document.querySelector<HTMLSelectElement>('#office')?.value).toBe('Remote');
    expect(document.querySelector<HTMLTextAreaElement>('#why')?.value).toBe(''); // 别的题型照样等我
    expect(document.querySelector('input[name=f]:checked')).toBeNull(); // 敏感题的题型也是 other：不写
    expect(t.applied).toEqual([[expect.objectContaining({ value: 'Remote', auto: true, save: false, edited: false })]]);
    expect(t.status()).toBe('Wrote 1 answer without asking; 3 left here to check.');
    expect(t.use('Preferred office')?.checked).toBe(false);

    await t.click('Apply answers (1)');
    expect(t.applied[1]).toEqual([expect.objectContaining({ value: 'Because Acme builds robots.' })]);
    expect(t.applied[1]?.[0]).not.toHaveProperty('auto');
  });

  it('medium confidence still waits for me', async () => {
    const t = setup(trusting(['other']));
    await t.start();
    expect(document.querySelector<HTMLSelectElement>('#office')?.value).toBe('');
    expect(t.applied).toEqual([]);
    expect(t.status()).toBe('4 answers to check; 1 needs your input.');
  });
});

describe('Review: waiting and failures', () => {
  it('an error is shown with Try again, which asks again with the same questions', async () => {
    let first = true;
    const r = setup(async () => {
      if (first) {
        first = false;
        return { ok: false, error: 'No Claude API key yet: add one on the Settings page.' };
      }
      return { ok: true, model: 'claude-opus-5-5', answers: ANSWERS, skipped: [] };
    });
    await r.start();
    expect(r.status()).toBe('No Claude API key yet: add one on the Settings page.');
    expect(r.button('Try again').hidden).toBe(false);
    await r.click('Open Settings');
    expect(r.deps.openSettings).toHaveBeenCalled();
    await r.click('Try again');
    await vi.waitFor(() => expect(r.items()).toHaveLength(4));
    expect(r.ask.mock.calls[1]?.[0].questions).toEqual(r.ask.mock.calls[0]?.[0].questions);
  });

  it('Stop cancels the call; progress is shown while waiting', async () => {
    let signal: AbortSignal | undefined;
    const r = setup(
      (_request, options) =>
        new Promise((resolve) => {
          signal = options.signal;
          options.onProgress?.(1234);
          options.signal?.addEventListener('abort', () => resolve({ ok: false, error: 'Cancelled.' }));
        }),
    );
    const started = r.start();
    await vi.waitFor(() => expect(signal).toBeDefined());
    expect(r.status()).toBe('Asking Claude about 4 questions…');
    expect(r.review.el.textContent).toContain('1,234 characters so far');
    await r.click('Stop');
    await started;
    expect(signal?.aborted).toBe(true);
    expect(r.status()).toBe('Cancelled.');
  });

  it('a late reply from the previous round does not replace this round\'s answers (same question ids)', async () => {
    let answerFirst: (reply: AnswerReply) => void = () => {};
    let calls = 0;
    const r = setup(() => {
      calls++;
      if (calls === 1) return new Promise((resolve) => (answerFirst = resolve));
      return Promise.resolve({ ok: true, model: 'claude-opus-5-5', answers: ANSWERS, skipped: [] });
    });
    const first = r.start();
    await vi.waitFor(() => expect(r.ask).toHaveBeenCalledTimes(1));
    await r.start(); // 又点了 Fill
    expect(r.items()).toHaveLength(4);
    answerFirst({ ok: true, model: 'claude-opus-5-5', answers: [candidate('q0', 'OLD ANSWER')], skipped: [] });
    await first;
    expect(r.items()).toHaveLength(4);
    expect(r.item('Why do you want to work at Acme?').querySelector('textarea')?.value).toBe('Because Acme builds robots.');
  });

  it('a reply that arrives after Fill was pressed again is ignored', async () => {
    let answer: (reply: AnswerReply) => void = () => {};
    const r = setup(() => new Promise((resolve) => (answer = resolve)));
    const started = r.start();
    await vi.waitFor(() => expect(r.ask).toHaveBeenCalled());
    r.review.reset();
    answer({ ok: true, model: 'claude-opus-5-5', answers: ANSWERS, skipped: [] });
    await started;
    expect(r.items()).toHaveLength(0);
    expect(r.review.el.hidden).toBe(true);
  });
});

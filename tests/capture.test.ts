// @vitest-environment jsdom
// 自动存页面的 content script 这边（lib/capture/）：存下来的 HTML、去重用的指纹、要修的问题、什么时候存、发给 background 的消息。
// 真的点开列表、点 Next 在 e2e 的 pages.spec.ts 里测（jsdom 里派发的事件都不是 isTrusted，也没有布局）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AtsAdapter, FieldDescriptor } from '@/lib/adapters/types';
import { problemsOf } from '@/lib/capture/problems';
import { createPageSaver } from '@/lib/capture/save';
import { hashText, pageFingerprint, serializePage } from '@/lib/capture/serialize';
import { isAdvanceButton, LIST_SETTLE_MS, watchPage, type WatchTrigger } from '@/lib/capture/watch';
import type { FieldResult } from '@/lib/fill/fillForm';
import type { OverlayEnv } from '@/lib/overlay/dom';
import { MAX_PAGE_HTML, MessageSchema, type Message, type Reply } from '@/utils/messages';

afterEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

const $ = <E extends Element>(selector: string) => {
  const el = document.querySelector<E>(selector);
  if (!el) throw new Error(`no ${selector}`);
  return el;
};

describe('serializePage', () => {
  it('keeps what is on the page now, not what the HTML first said', () => {
    document.body.innerHTML = `
      <label for="name">Name</label><input id="name" value="old">
      <input type="checkbox" id="agree"> <input type="radio" name="r" id="r1" checked><input type="radio" name="r" id="r2">
      <select id="country"><option>Canada</option><option>United States</option></select>
      <textarea id="why">first</textarea>`;
    $<HTMLInputElement>('#name').value = 'Ada Lovelace';
    $<HTMLInputElement>('#agree').checked = true;
    $<HTMLInputElement>('#r2').checked = true;
    $<HTMLSelectElement>('#country').value = 'United States';
    $<HTMLTextAreaElement>('#why').value = 'Because <robots>';

    const saved = new DOMParser().parseFromString(serializePage(document), 'text/html');
    expect(saved.querySelector('#name')?.getAttribute('value')).toBe('Ada Lovelace');
    expect(saved.querySelector('#agree')?.hasAttribute('checked')).toBe(true);
    expect(saved.querySelector('#r1')?.hasAttribute('checked')).toBe(false);
    expect(saved.querySelector('#r2')?.hasAttribute('checked')).toBe(true);
    expect([...(saved.querySelectorAll('#country option') ?? [])].map((o) => o.hasAttribute('selected'))).toEqual([false, true]);
    expect(saved.querySelector('#why')?.textContent).toBe('Because <robots>');
    // 原来的页面没被改动
    expect($('#name').getAttribute('value')).toBe('old');
  });

  it('drops scripts, the overlay and passwords; keeps ld+json and says where the page came from', () => {
    document.head.innerHTML = `<script>window.secret = 1</script><script type="application/ld+json">{"hiringOrganization":"Acme"}</script>`;
    document.body.innerHTML = `<noscript>enable JS</noscript><input type="password" id="pw" value="attr">
      <apply-autofill><p>panel</p></apply-autofill><p>Apply</p>`;
    $<HTMLInputElement>('#pw').value = 'hunter2';

    const html = serializePage(document, new Date('2026-12-25T12:00:00Z'));
    expect(html).not.toContain('window.secret');
    expect(html).not.toContain('enable JS');
    expect(html).not.toContain('panel');
    expect(html).not.toContain('hunter2');
    expect(html).not.toContain('value="attr"');
    expect(html).toContain('hiringOrganization');
    expect(html.split('\n')[1]).toBe(`<!-- fixture source: ${location.href} | captured 2026-12-25 | scripts removed -->`);
  });
});

describe('pageFingerprint', () => {
  const FORM = `<label for="a">A</label><input id="a" class="x"><button aria-expanded="false">Choose</button>`;

  it('changes when a value, a tick or an open list changes, not when ids or classes do', () => {
    document.body.innerHTML = FORM;
    const before = pageFingerprint(document, ['step 1', 'advance']);
    expect(pageFingerprint(document, ['step 1', 'advance'])).toBe(before);

    $('#a').className = 'y';
    $('#a').id = 'b';
    expect(pageFingerprint(document, ['step 1', 'advance'])).toBe(before);

    $<HTMLInputElement>('input').value = 'Ada';
    const typed = pageFingerprint(document, ['step 1', 'advance']);
    expect(typed).not.toBe(before);

    $('button').setAttribute('aria-expanded', 'true');
    document.body.insertAdjacentHTML('beforeend', '<ul role="listbox"><li role="option">LinkedIn</li></ul>');
    const open = pageFingerprint(document, ['step 1', 'advance']);
    expect(open).not.toBe(typed);

    expect(pageFingerprint(document, ['step 2', 'advance'])).not.toBe(open);
  });

  it('ignores the overlay', () => {
    document.body.innerHTML = FORM;
    const before = pageFingerprint(document, []);
    document.body.insertAdjacentHTML('beforeend', '<apply-autofill><button>Fill</button></apply-autofill>');
    expect(pageFingerprint(document, [])).toBe(before);
  });

  it('hashText is stable and spreads small changes', () => {
    expect(hashText('abc')).toBe(hashText('abc'));
    expect(hashText('abc')).not.toBe(hashText('abd'));
  });
});

describe('problemsOf', () => {
  const field = (label: string): FieldDescriptor => ({ el: document.createElement('input'), kind: 'text', label, required: false });
  const result = (label: string, rest: Partial<FieldResult>): FieldResult => ({ field: field(label), status: 'unfilled', ...rest });

  it('keeps write failures and unknown questions, not the ones left for me', () => {
    const problems = problemsOf({
      resume: { status: 'none' },
      fields: [
        result('Name', { status: 'filled', value: 'Ada' }),
        result('How did you hear?', { reason: 'Workday search box: not supported yet, choose it yourself', failed: true }),
        result('Favorite color', { reason: 'no answer in profile' }),
        result('Country', { reason: 'no option matches the profile value' }),
        result('Are you a protected veteran?', { reason: 'sensitive: no rule for this wording' }),
        result('Salary', { reason: 'salary: fill in yourself' }),
        result('Arbitration', { reason: 'arbitration agreement: agree in this panel if you accept it' }),
        result('Resume', { reason: 'no resume chosen' }),
        result('Skills', { reason: 'multi-select: answer yourself' }),
      ],
    });
    expect(problems).toEqual([
      { label: 'How did you hear?', reason: 'Workday search box: not supported yet, choose it yourself', kind: 'failed' },
      { label: 'Favorite color', reason: 'no answer in profile', kind: 'unmatched' },
      { label: 'Country', reason: 'no option matches the profile value', kind: 'unmatched' },
      { label: 'Are you a protected veteran?', reason: 'sensitive: no rule for this wording', kind: 'unmatched' },
    ]);
  });
});

// ---------- 什么时候存 ----------

/** 假的 ctx：定时器手动跑；事件监听真的挂上，signal 一停就拿掉 */
function fakeEnv() {
  const controller = new AbortController();
  const timers = new Map<number, () => void>();
  let next = 1;
  const env: OverlayEnv = {
    signal: controller.signal,
    setTimeout: (handler: () => void) => {
      const id = next++;
      timers.set(id, handler);
      return id;
    },
    addEventListener: (target: EventTarget, type: string, handler: (event: Event) => void, options?: AddEventListenerOptions) =>
      target.addEventListener(type, handler, { ...options, signal: controller.signal }),
  } as unknown as OverlayEnv;
  const runTimers = () => {
    const due = [...timers.entries()];
    timers.clear();
    for (const [, fn] of due) fn();
  };
  return { env, runTimers, stop: () => controller.abort() };
}

/** MutationObserver 的回调在微任务里 */
const mutations = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function watch({ active = () => true, busy = () => false }: { active?: () => boolean; busy?: () => boolean } = {}) {
  const { env, runTimers, stop } = fakeEnv();
  let clock = 10_000;
  const saved: WatchTrigger[] = [];
  watchPage({
    env,
    doc: document,
    active,
    busy,
    save: (trigger) => saved.push(trigger),
    visible: (el) => !el.hasAttribute('hidden'),
    trusted: (event) => !(event instanceof CustomEvent), // 测试里 CustomEvent 当成脚本派发的
    now: () => clock,
  });
  return {
    saved,
    runTimers,
    stop,
    advance: (ms: number) => {
      clock += ms;
    },
    press: (target: Element = document.body) => target.dispatchEvent(new Event('pointerdown', { bubbles: true })),
  };
}

const LIST = (options: string[]) => `<ul role="listbox">${options.map((o) => `<li role="option">${o}</li>`).join('')}</ul>`;

describe('watchPage: lists', () => {
  it('saves a list I opened once it settles, again when its options change, not for the same list', async () => {
    document.body.innerHTML = '<button aria-haspopup="listbox">How did you hear?</button><div id="menu"></div>';
    const w = watch();
    w.press($('button'));
    $('#menu').innerHTML = LIST(['LinkedIn', 'Indeed']);
    await mutations();
    expect(w.saved).toEqual([]); // 还在等它停下来
    w.runTimers();
    expect(w.saved).toEqual(['list']);

    // 关上再打开同一个列表：一样的，不存
    w.press($('button'));
    $('#menu').innerHTML = '';
    await mutations();
    $('#menu').innerHTML = LIST(['LinkedIn', 'Indeed']);
    await mutations();
    w.runTimers();
    expect(w.saved).toEqual(['list']);

    // 打字搜索，选项变了
    $('#menu').dispatchEvent(new Event('keydown', { bubbles: true }));
    $('#menu').innerHTML = LIST(['LinkedIn']);
    await mutations();
    w.runTimers();
    expect(w.saved).toEqual(['list', 'list']);
  });

  it('ignores lists that open without me: long after my last input, or while the overlay is filling', async () => {
    document.body.innerHTML = '<div id="menu"></div>';
    let busy = false;
    const w = watch({ busy: () => busy });
    w.press();
    w.advance(5000); // Fill 过了几秒才点开它
    $('#menu').innerHTML = LIST(['Yes', 'No']);
    await mutations();
    w.runTimers();
    expect(w.saved).toEqual([]);

    w.press();
    busy = true;
    $('#menu').innerHTML = LIST(['Maybe']);
    await mutations();
    w.runTimers();
    busy = false;
    w.runTimers();
    expect(w.saved).toEqual([]);

    // 我刚点开一个列表，还没停下来就按了 Fill：等到时候浮层正忙，展开着的可能是 Fill 点开的，不存
    w.press();
    $('#menu').innerHTML = LIST(['Mine']);
    await mutations();
    busy = true;
    w.runTimers();
    busy = false;
    expect(w.saved).toEqual([]);

    // 脚本派发的点击不算我
    $('#menu').dispatchEvent(new CustomEvent('pointerdown', { bubbles: true }));
    w.advance(5000);
    $('#menu').innerHTML = LIST(['Other']);
    await mutations();
    w.runTimers();
    expect(w.saved).toEqual([]);
  });

  it('skips hidden lists and the overlay, and stops when the content script stops', async () => {
    document.body.innerHTML = '<div id="menu"></div><apply-autofill></apply-autofill>';
    const w = watch();
    w.press();
    $('#menu').innerHTML = `<ul role="listbox" hidden><li role="option">A</li></ul>`;
    $('apply-autofill').innerHTML = LIST(['Mine']);
    await mutations();
    w.runTimers();
    expect(w.saved).toEqual([]);

    w.stop();
    w.press();
    $('#menu').innerHTML = LIST(['B']);
    await mutations();
    w.runTimers();
    expect(w.saved).toEqual([]);
  });
});

describe('watchPage: Next and Submit', () => {
  it('saves when I press a Next / Continue / Submit button, not other buttons or script clicks', () => {
    document.body.innerHTML = `
      <form id="f"><button type="button" id="add">Add Another</button>
      <button type="button" data-automation-id="pageFooterNextButton" id="next"><span>Save and Continue</span></button>
      <input type="submit" id="send" value="Submit Application"></form>`;
    let mounted = true;
    const w = watch({ active: () => mounted, busy: () => true }); // 浮层正忙也存：点 Next 的一定是我
    $<HTMLElement>('#add').click();
    expect(w.saved).toEqual([]);
    $<HTMLElement>('#next span').click();
    expect(w.saved).toEqual(['advance']);
    $('#send').dispatchEvent(new CustomEvent('click', { bubbles: true }));
    expect(w.saved).toEqual(['advance']);
    mounted = false;
    $<HTMLElement>('#next').click();
    expect(w.saved).toEqual(['advance']);
    mounted = true;
    $('#f').dispatchEvent(new Event('submit', { bubbles: true }));
    expect(w.saved).toEqual(['advance', 'advance']);
  });

  it('isAdvanceButton reads the visible text or the submit value', () => {
    const button = (html: string) => {
      document.body.innerHTML = html;
      const el = document.body.firstElementChild;
      if (!el) throw new Error('no button');
      return el;
    };
    expect(isAdvanceButton(button('<button> Next </button>'))).toBe(true);
    expect(isAdvanceButton(button('<button>Continue</button>'))).toBe(true);
    expect(isAdvanceButton(button('<button>Submit application</button>'))).toBe(true);
    expect(isAdvanceButton(button('<input type="submit" value="Submit">'))).toBe(true);
    expect(isAdvanceButton(button('<button>Back</button>'))).toBe(false);
    expect(isAdvanceButton(button('<button>Next steps at Acme</button>'))).toBe(false);
    expect(isAdvanceButton(button('<button>Upload</button>'))).toBe(false);
  });

  it('waits LIST_SETTLE_MS for lists', () => {
    expect(LIST_SETTLE_MS).toBeGreaterThanOrEqual(500);
  });
});

// ---------- 发给 background ----------

const adapter = (step?: string): AtsAdapter => ({
  id: 'workday',
  detect: () => true,
  isApplicationForm: () => true,
  getJobMeta: () => ({ company: 'Acme', title: 'Engineer' }),
  resumeInput: () => null,
  collectFields: () => [],
  ...(step ? { stepName: () => step } : {}),
});

describe('createPageSaver', () => {
  it('sends the page, its step and problems; does not send the same page twice in a row', async () => {
    document.body.innerHTML = '<label for="a">A</label><input id="a">';
    const sent: Message[] = [];
    const send = vi.fn(async (m: Message): Promise<Reply> => {
      sent.push(m);
      return { ok: true, saved: true };
    });
    const save = createPageSaver({ adapter: adapter('My Experience'), doc: document, send, enabled: async () => true });
    const problems = [{ label: 'Degree', reason: 'no option matches the profile value', kind: 'unmatched' as const }];
    await save('fill', problems);
    await save('fill', problems);
    expect(sent).toHaveLength(1);
    const message = sent[0];
    expect(MessageSchema.safeParse(message).success).toBe(true);
    expect(message).toMatchObject({
      type: 'savePage',
      page: { url: location.href, ats: 'workday', company: 'Acme', title: 'Engineer', step: 'My Experience', trigger: 'fill', problems },
    });

    // 页面变了、或者换了个原因存：再发
    $<HTMLInputElement>('#a').value = 'x';
    await save('fill', problems);
    await save('advance');
    expect(sent.map((m) => (m.type === 'savePage' ? m.page.trigger : ''))).toEqual(['fill', 'fill', 'advance']);
  });

  it('sends nothing when the setting is off or the page is too large, and tries again after a failure', async () => {
    document.body.innerHTML = '<input id="a">';
    const send = vi.fn(async (): Promise<Reply> => ({ ok: false, error: 'offline' }));
    let on = false;
    const save = createPageSaver({ adapter: adapter(), doc: document, send, enabled: async () => on });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    await save('advance');
    expect(send).not.toHaveBeenCalled();

    on = true;
    await save('advance');
    await save('advance'); // 上次没存上：同一个样子也再发
    expect(send).toHaveBeenCalledTimes(2);

    document.body.insertAdjacentHTML('beforeend', `<p>${'x'.repeat(MAX_PAGE_HTML)}</p><input id="b">`);
    await save('advance');
    expect(send).toHaveBeenCalledTimes(2);
  });
});

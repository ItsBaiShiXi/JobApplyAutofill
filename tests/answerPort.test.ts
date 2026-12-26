// 答题端口（lib/background/answerPort.ts）和 content script 那一侧（lib/llm/ask.ts）：
// 只替岗位所在的页面办事；等待时发进度（最多每秒一次）和心跳；页面断开就取消调用；一个端口只答一次。
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { handleAnswerPort, type AnswerPortDeps } from '@/lib/background/answerPort';
import type { LlmClient } from '@/lib/background/llm';
import { askForAnswers } from '@/lib/llm/ask';
import { resetDbConnectionForTests, setApiKey } from '@/utils/db';
import { ANSWER_PORT, type AnswerPortMessage, type AnswerReply, type AnswerRequest } from '@/utils/messages';
import { testProfile } from './testProfile';

const JOB = 'https://job-boards.greenhouse.io/acme/jobs/1';

const REQUEST: AnswerRequest = {
  job: { url: JOB, company: 'Acme', title: 'Robotics Engineer' },
  questions: [{ id: 'why', label: 'Why Acme?', kind: 'textarea', required: true }],
};

const OK: AnswerReply = {
  ok: true,
  model: 'claude-opus-5-5',
  answers: [{ id: 'why', answer: 'Robots.', needsInput: false, confidence: 'high', type: 'why_company', cached: false }],
  skipped: [],
};

/** 假端口：background 这一侧看到的样子 */
function fakePort(name: string = ANSWER_PORT, url: string = JOB, id: string = fakeBrowser.runtime.id) {
  const onMessage: ((message: unknown) => void)[] = [];
  const onDisconnect: (() => void)[] = [];
  const posted: AnswerPortMessage[] = [];
  const disconnect = vi.fn();
  const port = {
    name,
    sender: { id, url, tab: { id: 7 } },
    postMessage: (message: AnswerPortMessage) => posted.push(message),
    disconnect,
    onMessage: { addListener: (fn: (message: unknown) => void) => onMessage.push(fn) },
    onDisconnect: { addListener: (fn: () => void) => onDisconnect.push(fn) },
  };
  return {
    port: port as unknown as Browser.runtime.Port,
    posted,
    disconnect,
    send: (message: unknown) => onMessage.forEach((fn) => fn(message)),
    /** 页面关了或换页 */
    pageGone: () => onDisconnect.forEach((fn) => fn()),
  };
}

const done = (posted: AnswerPortMessage[]) => posted.find((m) => m.type === 'done');
const progress = (posted: AnswerPortMessage[]) => posted.flatMap((m) => (m.type === 'progress' ? [m.chars] : []));

function deps(answer: AnswerPortDeps['answer'] = async () => OK): AnswerPortDeps & { answer: ReturnType<typeof vi.fn> } {
  return {
    loadInputs: async () => ({
      ok: true,
      inputs: { model: 'claude-opus-5-5', profile: testProfile(), resumeText: '', client: {} as LlmClient },
    }),
    answer: vi.fn(answer),
    trusted: async () => [],
    heartbeatMs: 10_000,
  };
}

beforeEach(async () => {
  fakeBrowser.reset();
  await resetDbConnectionForTests();
  globalThis.indexedDB = new IDBFactory();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('handleAnswerPort', () => {
  it('answers once, then says done and hangs up', async () => {
    const d = deps();
    const p = fakePort();
    handleAnswerPort(p.port, d);
    p.send(REQUEST);
    p.send(REQUEST); // 一个端口只答一次
    await vi.waitFor(() => expect(done(p.posted)).toBeDefined());
    expect(done(p.posted)).toEqual({ type: 'done', reply: OK });
    expect(d.answer).toHaveBeenCalledTimes(1);
    expect(d.answer.mock.calls[0]?.[0]).toEqual(REQUEST);
    expect(p.disconnect).toHaveBeenCalledTimes(1);
  });

  it('ignores ports with another name', () => {
    const d = deps();
    const p = fakePort('somethingElse');
    handleAnswerPort(p.port, d);
    p.send(REQUEST);
    expect(p.posted).toEqual([]);
    expect(d.answer).not.toHaveBeenCalled();
  });

  it.each<[string, unknown, ReturnType<typeof fakePort>, string]>([
    ['malformed request', { job: { url: JOB } }, fakePort(), 'malformed request'],
    ['another site', REQUEST, fakePort(ANSWER_PORT, 'https://evil.example/apply'), 'the request does not belong to the page that sent it'],
    ['another extension', REQUEST, fakePort(ANSWER_PORT, JOB, 'other-extension'), 'the request does not belong to the page that sent it'],
  ])('refuses: %s', async (_name, message, p, error) => {
    const d = deps();
    handleAnswerPort(p.port, d);
    p.send(message);
    await vi.waitFor(() => expect(done(p.posted)).toEqual({ type: 'done', reply: { ok: false, error } }));
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('refuses a site I have not clicked "Fill this page" on', async () => {
    const url = 'https://jobs.example.com/apply/1';
    const p = fakePort(ANSWER_PORT, url);
    const d = deps();
    handleAnswerPort(p.port, d);
    p.send({ ...REQUEST, job: { ...REQUEST.job, url } });
    await vi.waitFor(() => expect(done(p.posted)).toBeDefined());
    expect(done(p.posted)).toMatchObject({ reply: { ok: false } });
    expect(d.answer).not.toHaveBeenCalled();
  });

  it('says what is missing before spending anything: API key first, then profile', async () => {
    const noKey = fakePort();
    handleAnswerPort(noKey.port);
    noKey.send(REQUEST);
    await vi.waitFor(() => expect(done(noKey.posted)).toBeDefined());
    expect(done(noKey.posted)).toEqual({
      type: 'done',
      reply: { ok: false, error: 'No Claude API key yet: add one on the Settings page.' },
    });

    await setApiKey('sk-ant-test');
    const noProfile = fakePort();
    handleAnswerPort(noProfile.port);
    noProfile.send(REQUEST);
    await vi.waitFor(() => expect(done(noProfile.posted)).toBeDefined());
    expect(done(noProfile.posted)).toEqual({
      type: 'done',
      reply: { ok: false, error: 'No valid profile yet: fill it in on the Settings page.' },
    });
  });

  it('sends progress at most once a second, plus a heartbeat every 10 seconds while nothing arrives', async () => {
    vi.useFakeTimers();
    let report: (chars: number) => void = () => {};
    let finish: (reply: AnswerReply) => void = () => {};
    const d = deps(
      (_request, inputs) =>
        new Promise((resolve) => {
          report = (chars) => inputs.onProgress?.(chars);
          finish = resolve;
        }),
    );
    const p = fakePort();
    handleAnswerPort(p.port, d);
    p.send(REQUEST);
    await vi.waitFor(() => expect(d.answer).toHaveBeenCalled());

    report(10);
    report(20); // 同一秒里：不发
    await vi.advanceTimersByTimeAsync(1000);
    report(30);
    expect(progress(p.posted)).toEqual([10, 30]);

    await vi.advanceTimersByTimeAsync(10_000); // 模型在思考，没有新字：心跳照发
    expect(progress(p.posted)).toEqual([10, 30, 30]);

    finish(OK);
    await vi.advanceTimersByTimeAsync(0);
    expect(done(p.posted)).toEqual({ type: 'done', reply: OK });
    expect(p.posted).toHaveLength(4);
    expect(vi.getTimerCount()).toBe(0); // 答完心跳就停
  });

  it('cancels the call when the page goes away, and posts nothing after that', async () => {
    let signal: AbortSignal | undefined;
    let finish: (reply: AnswerReply) => void = () => {};
    const d = deps(
      (_request, inputs) =>
        new Promise((resolve) => {
          signal = inputs.signal;
          finish = resolve;
        }),
    );
    const p = fakePort();
    handleAnswerPort(p.port, d);
    p.send(REQUEST);
    await vi.waitFor(() => expect(signal).toBeDefined());
    expect(signal?.aborted).toBe(false);

    p.pageGone();
    expect(signal?.aborted).toBe(true);
    finish({ ok: false, error: 'Cancelled.' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(p.posted).toEqual([]);
    expect(p.disconnect).not.toHaveBeenCalled();
  });

  it('an unexpected error still ends with done and a readable message', async () => {
    const p = fakePort();
    handleAnswerPort(
      p.port,
      deps(async () => {
        throw new Error('boom');
      }),
    );
    p.send(REQUEST);
    await vi.waitFor(() => expect(done(p.posted)).toEqual({ type: 'done', reply: { ok: false, error: 'boom' } }));
    expect(p.disconnect).toHaveBeenCalled();
  });
});

describe('askForAnswers (content script side)', () => {
  /** 假端口：content script 这一侧看到的样子 */
  function connectSpy() {
    const onMessage: ((message: AnswerPortMessage) => void)[] = [];
    const onDisconnect: (() => void)[] = [];
    const sent: unknown[] = [];
    const disconnect = vi.fn();
    const port = {
      postMessage: (message: unknown) => sent.push(message),
      disconnect,
      onMessage: { addListener: (fn: (message: AnswerPortMessage) => void) => onMessage.push(fn) },
      onDisconnect: { addListener: (fn: () => void) => onDisconnect.push(fn) },
    };
    const connect = vi.spyOn(browser.runtime, 'connect').mockReturnValue(port as unknown as Browser.runtime.Port);
    return {
      connect,
      sent,
      disconnect,
      reply: (message: AnswerPortMessage) => onMessage.forEach((fn) => fn(message)),
      backgroundGone: () => onDisconnect.forEach((fn) => fn()),
    };
  }

  it('connects to the answer port, sends the request, reports progress, resolves with the reply', async () => {
    const bg = connectSpy();
    const seen: number[] = [];
    const reply = askForAnswers(REQUEST, { onProgress: (n) => seen.push(n) });
    expect(bg.connect).toHaveBeenCalledWith({ name: ANSWER_PORT });
    expect(bg.sent).toEqual([REQUEST]);
    bg.reply({ type: 'progress', chars: 120 });
    bg.reply({ type: 'done', reply: OK });
    bg.backgroundGone(); // background 答完就挂断：不影响已经拿到的结果
    expect(await reply).toEqual(OK);
    expect(seen).toEqual([120]);
  });

  it('the background going away before the reply is an error, not a hang', async () => {
    const bg = connectSpy();
    const reply = askForAnswers(REQUEST);
    bg.backgroundGone();
    expect(await reply).toEqual({ ok: false, error: 'The extension stopped before the answers came back.' });
  });

  it('cancelling hangs up so the background stops the call', async () => {
    const bg = connectSpy();
    const controller = new AbortController();
    const reply = askForAnswers(REQUEST, { signal: controller.signal });
    controller.abort();
    expect(await reply).toEqual({ ok: false, error: 'Cancelled.' });
    expect(bg.disconnect).toHaveBeenCalled();

    const before = new AbortController();
    before.abort();
    bg.connect.mockClear();
    expect(await askForAnswers(REQUEST, { signal: before.signal })).toEqual({ ok: false, error: 'Cancelled.' });
    expect(bg.connect).not.toHaveBeenCalled();
  });
});

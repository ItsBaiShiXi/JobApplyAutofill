// @vitest-environment jsdom
// 我点了 Submit 之后认不认得出提交成功（lib/fill/submitWatch.ts，Ashby、Workday、别的网站），和自动 Fill 之前等页面消停（lib/fill/quiet.ts）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ashby } from '@/lib/adapters/ashby';
import { workday } from '@/lib/adapters/workday';
import type { AtsAdapter } from '@/lib/adapters/types';
import { QUIET_MAX_MS, QUIET_MS, waitForQuiet } from '@/lib/fill/quiet';
import { APPLIED_WATCH_MS, isSubmitButton, saysSubmitted, watchApplied, watchSubmission, WATCH_MS } from '@/lib/fill/submitWatch';
import type { OverlayEnv } from '@/lib/overlay/dom';

let page = new AbortController();
const env = () =>
  ({
    signal: page.signal,
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    addEventListener: (target: EventTarget, type: string, fn: (e: Event) => void, options?: AddEventListenerOptions) =>
      target.addEventListener(type, fn, { ...options, signal: page.signal }),
  }) as unknown as OverlayEnv;

beforeEach(() => {
  vi.useFakeTimers();
  page = new AbortController();
  // jsdom 不实现表单提交；也没有 innerText，相邻的块会粘在一起，下面的 HTML 用换行隔开
  document.addEventListener('submit', (e) => e.preventDefault(), { signal: page.signal });
});
afterEach(() => {
  page.abort();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const generic: Pick<AtsAdapter, 'isApplicationForm' | 'submitted'> = { isApplicationForm: (doc) => doc.querySelector('form') !== null };

function watch(adapter = generic, trusted?: (e: Event) => boolean) {
  const submitted = vi.fn();
  watchSubmission({ env: env(), doc: document, adapter, onSubmitted: submitted, trusted: trusted ?? (() => true) });
  return submitted;
}
const click = (selector: string) => document.querySelector<HTMLElement>(selector)?.click();
const FORM = '<form><input required><button type="button" id="go">Submit application</button></form>';

describe('watchSubmission', () => {
  it('reports once when the form gives way to a thank-you message after my click', () => {
    document.body.innerHTML = FORM;
    const submitted = watch();
    click('#go');
    vi.advanceTimersByTime(3000);
    expect(submitted).not.toHaveBeenCalled(); // 还在提交
    document.body.innerHTML = '<h1>Thank you for applying!</h1>';
    vi.advanceTimersByTime(WATCH_MS);
    expect(submitted).toHaveBeenCalledExactlyOnceWith(location.href);
  });

  it('says which page I pressed Submit on right away, before anything is known', () => {
    document.body.innerHTML = FORM;
    const submitting = vi.fn();
    const submitted = vi.fn();
    watchSubmission({ env: env(), doc: document, adapter: generic, onSubmitting: submitting, onSubmitted: submitted, trusted: () => true });
    click('#go');
    expect(submitting).toHaveBeenCalledExactlyOnceWith(location.href);
    expect(submitted).not.toHaveBeenCalled();
  });

  it('does not count: no click, a page script’s click, the form still there, text that was there before, too late', () => {
    document.body.innerHTML = FORM;
    const untrusted = watch(generic, () => false);
    const submitted = watch();
    document.body.innerHTML = '<h1>Thank you for applying</h1>';
    vi.advanceTimersByTime(5000);
    expect(submitted).not.toHaveBeenCalled();

    document.body.innerHTML = `<p>Your application was submitted</p>\n${FORM}`; // 以前申请过的提示
    click('#go');
    document.querySelector('form')?.remove();
    vi.advanceTimersByTime(WATCH_MS);
    expect(submitted).not.toHaveBeenCalled();

    document.body.innerHTML = FORM;
    click('#go');
    document.body.insertAdjacentHTML('beforeend', '\n<p>Thank you for applying</p>'); // 申请表还在
    vi.advanceTimersByTime(WATCH_MS + 1000);
    document.querySelector('form')?.remove(); // 一分钟以后
    vi.advanceTimersByTime(5000);
    expect(submitted).not.toHaveBeenCalled();
    expect(untrusted).not.toHaveBeenCalled();
  });

  it('Next does not start it; pressing Enter in the form does', () => {
    document.body.innerHTML = '<form><button type="button" id="next">Next</button></form>';
    const submitted = watch();
    click('#next');
    document.body.innerHTML = '<p>Application received</p>';
    vi.advanceTimersByTime(5000);
    expect(submitted).not.toHaveBeenCalled();

    document.body.innerHTML = FORM;
    document.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    document.body.innerHTML = '<p>Application received</p>';
    vi.advanceTimersByTime(5000);
    expect(submitted).toHaveBeenCalledOnce();
  });

  it('Ashby: its success container, whatever the company wrote in it', () => {
    document.body.innerHTML = '<p>We review every application received.</p><div class="ashby-application-form-container"><button id="go">Submit Application</button></div>';
    const submitted = watch(ashby);
    click('#go');
    document.body.innerHTML = '<div class="ashby-application-form-failure-container">Try again</div>';
    vi.advanceTimersByTime(2000);
    expect(submitted).not.toHaveBeenCalled();
    document.body.innerHTML = '<div class="ashby-application-form-success-container">Talk soon</div>';
    vi.advanceTimersByTime(2000);
    expect(submitted).toHaveBeenCalledOnce();
  });

  it('Workday: a message over the review step counts even while the step is still there', () => {
    document.body.innerHTML = `<div data-automation-id="applyFlowPage"><div data-automation-id="formField-x">Name</div></div>
      <button data-automation-id="pageFooterNextButton" id="go">Submit</button>`;
    const submitted = watch(workday);
    click('#go');
    document.body.insertAdjacentHTML('beforeend', '\n<div role="dialog">You have submitted your application</div>');
    vi.advanceTimersByTime(2000);
    expect(submitted).toHaveBeenCalledOnce();
  });
});

const NOTICE = '<h2>AI Engineer</h2>\n<div>You applied for this job on January 1, 2027.</div>\n<button>View Application</button>';

describe('Workday goes back to the job page, which only says when I applied', () => {
  it('counts right after my Submit', () => {
    document.body.innerHTML = '<div data-automation-id="applyFlowPage"><button id="go">Submit</button></div>';
    const submitted = watch(workday);
    click('#go');
    document.body.innerHTML = NOTICE;
    vi.advanceTimersByTime(2000);
    expect(submitted).toHaveBeenCalledOnce();
  });

  it.each([
    ['You applied for this job on January 1, 2027.', '2027-01-01'],
    ['You applied for this job on 1 January 2027', '2027-01-01'],
    ['You applied for this job on 01/02/2027.', undefined], // 分不清哪天
    ['Apply for this job by January 1, 2027', undefined],
  ])('%s → %s', (text, date) => {
    document.body.textContent = text;
    expect(workday.appliedOn?.(document)).toBe(date);
  });

  function look() {
    const applied = vi.fn();
    return { applied, open: watchApplied(env(), document, (doc) => workday.appliedOn?.(doc), applied) };
  }

  it('a job page opened later is reported once, when the page has drawn it', () => {
    const { applied, open } = look();
    open(false);
    vi.advanceTimersByTime(3000);
    expect(applied).not.toHaveBeenCalled();
    document.body.innerHTML = NOTICE;
    vi.advanceTimersByTime(APPLIED_WATCH_MS);
    expect(applied).toHaveBeenCalledExactlyOnceWith(location.href, '2027-01-01');
  });

  it('going to another job: the notice still there from the last job does not count, a new one does', () => {
    document.body.innerHTML = NOTICE;
    const { applied, open } = look();
    open(true);
    vi.advanceTimersByTime(3000);
    expect(applied).not.toHaveBeenCalled();
    document.body.innerHTML = '<h2>Loading</h2>';
    vi.advanceTimersByTime(1000);
    document.body.innerHTML = NOTICE;
    vi.advanceTimersByTime(1000);
    expect(applied).toHaveBeenCalledOnce();
  });
});

describe('the words', () => {
  it.each([
    ['Thank you for applying to Acme', true],
    ['Thanks for submitting your application', true],
    ['Your application has been successfully submitted.', true],
    ['Application Submitted', true],
    ['We’ve received your application', true],
    ['Thank you for your interest in Acme', false],
    ['Your application could not be submitted', false],
    ['Submit your application by Friday', false],
    ['Your application was not submitted', false],
  ])('%s → %s', (text, expected) => {
    document.body.textContent = text;
    expect(saysSubmitted(document)).toBe(expected);
  });

  it('knows a submit button by its text', () => {
    document.body.innerHTML = '<button>Submit</button><input type="submit" value="Send application"><button>Save and Continue</button><button>Submit a referral</button>';
    expect([...document.body.children].map(isSubmitButton)).toEqual([true, true, false, false]);
  });
});

describe('waitForQuiet', () => {
  it('waits for the page to stop changing, but not forever', async () => {
    const done = vi.fn();
    void waitForQuiet(env(), document).then(done);
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(QUIET_MS / 2);
      document.body.append(document.createElement('p'));
    }
    await vi.advanceTimersByTimeAsync(QUIET_MS / 2);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(done).toHaveBeenCalledOnce();

    const busy = vi.fn();
    void waitForQuiet(env(), document).then(busy);
    for (let t = 0; t <= QUIET_MAX_MS + 1000; t += 500) {
      document.body.append(document.createElement('p'));
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(busy).toHaveBeenCalledOnce();
  });
});

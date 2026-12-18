// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { sleep, waitFor, waitForSelector } from '@/lib/engine/waitFor';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('waitFor', () => {
  it('resolves at once when the condition already holds', async () => {
    await expect(waitFor(() => 42)).resolves.toBe(42);
  });

  it('resolves when the DOM changes', async () => {
    const found = waitForSelector('#late', { timeout: 1000 });
    setTimeout(() => {
      const div = document.createElement('div');
      div.id = 'late';
      document.body.append(div);
    }, 20);
    expect((await found).id).toBe('late');
  });

  it('notices attribute changes', async () => {
    const input = document.createElement('input');
    document.body.append(input);
    const expanded = waitFor(() => input.getAttribute('aria-expanded') === 'true', { timeout: 1000 });
    setTimeout(() => input.setAttribute('aria-expanded', 'true'), 20);
    await expect(expanded).resolves.toBe(true);
  });

  it('rejects with what it was waiting for after the timeout', async () => {
    await expect(waitFor(() => false, { timeout: 30, what: 'the menu' })).rejects.toThrow(
      /timed out after 30 ms waiting for the menu/,
    );
  });

  it('re-checks on an interval when the page does not change', async () => {
    const start = Date.now();
    await expect(waitFor(() => Date.now() - start > 50, { timeout: 1000, interval: 10 })).resolves.toBe(true);
  });

  it('rejects when the check throws', async () => {
    await expect(
      waitFor(() => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });

  it('stops when the signal aborts', async () => {
    const controller = new AbortController();
    const waiting = waitFor(() => false, { timeout: 5000, signal: controller.signal });
    controller.abort(new Error('content script invalidated'));
    await expect(waiting).rejects.toThrow('content script invalidated');
  });

  it('rejects at once with an aborted signal', async () => {
    await expect(waitFor(() => true, { signal: AbortSignal.abort(new Error('gone')) })).rejects.toThrow('gone');
  });
});

describe('sleep', () => {
  it('waits and can be cancelled', async () => {
    await expect(sleep(5)).resolves.toBeUndefined();
    const controller = new AbortController();
    const sleeping = sleep(5000, controller.signal);
    controller.abort(new Error('stop'));
    await expect(sleeping).rejects.toThrow('stop');
  });
});

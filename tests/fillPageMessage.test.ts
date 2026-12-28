// popup 里 “Fill this page” 之后的话：挂上了就关掉 popup（undefined），否则说为什么。
import { describe, expect, it } from 'vitest';
import { fillPageMessage } from '@/lib/ui/fillPageMessage';

describe('fillPageMessage', () => {
  it('the panel is on the page: nothing to say, the popup closes', () => {
    expect(fillPageMessage({ ok: true, page: 'mounted' })).toBeUndefined();
    expect(fillPageMessage({ ok: true, page: 'filling' })).toBeUndefined();
  });

  it('explains a supported site, a page without a form, and errors', () => {
    expect(fillPageMessage({ ok: true, page: 'supported' })).toMatch(/^This site is supported, but there is no application form/);
    expect(fillPageMessage({ ok: true, page: 'no-form' })).toMatch(/^No application form found on this page/);
    expect(fillPageMessage({ ok: true })).toMatch(/^No application form found on this page/);
    expect(fillPageMessage({ ok: false, error: 'Chrome does not let the extension run on this page' })).toBe(
      'Chrome does not let the extension run on this page',
    );
  });
});

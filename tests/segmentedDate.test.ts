// @vitest-environment jsdom
// 分段的日期输入（Workday 的 月 / 年 两格 spinbutton，lib/engine/segmentedDate.ts）
import { describe, expect, it } from 'vitest';
import { FillError } from '@/lib/engine/fillError';
import { isSegmentedDate, segmentedDateValue, setSegmentedDate } from '@/lib/engine/segmentedDate';

/** 一个 role=group，里面按顺序几格；格写成 "Month" / "Year" / "Day"（aria-label），或 "max:12"（只有 aria-valuemax） */
function group(...parts: string[]): HTMLElement {
  const el = document.createElement('div');
  el.setAttribute('role', 'group');
  for (const part of parts) {
    const input = document.createElement('input');
    input.setAttribute('role', 'spinbutton');
    if (part.startsWith('max:')) input.setAttribute('aria-valuemax', part.slice(4));
    else input.setAttribute('aria-label', part);
    el.append(input);
  }
  document.body.append(el);
  return el;
}

const boxes = (el: Element) => Array.from(el.querySelectorAll('input'));

describe('isSegmentedDate', () => {
  it('a group of month / day / year boxes, told apart by aria-label or aria-valuemax', () => {
    expect(isSegmentedDate(group('Month', 'Year'))).toBe(true);
    expect(isSegmentedDate(group('Year'))).toBe(true);
    expect(isSegmentedDate(group('max:12', 'max:31', 'max:9999'))).toBe(true);
    expect(isSegmentedDate(group('Month'))).toBe(false); // 没有年
    expect(isSegmentedDate(group('Month', 'Month', 'Year'))).toBe(false);
    expect(isSegmentedDate(group('Hour', 'Year'))).toBe(false);
    const notGroup = group('Month', 'Year');
    notGroup.removeAttribute('role');
    expect(isSegmentedDate(notGroup)).toBe(false);
  });
});

describe('segmentedDateValue', () => {
  it('reads every box in page order; one empty box means no date', () => {
    const el = group('Month', 'Year');
    expect(segmentedDateValue(el)).toBeUndefined();
    const [month, year] = boxes(el);
    if (!month || !year) throw new Error('boxes');
    month.value = '9';
    expect(segmentedDateValue(el)).toBeUndefined();
    year.value = '2025';
    expect(segmentedDateValue(el)).toBe('09/2025');
    // 框里空着、页面只更新了 aria-valuenow 也算
    month.value = '';
    month.setAttribute('aria-valuenow', '11');
    expect(segmentedDateValue(el)).toBe('11/2025');
    month.setAttribute('aria-valuenow', 'x');
    expect(segmentedDateValue(el)).toBeUndefined();
  });
});

describe('setSegmentedDate', () => {
  it('writes each box with input events and returns what the page shows', () => {
    const el = group('Month', 'Year');
    const events: string[] = [];
    el.addEventListener('input', (event) => events.push((event.target as HTMLInputElement).getAttribute('aria-label') ?? ''));
    expect(setSegmentedDate(el, { year: 2025, month: 6 }, 'From')).toBe('06/2025');
    expect(boxes(el).map((b) => b.value)).toEqual(['6', '2025']);
    expect(events).toEqual(['Month', 'Year']);
  });

  it('a year-only box takes the year of a month', () => {
    const el = group('Year');
    expect(setSegmentedDate(el, { year: 2022, month: 8 }, 'From')).toBe('2022');
  });

  it('a full date in month / day / year boxes', () => {
    const el = group('Month', 'Day', 'Year');
    expect(setSegmentedDate(el, { year: 2027, month: 1, day: 4 }, 'Start date')).toBe('01/04/2027');
  });

  it('missing a part the page needs: does not guess, writes nothing', () => {
    const el = group('Month', 'Day', 'Year');
    expect(() => setSegmentedDate(el, { year: 2027, month: 1 }, 'Start date')).toThrow('the date has no day: fill it in yourself');
    expect(boxes(el).map((b) => b.value)).toEqual(['', '', '']);
    expect(() => setSegmentedDate(group('Month', 'Year'), { year: 2027 }, 'From')).toThrow(FillError);
  });

  it('the page throws the value away: says so', () => {
    const el = group('Month', 'Year');
    el.addEventListener('input', (event) => {
      const box = event.target as HTMLInputElement;
      if (box.getAttribute('aria-label') === 'Month') box.value = '';
    });
    expect(() => setSegmentedDate(el, { year: 2025, month: 6 }, 'From')).toThrow(
      'the page did not take the date (wanted 06/2025, shows nothing)',
    );
  });

  it('not a date group', () => {
    expect(() => setSegmentedDate(document.createElement('div'), { year: 2025 }, 'From')).toThrow('not a date input');
  });
});

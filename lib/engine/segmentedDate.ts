// 分段的日期输入（Workday）：一个 role=group 里几格 role=spinbutton，月、日、年各一格
// （经历的起止是 月 / 年，教育的起止只有一格年）。每一格按 aria-label（Month / Day / Year）认，
// 没有 aria-label 就看 aria-valuemax（12 = 月，31 = 日，更大 = 年）。
// 一格一格写（原生 setter + input 事件，和文本框一样），写完核对每一格的值；页面没收下就报错，让我自己填。

import { FillError } from './fillError';
import { setNativeValue } from './setValue';

export type DateParts = { year: number; month?: number; day?: number };

type Part = keyof DateParts;

const SPIN = 'input[role="spinbutton"]';

function partOf(input: HTMLInputElement): Part | undefined {
  const label = (input.getAttribute('aria-label') ?? '').trim().toLowerCase();
  if (label === 'month' || label === 'day' || label === 'year') return label;
  const max = Number(input.getAttribute('aria-valuemax'));
  if (max === 12) return 'month';
  if (max === 31) return 'day';
  if (max >= 1000) return 'year';
  return undefined;
}

/** 各格，按页面顺序；有认不出的格、或者没有年这一格，返回 undefined（不是分段日期） */
function sections(el: Element): [Part, HTMLInputElement][] | undefined {
  const found: [Part, HTMLInputElement][] = [];
  for (const input of el.querySelectorAll<HTMLInputElement>(SPIN)) {
    const part = partOf(input);
    if (!part || found.some(([p]) => p === part)) return undefined;
    found.push([part, input]);
  }
  return found.some(([part]) => part === 'year') ? found : undefined;
}

export function isSegmentedDate(el: Element): boolean {
  return el.getAttribute('role') === 'group' && sections(el) !== undefined;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 每一格里的数（页面上显示 "09"，框里是 "9"）；空的或不是数返回 undefined */
function numberIn(input: HTMLInputElement): number | undefined {
  const raw = input.value.trim() || input.getAttribute('aria-valuenow')?.trim() || '';
  return /^\d+$/.test(raw) ? Number(raw) : undefined;
}

function format(parts: Partial<DateParts>, order: Part[]): string {
  return order.map((part) => (part === 'year' ? String(parts.year) : pad2(parts[part] ?? 0))).join('/');
}

/** 现在的值，按格的顺序写成 "09/2025"、"2021"；有一格空着就算没填，返回 undefined */
export function segmentedDateValue(el: Element): string | undefined {
  const found = sections(el);
  if (!found) return undefined;
  const parts: Partial<DateParts> = {};
  for (const [part, input] of found) {
    const n = numberIn(input);
    if (n === undefined) return undefined;
    parts[part] = n;
  }
  return format(parts, found.map(([part]) => part));
}

/** 写进去，返回写好的值（"09/2025"）。日期里缺页面要的那一格（只有年份，页面要月份）就报错，不猜 */
export function setSegmentedDate(el: Element, date: DateParts, label: string): string {
  const found = sections(el);
  if (!found) throw new FillError(label, 'not a date input with month / year boxes');
  for (const [part] of found) {
    if (date[part] === undefined) throw new FillError(label, `the date has no ${part}: fill it in yourself`);
  }
  for (const [part, input] of found) setNativeValue(input, String(date[part]));
  const wanted = format(date, found.map(([part]) => part));
  const got = segmentedDateValue(el);
  if (got !== wanted) throw new FillError(label, `the page did not take the date (wanted ${wanted}, shows ${got ?? 'nothing'})`);
  return got;
}

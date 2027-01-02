// 投递日期：表单里选的、页面上写着的都只有哪一天，记成时间。

/** 本地日期 "YYYY-MM-DD"（<input type=date> 的格式） */
export function localDate(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** 今天的记现在的时间；以前的只知道是哪天，记那天中午 */
export function submittedAtFrom(date: string, now: number): number {
  return !date || date === localDate(now) ? now : new Date(`${date}T12:00:00`).getTime();
}

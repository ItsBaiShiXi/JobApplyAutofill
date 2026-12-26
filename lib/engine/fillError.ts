/** 填某个字段失败。reason 是浮层里显示的原因（不带题目：题目里可能有冒号，"Education 1: Degree"，不能从 message 里切） */
export class FillError extends Error {
  override name = 'FillError';

  constructor(
    readonly label: string,
    readonly reason: string,
  ) {
    super(`[autofill] ${label || '(no label)'}: ${reason}`);
  }
}

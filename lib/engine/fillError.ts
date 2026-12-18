/** 填某个字段失败。label 用来汇总到 FillReport 的 unfilledLabels */
export class FillError extends Error {
  override name = 'FillError';

  constructor(
    readonly label: string,
    reason: string,
  ) {
    super(`[autofill] ${label || '(no label)'}: ${reason}`);
  }
}

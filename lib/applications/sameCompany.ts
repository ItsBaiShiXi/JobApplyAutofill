// “同一家公司投太多”的界限：background 查投递记录（companyHistory.ts）和浮层显示提醒（lib/overlay/text.ts）共用。
// 单独一个文件：浮层在 content script 里，不能把 IndexedDB 的代码打包进去。

export const SAME_COMPANY_DAYS = 30;
/** 这么多天里同一家公司已经有这么多个（不算这个岗位），再投就超过了：浮层里警告 */
export const SAME_COMPANY_LIMIT = 3;

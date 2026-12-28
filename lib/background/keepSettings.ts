// 2026-12-27 起，自动存申请页、自动导出文件默认都是关的：给别人用时，不该没问过就存页面、写文件。
// 在那以前就在用的（已经有 profile）保持原来的样子：没设过的写成“开”，自己关过的不动。
// 只看一次：第一次跑这个版本时没有 profile 的就是新用户，以后填了 profile 也不会再走到这里。

import { storage } from 'wxt/utils/storage';
import { getStoredAutomation, profileItem, type Automation } from '@/utils/storage';

const checkedItem = storage.defineItem<boolean>('local:settingsKept', { fallback: false });

/** 写了旧的设置返回 true */
export async function keepOldSettings(): Promise<boolean> {
  if (await checkedItem.getValue()) return false;
  if ((await profileItem.getValue()) === null) {
    await checkedItem.setValue(true);
    return false;
  }
  const [savePages, automation] = await Promise.all([
    storage.getItem<boolean>('local:savePages'),
    getStoredAutomation(),
  ]);
  // 一次写完：不会只写了一半就记成看过了
  await storage.setItems([
    { key: 'local:savePages', value: savePages ?? true },
    { key: 'local:automation', value: { exportFiles: true, ...automation } satisfies Partial<Automation> },
    { item: checkedItem, value: true },
  ]);
  return true;
}

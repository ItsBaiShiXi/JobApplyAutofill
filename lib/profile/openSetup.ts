// 打开设置页：还没有 profile 时开的是第一次使用的向导（设置页的 #setup），有了就是平常的设置。

import { browser } from 'wxt/browser';
import { profileItem } from '@/utils/storage';

export const SETUP_HASH = '#setup';

export async function openSettings(): Promise<void> {
  if ((await profileItem.getValue()) === null) await openSetup();
  else await browser.runtime.openOptionsPage();
}

/** 向导已经开着就切过去，不开第二个 */
async function openSetup(): Promise<void> {
  const url = browser.runtime.getURL('/options.html');
  const [tab] = await browser.tabs.query({ url: `${url}*` });
  if (tab?.id === undefined) {
    await browser.tabs.create({ url: url + SETUP_HASH, active: true });
    return;
  }
  await browser.tabs.update(tab.id, { url: url + SETUP_HASH, active: true });
  await browser.windows.update(tab.windowId, { focused: true });
}

/** 刚装上（不是更新、不是 Chrome 升级）而且还没有 profile */
export async function openSetupOnInstall(reason: string): Promise<void> {
  if (reason === 'install' && (await profileItem.getValue()) === null) await openSetup();
}

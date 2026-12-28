import { browser } from 'wxt/browser';

/** 打开投递页（entrypoints/applications）；已经开着就切过去，不开第二个 */
export async function openApplications(): Promise<void> {
  const url = browser.runtime.getURL('/applications.html');
  const [tab] = await browser.tabs.query({ url });
  if (tab?.id === undefined) {
    await browser.tabs.create({ url, active: true });
    return;
  }
  await browser.tabs.update(tab.id, { active: true });
  await browser.windows.update(tab.windowId, { focused: true });
}

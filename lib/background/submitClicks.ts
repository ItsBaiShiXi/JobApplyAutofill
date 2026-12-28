// 我点了 Submit 的岗位：先记下来，看到提交成功再收进投递记录（没按过 Fill、全部手填的也收）。
//   - 确认页（Greenhouse、Lever）和提交后不换页的（Ashby、Workday）：handleMessage 按岗位来取
//   - 我点过 “Fill this page” 的别的网站，提交后整页跳走、注入的脚本也没了：那个标签页读完新的一页，看一眼有没有写着提交成功
// 只点了 Submit 不算：必填题空着、网站报错时也会点。记在 storage.session 里：service worker 会被回收，浏览器关了就不要了。

import { browser } from 'wxt/browser';
import { storage } from 'wxt/utils/storage';
import { SUCCESS_TEXT } from '@/lib/fill/submitWatch';
import { jobKey } from '@/utils/ids';
import { isGranted } from './fillPage';

export type SubmitClick = { url: string; company: string; title: string; tabId?: number; at: number };

/** 点了以后多久之内看到成功才算（中间可能要做人机验证） */
export const CLICK_VALID_MS = 15 * 60 * 1000;
const MAX_TEXT = 100_000;

const clicksItem = storage.defineItem<Record<string, SubmitClick>>('session:submitClicks', { fallback: {} });

const fresh = (click: SubmitClick, now: number) => now - click.at < CLICK_VALID_MS;

export async function rememberSubmitClick(click: SubmitClick): Promise<void> {
  const kept = Object.entries(await clicksItem.getValue()).filter(([, c]) => fresh(c, click.at));
  await clicksItem.setValue({ ...Object.fromEntries(kept), [jobKey(click.url)]: click });
}

/** 这个岗位刚才点过 Submit：返回当时记下的 */
export async function submitClickFor(url: string, now: number = Date.now()): Promise<SubmitClick | undefined> {
  const click = (await clicksItem.getValue())[jobKey(url)];
  return click && fresh(click, now) ? click : undefined;
}

export async function forgetSubmitClick(url: string): Promise<void> {
  const { [jobKey(url)]: _done, ...rest } = await clicksItem.getValue();
  await clicksItem.setValue(rest);
}

/**
 * 标签页读完了一页：在这里点过 Submit、而且还在我放行过的同一个网站上，就看页面上有没有写着提交成功。
 * 返回提交成功的那个岗位。权限还是点 “Fill this page” 时的 activeTab，换了网站就读不到，不猜
 */
export async function submittedInTab(tabId: number, tabUrl: string | undefined, now: number = Date.now()): Promise<SubmitClick | undefined> {
  if (!tabUrl || !URL.canParse(tabUrl)) return undefined;
  const click = Object.values(await clicksItem.getValue())
    .filter((c) => c.tabId === tabId && fresh(c, now))
    .sort((a, b) => b.at - a.at)[0];
  const { origin } = new URL(tabUrl);
  if (!click || new URL(click.url).origin !== origin || !(await isGranted(tabId, origin))) return undefined;
  try {
    const [frame] = await browser.scripting.executeScript({
      target: { tabId },
      func: (max: number) => document.body.innerText.slice(0, max),
      args: [MAX_TEXT],
    });
    const text = typeof frame?.result === 'string' ? frame.result.replace(/\s+/g, ' ') : '';
    return SUCCESS_TEXT.test(text) ? click : undefined;
  } catch (err) {
    console.log('[autofill] could not look for a success message', err);
    return undefined;
  }
}

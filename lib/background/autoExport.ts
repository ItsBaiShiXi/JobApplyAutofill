// 自动导出，我不用去点：文件写进 下载/apply-autofill/，`npm run pages` 会自己去那里找。
//   - 存下来的页面：到了该提醒的程度（100 份、同一个问题 3 次申请），或者最早的一份放了一天，导出一个 .json.gz
//   - applications.csv：有岗位标成 submitted 就重写一遍，永远是最新的（下次搜岗位时直接拿去排除已投过的）
// 设置里能关（Automation）。下载失败不算导出过：隔一小时再试，那时 “!” 角标照样提醒，side panel 里手动导出也还在。

import { browser } from 'wxt/browser';
import { storage } from 'wxt/utils/storage';
import { announcePagesChange } from '@/lib/capture/badge';
import { PREPARE_PAGES, type PreparedPages } from '@/lib/capture/offscreen';
import { exportDue } from '@/lib/capture/summary';
import { CSV_FILE_NAME, applicationsCsv } from '@/lib/queue/exportCsv';
import { listApplications, listPages, markPagesExported } from '@/utils/db';
import { getAutomation } from '@/utils/storage';

/** 下载文件夹下面的子文件夹；scripts/unpack-pages.ts 里写的是同一个名字 */
export const EXPORT_DIR = 'apply-autofill';
const RETRY_AFTER_MS = 60 * 60 * 1000;
const DOWNLOAD_TIMEOUT_MS = 30_000;

/** 上次自动导出失败的时间：service worker 会被回收，不能记在变量里 */
const failedAtItem = storage.defineItem<number>('session:pagesExportFailedAt', { fallback: 0 });

// 只防同一时间导出两遍（填完和点 Next 几乎同时存两份）；worker 被回收了，正在进行的导出也就没了
let running: Promise<number> | undefined;

/** 该导出就导出，返回导出了几份。出错只记日志：存页面、标 submitted 不能因为它失败 */
export function exportPagesIfDue(now: number = Date.now()): Promise<number> {
  running ??= exportPages(now)
    .catch(async (err: unknown) => {
      console.warn('[autofill] saved pages not exported', err);
      await failedAtItem.setValue(now);
      return 0;
    })
    .finally(() => {
      running = undefined;
    });
  return running;
}

async function exportPages(now: number): Promise<number> {
  if (!(await getAutomation()).exportFiles) return 0;
  if (!exportDue(await listPages(), now)) return 0;
  if (now - (await failedAtItem.getValue()) < RETRY_AFTER_MS) return 0;
  // 上一次没关掉的（worker 半路被回收）先关掉：同一时间只能有一个
  await browser.offscreen.closeDocument().catch(() => undefined);
  await browser.offscreen.createDocument({
    url: '/offscreen.html',
    reasons: ['BLOBS'],
    justification: 'Build the export file of saved application pages',
  });
  try {
    const prepared = (await browser.runtime.sendMessage(PREPARE_PAGES)) as PreparedPages | undefined;
    if (!prepared?.ok) throw new Error(prepared?.error ?? 'the offscreen page did not answer');
    if (!prepared.file) return 0;
    const { url, name, ids } = prepared.file;
    await download(url, `${EXPORT_DIR}/${name}`, 'uniquify');
    await markPagesExported(ids);
    announcePagesChange();
    console.log('[autofill] exported saved pages', ids.length, name);
    return ids.length;
  } finally {
    await browser.offscreen.closeDocument().catch(() => undefined);
  }
}

/** 投递记录变了：重写 applications.csv。side panel 手动标 submitted 之后也调 */
export async function exportApplicationsCsv(): Promise<void> {
  try {
    if (!(await getAutomation()).exportFiles) return;
    const records = await listApplications();
    if (records.length === 0) return;
    // 几百行的文字，data: 网址放得下，不用离屏页面
    const url = `data:text/csv;charset=utf-8,${encodeURIComponent(applicationsCsv(records))}`;
    await download(url, `${EXPORT_DIR}/${CSV_FILE_NAME}`, 'overwrite');
  } catch (err) {
    console.warn('[autofill] applications.csv not written', err); // 例如正在 Excel 里开着
  }
}

/** 下载并等它写完；saveAs: false：Chrome 里开着“下载前询问保存位置”也不弹窗 */
async function download(url: string, filename: string, conflictAction: 'uniquify' | 'overwrite'): Promise<void> {
  const id = await browser.downloads.download({ url, filename, conflictAction, saveAs: false });
  const deadline = Date.now() + DOWNLOAD_TIMEOUT_MS;
  for (;;) {
    const [item] = await browser.downloads.search({ id });
    if (item?.state === 'complete') return;
    if (!item || item.state === 'interrupted') throw new Error(`download failed: ${item?.error ?? 'it is gone'}`);
    if (Date.now() > deadline) throw new Error('download timed out');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

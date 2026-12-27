// 岗位队列的状态和动作：side panel 和岗位页（entrypoints/jobs）共用。
// 别处改了队列（Fill 记下投递、另一个页面上点了跳过）时，经 BroadcastChannel 收到通知重新读（lib/queue/changes.ts）。

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { announceQueueChange, onQueueChange } from '@/lib/queue/changes';
import type { ImportError, ParsedJobs } from '@/lib/queue/importJobs';
import { openNext } from '@/lib/queue/open';
import { importErrorLines, importSummary, jobName } from '@/lib/queue/text';
import { compareQueue, importQueue, listQueue, type QueueItem } from '@/utils/db';
import { errorMessage, type StatusMessage } from './components';

export type Run = (action: () => Promise<StatusMessage>) => Promise<void>;

export type Queue = {
  /** 按 Open next 的顺序排好；null = 还在读 */
  items: QueueItem[] | null;
  /** Open next 会打开的那一条 */
  next: QueueItem | undefined;
  message: StatusMessage | null;
  /** 导入不了的那几条，一条一行 */
  errorLines: string[];
  busy: boolean;
  /** 做一件事：按钮先禁用，做完重新读，显示结果 */
  run: Run;
  importParsed: (read: () => Promise<ParsedJobs>) => Promise<void>;
  openNextJob: () => Promise<void>;
  /** 列表标题：点的按钮跟着那一条消失了，焦点放到这里 */
  jobsHeading: RefObject<HTMLHeadingElement | null>;
};

export function useQueue(): Queue {
  const [items, setItems] = useState<QueueItem[] | null>(null);
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const [errors, setErrors] = useState<readonly ImportError[]>([]);
  const [busy, setBusy] = useState(false);
  const jobsHeading = useRef<HTMLHeadingElement>(null);

  const reload = useCallback(async () => {
    try {
      setItems((await listQueue()).sort(compareQueue));
    } catch (e) {
      setMessage({ tone: 'error', text: `Could not read the queue: ${errorMessage(e)}` });
    }
  }, []);

  useEffect(() => {
    void reload();
    return onQueueChange(() => void reload());
  }, [reload]);

  const run = useCallback<Run>(
    async (action) => {
      setBusy(true);
      setErrors([]);
      try {
        setMessage(await action());
        announceQueueChange(); // 另一个开着的页面（side panel / 岗位页）也重新读
        await reload();
        // 按钮跟着那一条消失了：焦点别掉到页面最上面
        requestAnimationFrame(() => {
          if (!document.activeElement || document.activeElement === document.body) jobsHeading.current?.focus();
        });
      } catch (e) {
        setMessage({ tone: 'error', text: errorMessage(e) });
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );

  const importParsed = useCallback(
    (read: () => Promise<ParsedJobs>) =>
      run(async () => {
        const { jobs, errors } = await read();
        const result = jobs.length > 0 ? await importQueue(jobs) : undefined;
        setErrors(errors);
        const imported = (result?.added ?? 0) + (result?.alreadyApplied ?? 0);
        return { tone: errors.length > 0 ? 'warn' : imported > 0 ? 'ok' : 'info', text: importSummary(result, errors) };
      }),
    [run],
  );

  const openNextJob = useCallback(
    () =>
      run(async () => {
        const opened = await openNext();
        return opened ? { tone: 'ok', text: `Opened ${jobName(opened)}.` } : { tone: 'info', text: 'Nothing left to open.' };
      }),
    [run],
  );

  const next = items?.find((i) => i.status === 'queued');
  return { items, next, message, errorLines: importErrorLines(errors), busy, run, importParsed, openNextJob, jobsHeading };
}

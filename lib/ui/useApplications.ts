// 投递页的数据和动作：读全部投递记录，改一条之后能撤回。
// applications.csv 不是每改一下就重写（Chrome 每次都弹一条下载提示）：改完离开这一页时写一次；没赶上的下次投递时也会写。
// 别处记下了投递（在申请页上提交、popup 里 Save）时经 BroadcastChannel 重新读；页面放着过了夜，切回来也重新算“今天”。

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { exportApplicationsCsv } from '@/lib/background/autoExport';
import { announceApplicationsChange, onApplicationsChange } from '@/lib/applications/changes';
import { listApplications, type ApplicationRecord } from '@/utils/db';
import { errorMessage, type StatusMessage } from './components';

/** text：做完了说什么；undo：怎么撤回 */
export type Change = { text: string; undo?: (() => Promise<unknown>) | undefined };
export type Apply = (action: () => Promise<Change>) => Promise<void>;

export type Applications = {
  /** 全部投递记录和读它们的时间；null = 还在读 */
  loaded: { records: ApplicationRecord[]; now: number } | null;
  message: StatusMessage | null;
  /** 有它才能撤回刚才那一下 */
  undo: (() => Promise<void>) | undefined;
  apply: Apply;
  dismiss(): void;
  /** 列表标题：改完那一行不在筛选结果里了，焦点放到这里 */
  heading: RefObject<HTMLHeadingElement | null>;
};

export function useApplications(): Applications {
  const [loaded, setLoaded] = useState<Applications['loaded']>(null);
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const [undoLast, setUndoLast] = useState<Change['undo']>();
  const heading = useRef<HTMLHeadingElement>(null);
  const csvStale = useRef(false);

  const reload = useCallback(async () => {
    try {
      setLoaded({ records: await listApplications(), now: Date.now() });
    } catch (e) {
      setMessage({ tone: 'error', text: `Could not read your applications: ${errorMessage(e)}` });
    }
  }, []);

  useEffect(() => {
    void reload();
    const stop = onApplicationsChange(() => void reload());
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void reload();
      else if (csvStale.current) {
        csvStale.current = false;
        void exportApplicationsCsv();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reload]);

  const apply = useCallback<Apply>(
    async (action) => {
      try {
        const { text, undo } = await action();
        setMessage({ tone: 'ok', text });
        setUndoLast(() => undo);
        announceApplicationsChange();
        csvStale.current = true;
        await reload();
        requestAnimationFrame(() => {
          if (!document.activeElement || document.activeElement === document.body) heading.current?.focus();
        });
      } catch (e) {
        setMessage({ tone: 'error', text: errorMessage(e) });
        setUndoLast(undefined);
      }
    },
    [reload],
  );

  return {
    loaded,
    message,
    undo:
      undoLast &&
      (() =>
        apply(async () => {
          await undoLast();
          return { text: 'Undone.' };
        })),
    apply,
    dismiss: () => {
      setMessage(null);
      setUndoLast(undefined);
      heading.current?.focus();
    },
    heading,
  };
}

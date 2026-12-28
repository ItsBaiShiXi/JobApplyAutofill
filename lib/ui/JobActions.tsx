// 一个岗位能做的事：打开 / 跳过（放回）/ 标成已提交（撤回）/ 移除。side panel 的卡片和岗位页的表格共用。

import { exportApplicationsCsv } from '@/lib/background/autoExport';
import { openQueueItem } from '@/lib/queue/open';
import { STATUS_LABEL, jobName } from '@/lib/queue/text';
import { Button } from '@/lib/ui/components';
import type { Run } from '@/lib/ui/useQueue';
import { addSubmitted, deleteQueueItem, markSubmitted, setQueueStatus, undoSubmitted, type QueueItem, type QueueStatus } from '@/utils/db';

const SKIPPABLE: ReadonlySet<QueueStatus> = new Set(['queued', 'opened', 'error']);
/** 手动标已提交：确认页认不出来的（提交后整页跳走的别的网站）靠它；跳过的先放回队列 */
const SUBMITTABLE: ReadonlySet<QueueStatus> = new Set(['queued', 'opened', 'filled', 'error']);

export function JobActions({ item, busy, run }: { item: QueueItem; busy: boolean; run: Run }) {
  const name = jobName(item);
  // 按钮的可见文字一样（Open、Skip……），读屏软件的按钮列表里分不清是哪一条：补上看不见的岗位名
  const which = <span className="sr-only"> {name}</span>;
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        small
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await openQueueItem(item);
            return { tone: 'ok', text: `Opened ${name}.` };
          })
        }
      >
        Open{which}
      </Button>
      {item.status === 'skipped' ? (
        <Button
          small
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await setQueueStatus(item.id, 'queued');
              return { tone: 'ok', text: `Back in the queue: ${name}.` };
            })
          }
        >
          Back to queue{which}
        </Button>
      ) : (
        SKIPPABLE.has(item.status) && (
          <Button
            small
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await setQueueStatus(item.id, 'skipped');
                return { tone: 'ok', text: `Skipped ${name}.` };
              })
            }
          >
            Skip{which}
          </Button>
        )
      )}
      {SUBMITTABLE.has(item.status) && (
        <Button
          small
          disabled={busy}
          onClick={() =>
            void run(async () => {
              // 没用 Autofill 填过的也记进投递记录（来源跟着队列，Duet）
              const { application } = await markSubmitted(item.url);
              if (!application) await addSubmitted({ url: item.url, company: item.company, title: item.title, addedBy: 'me' });
              void exportApplicationsCsv();
              return { tone: 'ok', text: `Marked submitted: ${name}.` };
            })
          }
        >
          Mark submitted{which}
        </Button>
      )}
      {item.status === 'submitted' && (
        <Button
          small
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const { queue: restored } = await undoSubmitted(item.id);
              void exportApplicationsCsv();
              return restored
                ? { tone: 'ok', text: `${name}: back to ${STATUS_LABEL[restored]}.` }
                : { tone: 'info', text: `${name} was not marked submitted.` };
            })
          }
        >
          Undo submitted{which}
        </Button>
      )}
      <Button
        small
        variant="danger"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await deleteQueueItem(item.id);
            return { tone: 'ok', text: `Removed ${name}.` };
          })
        }
      >
        Remove{which}
      </Button>
    </div>
  );
}

// Duet 的岗位网页（lib/queue/feed.ts）：存链接、上次读的结果、Read now。
// 岗位页和 side panel 都放着它：打开（或切回来）时超过一小时没读过就自己读。side panel 上没存链接就什么都不显示。

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { feedDue, feedItem, readFeed, saveFeedLink, type Feed } from '@/lib/queue/feed';
import { Button, INPUT, Status, errorMessage, type StatusMessage } from './components';

const WHEN = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const NOT_READ = 'Opened the page but found no jobs in it. Is this Chrome signed in to claude.ai with the same account as Duet?';

export function JobsFeed({ editable = false }: { editable?: boolean }) {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');

  const read = useCallback(async () => {
    setReading(true);
    setError('');
    try {
      if ((await readFeed()) === false) setError(NOT_READ);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setReading(false);
    }
  }, []);

  useEffect(() => {
    const check = async () => {
      const saved = await feedItem.getValue();
      setFeed(saved);
      if (document.visibilityState === 'visible' && feedDue(saved)) await read();
    };
    const onVisible = () => void check();
    onVisible();
    document.addEventListener('visibilitychange', onVisible);
    const unwatch = feedItem.watch((value) => setFeed(value));
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      unwatch();
    };
  }, [read]);

  async function save(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    const link = String(new FormData(e.currentTarget).get('feed') ?? '');
    setError('');
    try {
      await saveFeedLink(link);
      if (link.trim()) await read();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (!feed && !editable) return null;
  const message: StatusMessage | null = reading
    ? { tone: 'info', text: 'Reading the jobs page in a background tab…' }
    : error
      ? { tone: 'error', text: error }
      : feed?.readAt
        ? { tone: feed.problems?.length ? 'warn' : 'info', text: `${WHEN.format(feed.readAt)}: ${feed.summary ?? ''}` }
        : null;

  return (
    <section className="space-y-2" aria-labelledby="feed-heading">
      <h2 id="feed-heading" className="font-medium">
        Jobs page from Claude Duet
      </h2>
      <div className="flex flex-wrap items-end gap-2">
        {editable && (
          <form onSubmit={(e) => void save(e)} className="flex flex-wrap items-center gap-2">
            <label htmlFor="feed-link">Link</label>
            <input
              key={feed?.url /* 存好以后显示归一化过的链接 */}
              id="feed-link"
              name="feed"
              type="url"
              defaultValue={feed?.url}
              placeholder="https://claude.ai/artifact/…"
              aria-describedby="feed-hint"
              className={`${INPUT} w-96 max-w-full bg-white`}
            />
            <Button type="submit" disabled={reading}>
              Save
            </Button>
          </form>
        )}
        {feed && (
          <Button disabled={reading} onClick={() => void read()}>
            Read now
          </Button>
        )}
      </div>
      {editable && (
        <p id="feed-hint" className="text-xs text-slate-500">
          Read by itself when you open this page or the side panel, at most once an hour. New jobs go to the queue; jobs you
          removed do not come back. Empty the link to stop.
        </p>
      )}
      <div role="status" className="space-y-1">
        <Status message={message} />
        {!reading && !error && feed?.problems && feed.problems.length > 0 && (
          <ul className="list-inside list-disc text-xs text-amber-700">
            {feed.problems.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

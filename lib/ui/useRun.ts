import { useCallback, useState } from 'react';
import { errorMessage, type StatusMessage } from './components';

export type Run = (action: () => Promise<StatusMessage>) => Promise<void>;

/** 做一件事：做的时候 busy，做完了 message 是结果或者错误 */
export function useRun(): { busy: boolean; message: StatusMessage | null; run: Run } {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const run = useCallback<Run>(async (action) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage(await action());
    } catch (e) {
      setMessage({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, message, run };
}

import { useEffect, useState } from 'react';

type Stored<T> = { getValue(): Promise<T>; watch(changed: (value: T) => void): () => void };

/** storage 里的一个设置，别处改了跟着变；undefined = 还在读 */
export function useStored<T>(item: Stored<T>): T | undefined {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    let changed = false;
    const stop = item.watch((next) => {
      changed = true;
      setValue(next);
    });
    item.getValue().then(
      (now) => {
        if (!changed) setValue(now);
      },
      (err: unknown) => console.warn('[autofill] setting not read', err),
    );
    return stop;
  }, [item]);
  return value;
}

// 扩展快捷键（manifest 的 commands）现在的按键：我可能在 chrome://extensions/shortcuts 里改过，
// 也可能和别的快捷键冲突、Chrome 没分配（那就不显示）。

import { Fragment, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';

export function useShortcut(command: string): string | undefined {
  const [keys, setKeys] = useState<string>();
  useEffect(() => {
    browser.commands.getAll().then(
      (all) => setKeys(all.find((c) => c.name === command)?.shortcut || undefined),
      () => setKeys(undefined),
    );
  }, [command]);
  return keys;
}

/** "Alt+Shift+J" → Alt + Shift + J 三个按键 */
export function Keys({ keys }: { keys: string }) {
  return (
    <>
      {keys.split('+').map((key, i) => (
        <Fragment key={i}>
          {i > 0 && '+'}
          <kbd className="rounded border border-slate-300 bg-slate-50 px-1 font-sans text-[0.7rem] text-slate-700">{key}</kbd>
        </Fragment>
      ))}
    </>
  );
}

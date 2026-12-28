import { useEffect, useState } from 'react';
import { openSettings } from '@/lib/profile/openSetup';
import { openListPage } from '@/lib/queue/open';
import { AppliedHere } from '@/lib/ui/AppliedHere';
import { fillPageMessage } from '@/lib/ui/fillPageMessage';
import { Keys, useShortcut } from '@/lib/ui/shortcuts';
import { sendMessage, type Reply } from '@/utils/messages';
import { profileItem } from '@/utils/storage';

// “Fill this page”：没有专门 adapter 的网站（Workable、JazzHR、Breezy……）靠它挂浮层（Generic 兜底）。
// 点工具栏图标打开 popup 时 Chrome 给了 activeTab，background 凭它注入（lib/background/fillPage.ts）。
// 挂上了就关掉 popup，接着在页面上的面板里点 Fill；没挂上就在这里说为什么。
// “I applied to this job” 记下在这一页上投的（lib/ui/AppliedHere.tsx）：LinkedIn、Indeed 站内投递这类扩展看不到的。
// “Open job queue” 打开 side panel（岗位队列），“See all jobs” 打开岗位页（entrypoints/jobs），“See my applications” 打开投递页（entrypoints/applications）。下面写着两个快捷键现在的按键（lib/background/commands.ts）。
// Phase 4 还会加上「今天已投数量、全局启用/暂停」
export default function App() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  // sidePanel.open 只能在我点按钮的那一下里调：窗口 id 先读好，点的时候不再 await 别的
  const [windowId, setWindowId] = useState<number>();
  const [hasProfile, setHasProfile] = useState<boolean>(); // undefined = 还在读
  const fillKeys = useShortcut('fill-page');
  const nextKeys = useShortcut('open-next');

  useEffect(() => {
    browser.windows.getCurrent().then(
      (w) => setWindowId(w.id),
      () => setWindowId(undefined),
    );
    void profileItem.getValue().then((profile) => setHasProfile(profile !== null));
  }, []);

  function openQueue() {
    if (windowId === undefined) return;
    browser.sidePanel.open({ windowId }).then(
      () => window.close(),
      (err: unknown) => setStatus(err instanceof Error ? err.message : String(err)),
    );
  }

  async function fillThisPage() {
    setBusy(true);
    setStatus('');
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      const reply: Reply =
        tab?.id === undefined
          ? { ok: false, error: 'No active tab.' }
          : await sendMessage({ type: 'fillPage', tabId: tab.id });
      const message = fillPageMessage(reply);
      if (message === undefined) window.close();
      else setStatus(message);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="w-72 space-y-3 p-4 font-sans text-sm text-slate-800">
      <h1 className="text-base font-semibold">Apply Autofill</h1>
      <div className="space-y-1">
        <button
          type="button"
          disabled={busy}
          aria-describedby="fill-hint"
          className="w-full rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-700 disabled:opacity-60"
          onClick={() => void fillThisPage()}
        >
          Fill this page
        </button>
        <p id="fill-hint" className="text-xs text-slate-500">
          For application forms on other sites. Greenhouse, Lever, Ashby and Workday show the panel by themselves.
        </p>
      </div>
      {/* 一直在页面里（空的时候也不藏起来），内容变了读屏软件才会念 */}
      <p role="status" className="text-slate-700">
        {status}
      </p>
      <AppliedHere />
      <button
        type="button"
        disabled={windowId === undefined}
        className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50 disabled:opacity-60"
        onClick={openQueue}
      >
        Open job queue
      </button>
      {(
        [
          ['/jobs.html', 'See all jobs'],
          ['/applications.html', 'See my applications'],
        ] as const
      ).map(([page, label]) => (
        <button
          key={page}
          type="button"
          className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50"
          onClick={() =>
            void openListPage(page).then(
              () => window.close(),
              (err: unknown) => setStatus(err instanceof Error ? err.message : String(err)),
            )
          }
        >
          {label}
        </button>
      ))}
      <button
        type="button"
        className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50"
        onClick={() =>
          void openSettings().then(
            () => window.close(),
            (err: unknown) => setStatus(err instanceof Error ? err.message : String(err)),
          )
        }
      >
        {hasProfile === false ? 'Finish setup' : 'Settings'}
      </button>
      {(fillKeys || nextKeys) && (
        <ul className="space-y-1 text-xs text-slate-500" aria-label="Shortcuts">
          {fillKeys && (
            <li>
              <Keys keys={fillKeys} /> fills the form on this page
            </li>
          )}
          {nextKeys && (
            <li>
              <Keys keys={nextKeys} /> opens the next job in the queue
            </li>
          )}
        </ul>
      )}
    </main>
  );
}

import { useEffect, useState } from 'react';
import { openApplications } from '@/lib/applications/open';
import { openSettings } from '@/lib/profile/openSetup';
import { AppliedHere } from '@/lib/ui/AppliedHere';
import { fillPageMessage } from '@/lib/ui/fillPageMessage';
import { Keys, useShortcut } from '@/lib/ui/shortcuts';
import { sendMessage, type Reply } from '@/utils/messages';
import { listLearned } from '@/utils/db';
import { profileItem } from '@/utils/storage';

const SECONDARY = 'w-full rounded-md border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-50';

// “Fill this page”：没有专门 adapter 的网站（Workable、JazzHR、Breezy……）靠它挂浮层（Generic 兜底）。
// 点工具栏图标打开 popup 时 Chrome 给了 activeTab，background 凭它注入（lib/background/fillPage.ts）。
// 挂上了就关掉 popup，接着在页面上的面板里点 Fill；没挂上就在这里说为什么。
// “I applied to this job” 记下在这一页上投的（lib/ui/AppliedHere.tsx）：LinkedIn、Indeed 站内投递这类扩展看不到的。
// “See my applications” 打开投递页（entrypoints/applications）。下面写着快捷键现在的按键（lib/background/commands.ts）。
// 有我在申请页上填过、等我确认的答案时提一句（lib/ui/LearnedAnswers.tsx，在设置页上）。
// Phase 4 还会加上「今天已投数量、全局启用/暂停」
export default function App() {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [hasProfile, setHasProfile] = useState<boolean>(); // undefined = 还在读
  const [typed, setTyped] = useState(0); // 等我确认的答案
  const fillKeys = useShortcut('fill-page');

  useEffect(() => {
    void profileItem.getValue().then((profile) => setHasProfile(profile !== null));
    listLearned().then(
      (answers) => setTyped(answers.length),
      (err: unknown) => console.warn('[autofill] could not read the answers you typed', err),
    );
  }, []);

  function open(page: () => Promise<void>) {
    page().then(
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
      <button type="button" className={SECONDARY} onClick={() => open(openApplications)}>
        See my applications
      </button>
      <button type="button" className={SECONDARY} onClick={() => open(openSettings)}>
        {hasProfile === false ? 'Finish setup' : 'Settings'}
      </button>
      {hasProfile && typed > 0 && (
        <p className="text-xs text-slate-600">
          {typed === 1 ? '1 answer you typed is' : `${typed} answers you typed are`} waiting in Settings: save the ones Fill should use next time.
        </p>
      )}
      {fillKeys && (
        <p className="text-xs text-slate-500">
          <Keys keys={fillKeys} /> fills the form on this page
        </p>
      )}
    </main>
  );
}

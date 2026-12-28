// popup 的 “I applied to this job”：读我开着的那一页（点工具栏图标时 Chrome 给的 activeTab），认出岗位填进表单，我核对后 Save。
// LinkedIn Easy Apply、Indeed 站内投递、没用 Autofill 填的网站都靠它。只在我点的时候读这一次。

import { useState } from 'react';
import { prefillFrom, type Prefill } from '@/lib/applications/prefill';
import type { PageFrame } from '@/lib/applications/readPage';
import type { SubmittedResult } from '@/utils/db';
import { ApplicationForm, SavedApplication } from './ApplicationForm';
import { Button, Status, errorMessage } from './components';

type View = { step: 'button'; error?: string } | { step: 'form'; prefill: Prefill } | { step: 'saved'; result: SubmittedResult };

async function readActiveTab(): Promise<Prefill> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) throw new Error('No active tab.');
  const frames = await browser.scripting
    .executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => ({ url: location.href, html: document.documentElement.outerHTML }),
    })
    .catch(() => {
      throw new Error('Chrome does not let the extension read this page. Use Add application on the jobs page.');
    });
  const pages = frames
    .sort((a, b) => a.frameId - b.frameId) // 整个页面在前，里面嵌的在后
    .flatMap((f) => (f.result ? [f.result as PageFrame] : []));
  const opener = tab.openerTabId === undefined ? undefined : await browser.tabs.get(tab.openerTabId).catch(() => undefined);
  const prefill = await prefillFrom(pages, opener?.url);
  if (!prefill) throw new Error('This page could not be read. Use Add application on the jobs page.');
  return prefill;
}

export function AppliedHere() {
  const [view, setView] = useState<View>({ step: 'button' });

  if (view.step === 'form') {
    const { record } = view.prefill;
    if (record?.status === 'submitted') {
      return <SavedApplication result={{ record, outcome: 'already', queue: false }} onUndone={() => setView({ step: 'button' })} />;
    }
    return (
      <div className="space-y-2 rounded-md border border-slate-200 p-3">
        <p className="text-xs text-slate-500">
          {record ? 'You filled this one with Autofill. Save marks it submitted.' : 'Check what was read from this page, then save.'}
        </p>
        <ApplicationForm initial={view.prefill} onSaved={(result) => setView({ step: 'saved', result })}>
          <Button onClick={() => setView({ step: 'button' })}>Cancel</Button>
        </ApplicationForm>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <div role="status">
        {view.step === 'saved' && <SavedApplication result={view.result} onUndone={() => setView({ step: 'button' })} />}
        {view.step === 'button' && view.error && <Status message={{ tone: 'error', text: view.error }} />}
      </div>
      {view.step === 'button' && (
        <Button
          className="w-full"
          onClick={() =>
            void readActiveTab().then(
              (prefill) => setView({ step: 'form', prefill }),
              (e: unknown) => setView({ step: 'button', error: errorMessage(e) }),
            )
          }
        >
          I applied to this job
        </Button>
      )}
    </div>
  );
}

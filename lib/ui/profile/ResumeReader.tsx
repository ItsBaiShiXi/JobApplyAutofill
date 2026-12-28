import { useEffect, useRef, useState, type FormEvent } from 'react';
import { addPdf } from '@/lib/docs/addPdf';
import { mergeFacts, type ResumeFacts } from '@/lib/profile/draft';
import { factsFromText } from '@/lib/profile/resumeText';
import { Button, Status, errorMessage, type StatusMessage } from '@/lib/ui/components';
import { getApiKey, setApiKey } from '@/utils/db';
import { getDoc, listDocs, type DocMeta } from '@/utils/storage';
import type { DraftForm } from './useDraft';

// 向导第一步的上半：选一份简历存下来（以后 Fill 就传它），从里面读出能填的格子。
// 格式固定的（邮箱、电话、链接）直接读；学校、经历要 Claude 读，有 API key 才行，点了按钮才发出去。
// 只填还空着的格子。

const RESUME_ID = 'resume-default';

export function ResumeReader({ form }: { form: DraftForm }) {
  const [resume, setResume] = useState<DocMeta | null | undefined>(undefined); // undefined = 还在读；null = 还没有
  const [hasKey, setHasKey] = useState<boolean>();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<'saving' | 'reading'>();
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const reading = useRef<AbortController>(undefined);

  useEffect(() => {
    void listDocs().then((docs) => {
      const resumes = docs.filter((d) => d.kind === 'resume');
      setResume(resumes.find((d) => d.tags.includes('default')) ?? resumes[0] ?? null);
    });
    getApiKey().then(
      (stored) => setHasKey(stored !== undefined),
      () => setHasKey(false),
    );
    return () => reading.current?.abort(); // 离开这一步：不用再花钱读了
  }, []);

  /** 填进表单，说填了什么 */
  function fill(facts: ResumeFacts): string {
    let filled: string[] = [];
    form.update((draft) => {
      const merged = mergeFacts(draft, facts);
      filled = merged.filled;
      Object.assign(draft, merged.draft);
    });
    return filled.length > 0 ? `Filled in: ${filled.join(', ')}. Check them below.` : 'Found nothing new to fill in.';
  }

  async function choose(file: File) {
    const id = resume?.id ?? RESUME_ID;
    if (resume && !confirm(`Replace ${resume.fileName} with ${file.name}?`)) return;
    setBusy('saving');
    setMessage(null);
    try {
      const { text, notes } = await addPdf(file, { id, kind: 'resume', fileName: file.name, tags: resume?.tags ?? ['default'] });
      setResume((await listDocs()).find((d) => d.id === id) ?? null);
      setMessage({
        tone: notes.length > 0 ? 'warn' : 'ok',
        text: `Saved ${file.name}${notes.length > 0 ? `, but ${notes.join('; ')}` : ''}. ${fill(factsFromText(text))}`,
      });
    } catch (err) {
      setMessage({ tone: 'error', text: `Not saved: ${errorMessage(err)}` });
    } finally {
      setBusy(undefined);
    }
  }

  async function saveKey(e: FormEvent) {
    e.preventDefault();
    const value = key.trim();
    if (!value.startsWith('sk-ant-')) {
      setMessage({ tone: 'error', text: 'That is not a Claude API key: they start with sk-ant-.' });
      return;
    }
    try {
      await setApiKey(value);
      setKey('');
      setHasKey(true);
      setMessage({ tone: 'ok', text: 'Key saved.' });
    } catch (err) {
      setMessage({ tone: 'error', text: `Key not saved: ${errorMessage(err)}` });
    }
  }

  async function readWithClaude() {
    if (!resume) return;
    const controller = new AbortController();
    reading.current = controller;
    setBusy('reading');
    setMessage(null);
    const { createClient, describeError } = await import('@/lib/llm/call'); // SDK 不小，用到时才加载
    try {
      const [doc, apiKey] = await Promise.all([getDoc(resume.id), getApiKey()]);
      if (!apiKey) throw new Error('No Claude API key yet.');
      if (!doc?.text.trim()) throw new Error('This PDF has no text to read (is it a scan?).');
      const [{ readResume }, { getLlmModel }] = await Promise.all([import('@/lib/profile/resumeClaude'), import('@/lib/llm/models')]);
      const facts = await readResume(doc.text, { client: createClient(apiKey), model: await getLlmModel(), signal: controller.signal });
      if (controller.signal.aborted) return;
      setMessage({ tone: 'ok', text: fill(facts) });
    } catch (err) {
      if (!controller.signal.aborted) setMessage({ tone: 'error', text: `Could not read the resume: ${describeError(err)}` });
    } finally {
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  return (
    <section aria-labelledby="resume-title" className="space-y-3 rounded-md bg-slate-50 p-4">
      <h3 id="resume-title" className="text-base font-semibold">
        Start from your resume
      </h3>
      <div className="flex flex-wrap items-center gap-3">
        <label className="cursor-pointer rounded-md border border-slate-500 bg-white px-3 py-1.5 font-medium hover:bg-slate-100 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-700">
          {resume ? 'Choose another PDF…' : 'Choose a PDF…'}
          <input
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            disabled={busy !== undefined || resume === undefined}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void choose(file);
            }}
          />
        </label>
        <span className="text-slate-600">
          {busy === 'saving' ? 'Saving…' : resume ? `Using ${resume.fileName}` : 'It stays in this browser. Fill uploads it to the applications you fill.'}
        </span>
      </div>

      {resume && hasKey && (
        <div className="space-y-1">
          <Button disabled={busy !== undefined} aria-describedby="read-hint" onClick={() => void readWithClaude()}>
            {busy === 'reading' ? 'Reading…' : 'Read it with Claude'}
          </Button>
          <p id="read-hint" className="text-slate-600">
            Fills in schools, jobs and skills too. Sends the text of your resume to the Claude API; it costs a few cents at most.
          </p>
        </div>
      )}
      {resume && hasKey === false && (
        <details>
          <summary className="cursor-pointer font-medium">Have a Claude API key? It can read your schools, jobs and skills too</summary>
          <form onSubmit={(e) => void saveKey(e)} className="mt-2 flex flex-wrap items-end gap-2">
            <div className="grow">
              <label htmlFor="setup-key" className="block font-medium">
                Claude API key
              </label>
              <input
                id="setup-key"
                type="password"
                autoComplete="off"
                value={key}
                className="mt-1 w-full rounded-md border border-slate-500 bg-white px-3 py-2 font-mono focus-visible:outline-2 focus-visible:outline-blue-700"
                onChange={(e) => setKey(e.target.value)}
              />
            </div>
            <Button type="submit">Save key</Button>
          </form>
          <p className="mt-1 text-slate-600">
            Stored only in this extension. It also drafts answers to written questions later. Without a key, type your schools and jobs
            below.
          </p>
        </details>
      )}
      <div role="status">
        <Status message={message} />
      </div>
    </section>
  );
}

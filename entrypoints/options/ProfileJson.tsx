import { useEffect, useMemo, useRef, useState } from 'react';
import { downloadText } from '@/lib/ui/download';
import { exportProfileJson, parseProfileJson, profileTemplate } from '@/utils/profile';
import { profileItem } from '@/utils/storage';
import { Button, Status, errorMessage, type StatusMessage } from '@/lib/ui/components';

// 直接改 profile 的 JSON（设置页 Profile 下面的 Advanced）：导入备份、一次改很多时用；平常用上面的表单。
export function ProfileJson() {
  const [text, setText] = useState('');
  const [savedText, setSavedText] = useState<string | null>(null); // null = 还在读取
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const importInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    profileItem
      .getValue()
      .then((profile) => {
        const t = profile ? exportProfileJson(profile) : '';
        setText(t);
        setSavedText(t);
      })
      .catch((e: unknown) => setMessage({ tone: 'error', text: `Could not load profile: ${errorMessage(e)}` }));
  }, []);

  const result = useMemo(() => (text.trim() ? parseProfileJson(text) : null), [text]);
  const dirty = savedText !== null && text !== savedText;
  const hasSaved = !!savedText;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const ownWrite = useRef<string | null>(null); // 自己刚存的内容：watch 收到它不算“别处改了”

  // profile 在别处变了（申请页上存了新的答案、下面的 Saved answers 改了）：没有未保存的修改就跟着更新，
  // 有就提醒我：这时点 Save 会把那些变化盖掉
  useEffect(
    () =>
      profileItem.watch((profile) => {
        const t = profile ? exportProfileJson(profile) : '';
        if (t === ownWrite.current) {
          ownWrite.current = null;
          return;
        }
        if (dirtyRef.current) {
          setMessage({
            tone: 'warn',
            text: 'The saved profile changed in the meantime (for example in the form, or a saved answer). Saving now replaces it with this editor’s text.',
          });
          return;
        }
        setText(t);
        setSavedText(t);
      }),
    [],
  );

  // 有未保存的修改时，关闭页面前提示
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  async function save() {
    if (!result?.ok) return;
    try {
      const normalized = exportProfileJson(result.profile); // 存进去的是补全默认值后的版本
      ownWrite.current = normalized;
      await profileItem.setValue(result.profile);
      setText(normalized);
      setSavedText(normalized);
      setMessage({ tone: 'ok', text: 'Saved.' });
    } catch (e) {
      setMessage({ tone: 'error', text: `Save failed: ${errorMessage(e)}` });
    }
  }

  function loadTemplate() {
    if (text.trim() && !confirm('Replace the editor contents with a blank template?')) return;
    setText(JSON.stringify(profileTemplate(), null, 2) + '\n');
    setMessage({ tone: 'info', text: 'Template loaded. Fill it in, then Save JSON.' });
  }

  async function importFile(file: File) {
    if (text.trim() && !confirm(`Replace the editor contents with ${file.name}?`)) return;
    setText(await file.text());
    setMessage({ tone: 'info', text: `Loaded ${file.name}. Review it, then Save JSON.` });
  }

  function exportFile() {
    if (savedText) downloadText(`profile-backup-${new Date().toISOString().slice(0, 10)}.json`, savedText);
  }

  return (
    <div className="mt-3 space-y-3">
      <p className="text-slate-600">
        The same profile as JSON, saved answers included. Empty strings mean “not provided”; dates are <code>YYYY-MM</code>; the
        four <code>workAuth</code> answers must be <code>true</code> or <code>false</code>. Backups contain personal data: keep
        them somewhere private.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={save} disabled={!result?.ok || !dirty}>
          Save JSON
        </Button>
        <Button onClick={loadTemplate}>Load template</Button>
        <Button onClick={() => importInput.current?.click()}>Import JSON…</Button>
        <Button onClick={exportFile} disabled={!hasSaved || dirty} title={dirty ? 'Save first' : undefined}>
          Export backup
        </Button>
        <input
          ref={importInput}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void importFile(file);
          }}
        />
        <span className="ml-auto text-slate-500">
          {savedText === null ? 'Loading…' : dirty ? 'Unsaved changes' : hasSaved ? 'Saved profile' : 'No profile saved yet'}
        </span>
      </div>

      <Status message={message} />

      <textarea
        aria-label="Profile JSON"
        className="h-[32rem] w-full rounded-md border border-slate-300 p-3 font-mono text-xs leading-5 focus:border-slate-500 focus:outline-none"
        spellCheck={false}
        value={text}
        placeholder="Click “Load template” to start."
        onChange={(e) => {
          setText(e.target.value);
          setMessage(null);
        }}
      />

      {result && !result.ok && (
        <ul className="list-inside list-disc space-y-0.5 rounded-md bg-red-50 p-3 font-mono text-xs text-red-700">
          {result.errors.map((err) => (
            <li key={err}>{err}</li>
          ))}
        </ul>
      )}
      {result?.ok && dirty && <p className="text-green-700">Valid. Click Save JSON to store it.</p>}
    </div>
  );
}

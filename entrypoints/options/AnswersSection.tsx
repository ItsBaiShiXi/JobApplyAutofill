import { useEffect, useRef, useState, type FormEvent } from 'react';
import { profileItem } from '@/utils/storage';
import { Button, INPUT, Section, Status, errorMessage, type StatusMessage } from '@/lib/ui/components';

// 答案库（profile.answers）：我在 Review 里确认过的答案，按规范化的题目存；Fill 遇到同样的题直接用。
// 这里改答案、删答案，点 Save changes 才存（不在改的时候自动存）。清空一条答案等于删掉它。
// 申请页上存了新答案时（profile 变了）：没有未保存的修改就重新读，有就提醒我。

type Entry = { question: string; answer: string };

const toEntries = (answers: Record<string, string>): Entry[] =>
  Object.entries(answers)
    .map(([question, answer]) => ({ question, answer }))
    .sort((a, b) => a.question.localeCompare(b.question));

const same = (a: Entry[], b: Entry[]) =>
  a.length === b.length && a.every((e, i) => e.question === b[i]?.question && e.answer === b[i]?.answer);

export function AnswersSection() {
  const [saved, setSaved] = useState<Entry[] | null>(null); // null = 还在读取
  const [draft, setDraft] = useState<Entry[]>([]);
  const [hasProfile, setHasProfile] = useState(false);
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const dirty = saved !== null && !same(saved, draft);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const ownWrite = useRef<string | null>(null); // 自己刚存的答案：watch 收到它不算“别处改了”

  function show(profile: { answers: Record<string, string> } | null) {
    const entries = toEntries(profile?.answers ?? {});
    setHasProfile(profile !== null);
    setSaved(entries);
    setDraft(entries);
  }

  /** 从 storage 重新读（打开页面时、Discard changes 时） */
  function load() {
    profileItem
      .getValue()
      .then(show)
      .catch((e: unknown) => setMessage({ tone: 'error', text: `Could not load saved answers: ${errorMessage(e)}` }));
  }

  useEffect(() => {
    load();
    return profileItem.watch((profile) => {
      const incoming = JSON.stringify(toEntries(profile?.answers ?? {}));
      if (incoming === ownWrite.current) {
        ownWrite.current = null;
        return;
      }
      if (dirtyRef.current) {
        setMessage({
          tone: 'warn',
          text: 'Saved answers changed in the meantime (for example on an application page). Saving now keeps your edits and drops those changes.',
        });
        return;
      }
      show(profile);
    });
  }, []);

  // 有未保存的修改时，关闭页面前提示
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  function edit(question: string, answer: string) {
    setDraft((entries) => entries.map((e) => (e.question === question ? { ...e, answer } : e)));
    setMessage(null);
  }

  function remove(question: string) {
    setDraft((entries) => entries.filter((e) => e.question !== question));
    setMessage(null);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      // 读最新的 profile，只换掉 answers：别的部分可能刚在上面改过
      const profile = await profileItem.getValue();
      if (!profile) {
        setMessage({ tone: 'error', text: 'Save a profile first.' });
        return;
      }
      const kept = draft.map((entry) => ({ ...entry, answer: entry.answer.trim() })).filter((entry) => entry.answer !== '');
      const answers = Object.fromEntries(kept.map((e) => [e.question, e.answer]));
      ownWrite.current = JSON.stringify(toEntries(answers));
      await profileItem.setValue({ ...profile, answers });
      setSaved(toEntries(answers));
      setDraft(toEntries(answers));
      setMessage({ tone: 'ok', text: 'Saved.' });
    } catch (err) {
      setMessage({ tone: 'error', text: `Save failed: ${errorMessage(err)}` });
    }
  }

  return (
    <Section
      title="Saved answers"
      headingId="saved-answers-title"
      description={
        <>
          <p>
            Answers you checked in the Review panel on an application page. When a question has the same wording, Fill uses
            the saved answer directly and lists it under “From your saved answers”.
          </p>
          <p>Answers about one company or role (“Why Acme?”) are not saved. Clear an answer or press Delete to remove it.</p>
        </>
      }
    >
      {saved === null ? (
        <p className="text-slate-500">Loading…</p>
      ) : saved.length === 0 && draft.length === 0 ? (
        <p className="text-slate-500">
          {hasProfile ? 'No saved answers yet.' : 'No profile yet: save one above first.'}
        </p>
      ) : (
        <form aria-labelledby="saved-answers-title" onSubmit={(e) => void save(e)} className="space-y-4">
          <ul className="space-y-4">
            {draft.map((entry, i) => (
              <li key={entry.question} className="space-y-1">
                <label htmlFor={`saved-answer-${i}`} className="block font-medium">
                  {entry.question}
                </label>
                <div className="flex items-start gap-2">
                  <textarea
                    id={`saved-answer-${i}`}
                    name={entry.question}
                    value={entry.answer}
                    rows={1}
                    className={`${INPUT} min-h-[2lh] w-full [field-sizing:content]`}
                    onChange={(e) => edit(entry.question, e.target.value)}
                  />
                  <Button small variant="danger" aria-label={`Delete the answer to “${entry.question}”`} onClick={() => remove(entry.question)}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {draft.length === 0 && <p className="text-slate-500">All answers deleted: Save changes to confirm.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={!dirty}>
              Save changes
            </Button>
            <Button
              onClick={() => {
                setMessage(null);
                load();
              }}
              disabled={!dirty}
            >
              Discard changes
            </Button>
            <span className="ml-auto text-slate-500">
              {dirty ? 'Unsaved changes' : `${saved.length} saved ${saved.length === 1 ? 'answer' : 'answers'}`}
            </span>
          </div>
        </form>
      )}
      <Status message={message} />
    </Section>
  );
}

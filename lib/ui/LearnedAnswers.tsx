import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { saveAnswers } from '@/lib/background/answerLibrary';
import { announceLearnedChange, onLearnedChange } from '@/lib/learn/changes';
import { deleteLearned, listLearned, type LearnedAnswer } from '@/utils/db';
import { Button, Section, Status, errorMessage, type StatusMessage } from './components';
import { useRun } from './useRun';

// 设置页最上面：我在申请页上自己填的、改掉的答案（lib/learn/，点 Next / Submit 时记下的），等我确认。
// 勾上的存进答案库（和 Review 里存的一样，下次 Fill 直接用），或者丢掉。没有待确认的就整块不显示（popup 上也有一句提醒）。
// 在两次以上申请里填过同样答案的默认勾上。

/** 勾选状态按 “题 + 答案” 记：答案变了，按新答案重新算默认 */
const choiceKey = (a: LearnedAnswer) => `${a.key}\n${a.answer}`;
const tickedByDefault = (a: LearnedAnswer) => a.seen >= 2;

export function LearnedAnswers() {
  const { busy, message, run } = useRun();
  const [answers, setAnswers] = useState<LearnedAnswer[]>([]);
  const [choices, setChoices] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [readError, setReadError] = useState('');

  const reload = useCallback(async () => {
    try {
      setAnswers(await listLearned());
      setReadError('');
    } catch (e) {
      setReadError(`Could not read the answers you typed: ${errorMessage(e)}`);
    }
  }, []);

  useEffect(() => {
    void reload();
    return onLearnedChange(() => void reload());
  }, [reload]);

  const ticked = (a: LearnedAnswer) => choices.get(choiceKey(a)) ?? tickedByDefault(a);
  const chosen = () => answers.filter(ticked);

  async function done(keys: readonly string[]): Promise<void> {
    await deleteLearned(keys);
    announceLearnedChange();
    await reload();
  }

  async function saveTicked(): Promise<StatusMessage> {
    const picked = chosen();
    if (picked.length === 0) return { tone: 'info', text: 'Tick the answers to save first.' };
    const reply = await saveAnswers(
      picked.map(({ label, description, answer }) => ({ label, ...(description ? { description } : {}), answer })),
    );
    if (!reply.ok) return { tone: 'error', text: reply.error };
    await done(picked.map((a) => a.key));
    return {
      tone: 'ok',
      text: `Saved ${count(picked.length, 'answer')}. Fill uses them from now on; change them under Saved answers.`,
    };
  }

  async function discardTicked(): Promise<StatusMessage> {
    const picked = chosen();
    if (picked.length === 0) return { tone: 'info', text: 'Tick the answers to discard first.' };
    await done(picked.map((a) => a.key));
    return { tone: 'ok', text: `Discarded ${count(picked.length, 'answer')}.` };
  }

  function submit(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    void run(saveTicked);
  }

  if (readError) return <Status message={{ tone: 'error', text: readError }} />;
  if (answers.length === 0) {
    return <div role="status"><Status message={message} /></div>; // 最后几条刚存好：结果还看得到
  }
  return (
    <Section
      title={`Answers you typed (${answers.length})`}
      headingId="learned-heading"
      description={
        <p id="learned-hint">
          Questions Fill had no answer for, or answered and you changed. Save the ones you would give again and Fill uses
          them next time. An answer you give in 2 applications is saved by itself, unless you turn that off under
          Automation.
        </p>
      }
    >
      <form aria-labelledby="learned-heading" aria-describedby="learned-hint" className="space-y-2" onSubmit={submit}>
        <ul className="space-y-2">
          {answers.map((a, i) => (
            <li key={a.key}>
              <LearnedCard
                answer={a}
                id={`learned-${i}`}
                checked={ticked(a)}
                onChange={(on) => setChoices((old) => new Map(old).set(choiceKey(a), on))}
              />
            </li>
          ))}
        </ul>
        <footer className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={busy}>
            Save ticked to my answers
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => void run(discardTicked)}>
            Discard ticked
          </Button>
        </footer>
      </form>
      <div role="status">
        <Status message={message} />
      </div>
    </Section>
  );
}

function LearnedCard({
  answer: a,
  id,
  checked,
  onChange,
}: {
  answer: LearnedAnswer;
  id: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const where = [a.companies.join(', '), count(a.seen, 'application')].filter(Boolean).join(' · ');
  return (
    <article className="space-y-1 rounded-md border border-slate-200 bg-white p-3 shadow-sm">
      <div className="flex items-start gap-2">
        <input
          id={id}
          type="checkbox"
          name="learned"
          value={a.key}
          checked={checked}
          onChange={(e) => onChange(e.currentTarget.checked)}
          aria-describedby={`${id}-answer`}
          className="mt-0.5 size-4 shrink-0 accent-slate-900"
        />
        <label htmlFor={id} className="font-medium break-words">
          {a.label}
        </label>
      </div>
      <p id={`${id}-answer`} className="pl-6 break-words whitespace-pre-line text-slate-700">
        {a.answer}
      </p>
      {a.how === 'corrected' && a.was !== undefined && (
        <p className="pl-6 text-xs break-words whitespace-pre-line text-slate-500">Fill’s answer: {a.was}</p>
      )}
      <p className="pl-6 text-xs text-slate-500">{where}</p>
    </article>
  );
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

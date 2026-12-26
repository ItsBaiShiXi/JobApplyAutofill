import { useEffect, useState, type FormEvent } from 'react';
import { getAutomation, setAutomation, type Automation } from '@/utils/storage';
import { Button, Section, Status, errorMessage, type StatusMessage } from '@/lib/ui/components';

// 哪些事不用我点（utils/storage.ts 的 Automation）。改了要点 Save 才存，和别的开关一样。
// Submit / Next 不在这里：永远由我点。
const SWITCHES: readonly { key: keyof Automation; label: string; hint: string }[] = [
  {
    key: 'fillQueued',
    label: 'Fill jobs I open from the queue',
    hint: 'Fill starts by itself once the form is ready, and continues on the next steps after a reload. Not when you already applied, or when the panel warns about too many applications at one company.',
  },
  {
    key: 'openNext',
    label: 'Open the next job after I submit one',
    hint: 'Only for jobs from the queue. With the switch above on, the next form is filled right away too, which uploads your resume there.',
  },
  {
    key: 'saveRepeated',
    label: 'Save answers I type in 2 or more applications',
    hint: 'They go to Saved answers without waiting for you in the job queue panel. Work authorization, demographic, background, consent and pay questions are never saved.',
  },
  {
    key: 'applyTrusted',
    label: 'Write the kinds of answers I rarely change',
    hint: 'After 20 answers of one kind with fewer than 1 in 10 changed, Claude’s confident answers of that kind go straight to the page, listed in the panel. Sensitive questions always wait for you.',
  },
  {
    key: 'exportFiles',
    label: 'Export files by themselves',
    hint: 'Saved pages (once a day or every 100 pages) and applications.csv (after each submission) go to the apply-autofill folder in your Downloads. They include what you typed.',
  },
];

export function AutomationSection() {
  const [saved, setSaved] = useState<Automation | null>(null); // null = 还在读取
  const [draft, setDraft] = useState<Automation | null>(null);
  const [message, setMessage] = useState<StatusMessage | null>(null);

  useEffect(() => {
    getAutomation().then(
      (value) => {
        setSaved(value);
        setDraft(value);
      },
      (e: unknown) => setMessage({ tone: 'error', text: `Could not read the settings: ${errorMessage(e)}` }),
    );
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    try {
      await setAutomation(draft);
      setSaved(draft);
      setMessage({ tone: 'ok', text: 'Saved.' });
    } catch (err) {
      setMessage({ tone: 'error', text: `Save failed: ${errorMessage(err)}` });
    }
  }

  const changed = saved !== null && draft !== null && SWITCHES.some(({ key }) => saved[key] !== draft[key]);
  return (
    <Section title="Automation" description={<p>What happens without a click. Next and Submit are always yours to press.</p>}>
      <form onSubmit={(e) => void save(e)} className="space-y-3">
        {SWITCHES.map(({ key, label, hint }) => (
          <div key={key} className="flex items-start gap-2">
            <input
              type="checkbox"
              id={`automation-${key}`}
              className="mt-1"
              checked={draft?.[key] ?? false}
              disabled={draft === null}
              aria-describedby={`automation-${key}-hint`}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                setDraft((old) => old && { ...old, [key]: on });
                setMessage(null);
              }}
            />
            <div>
              <label htmlFor={`automation-${key}`} className="font-medium">
                {label}
              </label>
              <p id={`automation-${key}-hint`} className="text-sm text-slate-600">
                {hint}
              </p>
            </div>
          </div>
        ))}
        <Button type="submit" disabled={!changed}>
          Save
        </Button>
      </form>
      <Status message={message} />
    </Section>
  );
}

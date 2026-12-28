import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { emptyDraft, fromDraft, toDraft, type ProfileDraft } from '@/lib/profile/draft';
import { Button, Status, errorMessage, type StatusMessage } from '@/lib/ui/components';
import { profileItem, setupItem, type SetupStep } from '@/utils/storage';
import { Announcer, DETAILS, DetailsFields, QuestionsFields } from './ProfileForm';
import { ResumeReader } from './ResumeReader';
import { useDraft } from './useDraft';

// 第一次使用的向导（设置页的 #setup）：简历和资料 → 只能我自己答的题 → 在练习页上试一次。
// 第一次填时，草稿一改就存（setupItem），关掉再打开接着填；第二步点 Save 才写进 profile。
// 已经有 profile 的再打开：总是从现在的 profile 开始，不拿以前没填完的草稿盖掉它。

const STEPS = ['Your details', 'Questions only you can answer', 'Try it'] as const;

/** first：还没有 profile，第一次填 */
type Start = { step: SetupStep; draft: ProfileDraft; first: boolean };

export function Setup() {
  const [start, setStart] = useState<Start>();
  const [error, setError] = useState('');
  useEffect(() => {
    document.title = 'Apply Autofill — Setup';
    Promise.all([setupItem.getValue(), profileItem.getValue()]).then(
      ([setup, profile]) => {
        if (profile) setStart({ step: setup?.step === 2 ? 2 : 0, draft: toDraft(profile), first: false });
        else setStart({ ...(setup ?? { step: 0, draft: emptyDraft() }), first: true });
      },
      (err: unknown) => setError(errorMessage(err)),
    );
  }, []);
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-8 font-sans text-base text-slate-800">
      <h1 className="text-2xl font-semibold">Set up Apply Autofill</h1>
      {error && <Status message={{ tone: 'error', text: `Could not start: ${error}` }} />}
      {start && <Steps start={start} />}
    </main>
  );
}

function Steps({ start }: { start: Start }) {
  const [step, setStep] = useState(start.step);
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const stepRef = useRef(step);
  stepRef.current = step;
  function keep(draft: ProfileDraft, at: SetupStep) {
    if (!start.first && at !== 2) return;
    setupItem
      .setValue({ step: at, draft })
      .catch((err: unknown) => setMessage({ tone: 'error', text: `Your progress is not being kept: ${errorMessage(err)}` }));
  }
  const form = useDraft(start.draft, (draft) => {
    setMessage(null);
    keep(draft, stepRef.current);
  });
  const formEl = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  function go(next: SetupStep) {
    setStep(next);
    setMessage(null);
    keep(form.draft, next);
  }

  // 换了一步：焦点移到这一步的标题上，从头念起
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  function next(e: FormEvent) {
    e.preventDefault();
    if (form.check(formEl.current, DETAILS)) go(1);
    else setMessage({ tone: 'error', text: 'Fix the fields marked in red to go on.' });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form.check(formEl.current)) {
      const result = fromDraft(form.draft);
      const details = !result.ok && [...result.errors.keys()].some((field) => DETAILS.some((s) => field === s || field.startsWith(`${s}.`)));
      if (details) go(0); // 上一步还有没填好的
      setMessage({ tone: 'error', text: 'Not saved: fix the fields marked in red.' });
      return;
    }
    try {
      const result = fromDraft(form.draft, (await profileItem.getValue())?.answers);
      if (!result.ok) return;
      await profileItem.setValue(result.profile);
      go(2);
    } catch (err) {
      setMessage({ tone: 'error', text: `Save failed: ${errorMessage(err)}` });
    }
  }

  async function finish() {
    await setupItem.setValue(null);
    location.hash = '';
  }

  return (
    <>
      <nav aria-label="Setup steps">
        <ol className="flex flex-wrap gap-x-6 gap-y-2">
          {STEPS.map((title, i) => (
            <li key={title} aria-current={i === step ? 'step' : undefined} className={i === step ? 'font-semibold' : 'text-slate-600'}>
              {i + 1}. {title}
              {i < step && <span> ✓<span className="sr-only"> done</span></span>}
            </li>
          ))}
        </ol>
      </nav>

      <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <h2 ref={heading} tabIndex={-1} id="setup-step" className="mb-4 text-xl font-semibold outline-none">
          {STEPS[step]}
        </h2>
        {step === 0 && (
          <div className="space-y-6">
            <ResumeReader form={form} />
            <form ref={formEl} noValidate aria-labelledby="setup-step" onSubmit={next} className="space-y-6">
              <DetailsFields form={form} />
              <Announcer form={form} />
              <Bar message={message}>
                <Button type="submit" variant="primary">
                  Next
                </Button>
              </Bar>
            </form>
          </div>
        )}
        {step === 1 && (
          <form ref={formEl} noValidate aria-labelledby="setup-step" onSubmit={(e) => void save(e)} className="space-y-6">
            <QuestionsFields form={form} />
            <Announcer form={form} />
            <Bar message={message}>
              <Button onClick={() => go(0)}>Back</Button>
              <Button type="submit" variant="primary">
                Save and continue
              </Button>
            </Bar>
          </form>
        )}
        {step === 2 && (
          <div className="space-y-6">
            <p>Your profile is saved. Try it on a practice form first: nothing you do there is sent anywhere or recorded.</p>
            <p>
              <a
                href={browser.runtime.getURL('/practice.html')}
                target="_blank"
                rel="noreferrer"
                className="inline-block rounded-md bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-700"
              >
                Open the practice form
              </a>
            </p>
            <div>
              <h3 className="font-semibold">On a real application</h3>
              <ol className="mt-2 list-decimal space-y-1 pl-6">
                <li>
                  Pin the extension: click the puzzle icon next to the address bar, then the pin next to <strong>Apply Autofill</strong>.
                </li>
                <li>
                  On Greenhouse, Lever, Ashby and Workday the panel opens by itself: press <strong>Fill</strong>. On other sites, click the
                  toolbar icon, then <strong>Fill this page</strong>.
                </li>
                <li>Check every answer, then press Submit yourself. The extension never does.</li>
              </ol>
            </div>
            <Bar message={message}>
              <Button onClick={() => go(1)}>Back</Button>
              <Button variant="primary" onClick={() => void finish()}>
                Done
              </Button>
            </Bar>
          </div>
        )}
      </div>
      {step < 2 && (
        <p className="text-slate-600">
          {start.first ? (
            <>
              You can close this page and come back: click the toolbar icon, then <strong>Finish setup</strong>.
            </>
          ) : (
            <>Changes are saved when you press Save and continue.</>
          )}{' '}
          Have a backup file? Import it in{' '}
          <a href="#" className="text-blue-700 underline">
            Settings
          </a>
          , under Profile → Advanced.
        </p>
      )}
    </>
  );
}

function Bar({ message, children }: { message: StatusMessage | null; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4">
      {children}
      <div role="status">
        <Status message={message} />
      </div>
    </div>
  );
}

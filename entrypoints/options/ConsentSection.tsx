import { useEffect, useState, type FormEvent } from 'react';
import { autoAgreeItem } from '@/utils/storage';
import { Button, Section, Status, errorMessage, type StatusMessage } from '@/lib/ui/components';

// 同意类题：必答的确认类要不要由 Fill 自动选“同意”（lib/mapping/consent.ts）。
// 改了要点 Save 才存，和选模型一样（不在勾的时候自动存）。仲裁协议不受这里影响：永远要我在浮层里点一下。
export function ConsentSection() {
  const [saved, setSaved] = useState<boolean | null>(null); // null = 还在读取
  const [checked, setChecked] = useState(false);
  const [message, setMessage] = useState<StatusMessage | null>(null);

  useEffect(() => {
    autoAgreeItem.getValue().then(
      (value) => {
        setSaved(value);
        setChecked(value);
      },
      (e: unknown) => setMessage({ tone: 'error', text: `Could not read the setting: ${errorMessage(e)}` }),
    );
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      await autoAgreeItem.setValue(checked);
      setSaved(checked);
      setMessage({ tone: 'ok', text: 'Saved.' });
    } catch (err) {
      setMessage({ tone: 'error', text: `Save failed: ${errorMessage(err)}` });
    }
  }

  return (
    <Section
      title="Consent questions"
      description={
        <>
          <p>
            Arbitration agreements are never agreed to automatically: the panel lists them, and you agree with one click
            after reading them.
          </p>
          <p>
            Real choices (text messages, job alerts, recording interviews), background-check authorizations, and statements
            about your work authorization, demographics or pay are always left for you.
          </p>
        </>
      }
    >
      <form onSubmit={save} className="space-y-2">
        <div className="flex items-start gap-2">
          <input
            type="checkbox"
            id="auto-agree"
            className="mt-1"
            checked={checked}
            disabled={saved === null}
            aria-describedby="auto-agree-hint"
            onChange={(e) => {
              setChecked(e.target.checked);
              setMessage(null);
            }}
          />
          <label htmlFor="auto-agree" className="font-medium">
            Agree automatically to required acknowledgments
          </label>
        </div>
        <p id="auto-agree-hint" className="text-sm text-slate-600">
          AI usage policies, privacy notices, “I have read and agree”, “I certify that this is true”. Fill picks the
          “agree” answer and lists these under “Agreed: check them”.
        </p>
        <Button type="submit" disabled={saved === null || checked === saved}>
          Save
        </Button>
      </form>
      <Status message={message} />
    </Section>
  );
}

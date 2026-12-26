import { useEffect, useState, type FormEvent } from 'react';
import { savePagesItem } from '@/utils/storage';
import { Button, Section, Status, errorMessage, type StatusMessage } from './components';

// Settings 里的自动存页面开关（lib/capture/）：改了要点 Save 才存，和自动同意一样。
export function SavePagesSection() {
  const [saved, setSaved] = useState<boolean | null>(null); // null = 还在读取
  const [checked, setChecked] = useState(false);
  const [message, setMessage] = useState<StatusMessage | null>(null);

  useEffect(() => {
    savePagesItem.getValue().then(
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
      await savePagesItem.setValue(checked);
      setSaved(checked);
      setMessage({ tone: 'ok', text: 'Saved.' });
    } catch (err) {
      setMessage({ tone: 'error', text: `Save failed: ${errorMessage(err)}` });
    }
  }

  return (
    <Section
      title="Saved pages"
      description={
        <p>
          Copies of application pages, so the fill rules can be fixed where they went wrong. They stay in this browser and
          are never sent anywhere. With “Export files by themselves” on (Automation), a file of them also lands in your
          Downloads folder.
        </p>
      }
    >
      <form onSubmit={save} className="space-y-2">
        <div className="flex items-start gap-2">
          <input
            type="checkbox"
            id="save-pages"
            className="mt-1"
            checked={checked}
            disabled={saved === null}
            aria-describedby="save-pages-hint"
            onChange={(e) => {
              setChecked(e.target.checked);
              setMessage(null);
            }}
          />
          <label htmlFor="save-pages" className="font-medium">
            Save application pages automatically
          </label>
        </div>
        <p id="save-pages-hint" className="text-sm text-slate-600">
          When you open a dropdown list, press Next or Submit, and after Fill. Includes what you typed, but never
          passwords. A page that looks the same as one already saved is skipped; old exported pages are deleted.
        </p>
        <Button type="submit" disabled={saved === null || checked === saved}>
          Save
        </Button>
      </form>
      <Status message={message} />
    </Section>
  );
}

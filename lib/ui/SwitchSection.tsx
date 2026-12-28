import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Section, Status, errorMessage, type StatusMessage } from './components';

/** 设置页里只有一个开关的一块：改了要点 Save 才存 */
export function SwitchSection({
  id,
  item,
  title,
  description,
  label,
  hint,
  children,
}: {
  id: string;
  item: { getValue(): Promise<boolean>; setValue(value: boolean): Promise<void> };
  title: string;
  description: ReactNode;
  label: string;
  hint: string;
  /** 开关下面的东西 */
  children?: ReactNode;
}) {
  const [saved, setSaved] = useState<boolean | null>(null); // null = 还在读取
  const [checked, setChecked] = useState(false);
  const [message, setMessage] = useState<StatusMessage | null>(null);

  useEffect(() => {
    item.getValue().then(
      (value) => {
        setSaved(value);
        setChecked(value);
      },
      (e: unknown) => setMessage({ tone: 'error', text: `Could not read the setting: ${errorMessage(e)}` }),
    );
  }, [item]);

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      await item.setValue(checked);
      setSaved(checked);
      setMessage({ tone: 'ok', text: 'Saved.' });
    } catch (err) {
      setMessage({ tone: 'error', text: `Save failed: ${errorMessage(err)}` });
    }
  }

  return (
    <Section title={title} description={description}>
      <form onSubmit={(e) => void save(e)} className="space-y-2">
        <div className="flex items-start gap-2">
          <input
            type="checkbox"
            id={id}
            className="mt-1"
            checked={checked}
            disabled={saved === null}
            aria-describedby={`${id}-hint`}
            onChange={(e) => {
              setChecked(e.target.checked);
              setMessage(null);
            }}
          />
          <label htmlFor={id} className="font-medium">
            {label}
          </label>
        </div>
        <p id={`${id}-hint`} className="text-sm text-slate-600">
          {hint}
        </p>
        <Button type="submit" disabled={saved === null || checked === saved}>
          Save
        </Button>
      </form>
      <Status message={message} />
      {children}
    </Section>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { clearApiKey, getApiKey, setApiKey } from '@/utils/db';
import { Button, INPUT, Section, Status, errorMessage, type StatusMessage } from './ui';

function mask(key: string): string {
  return key.length > 12 ? `${key.slice(0, 7)}…${key.slice(-4)}` : '••••';
}

export function ApiKeySection() {
  const [stored, setStored] = useState<string | undefined | null>(null); // null = 还在读取
  const [input, setInput] = useState('');
  const [message, setMessage] = useState<StatusMessage | null>(null);

  async function refresh() {
    try {
      setStored(await getApiKey());
    } catch (e) {
      setMessage({ tone: 'error', text: `Could not read the API key: ${errorMessage(e)}` });
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    const key = input.trim();
    if (!key) return;
    if (!key.startsWith('sk-ant-') && !confirm('This does not look like an Anthropic API key (sk-ant-…). Save anyway?')) {
      return;
    }
    try {
      await setApiKey(key);
      setInput('');
      await refresh();
      setMessage({ tone: 'ok', text: 'Saved.' });
    } catch (err) {
      setMessage({ tone: 'error', text: `Save failed: ${errorMessage(err)}` });
    }
  }

  async function clear() {
    if (!confirm('Remove the stored API key?')) return;
    try {
      await clearApiKey();
      await refresh();
      setMessage({ tone: 'ok', text: 'Removed.' });
    } catch (err) {
      setMessage({ tone: 'error', text: `Remove failed: ${errorMessage(err)}` });
    }
  }

  return (
    <Section
      title="Claude API key"
      description={
        <>
          <p>
            Stored in this extension’s own IndexedDB: only the background worker and this page can read it, never the job
            sites or the content script.
          </p>
          <p>Set a monthly spend limit in the Anthropic Console.</p>
        </>
      }
    >
      <p>
        Current key:{' '}
        {stored === null ? (
          'Loading…'
        ) : stored ? (
          <span className="font-mono">{mask(stored)}</span>
        ) : (
          <span className="text-slate-500">not set</span>
        )}
      </p>

      <form onSubmit={save} className="flex flex-wrap items-center gap-2">
        <input
          type="password"
          autoComplete="off"
          className={`${INPUT} w-96 font-mono`}
          placeholder={stored ? 'Paste a new key to replace it' : 'sk-ant-…'}
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <Button type="submit" variant="primary" disabled={!input.trim()}>
          Save key
        </Button>
        <Button variant="danger" onClick={() => void clear()} disabled={!stored}>
          Remove
        </Button>
      </form>

      <Status message={message} />
    </Section>
  );
}

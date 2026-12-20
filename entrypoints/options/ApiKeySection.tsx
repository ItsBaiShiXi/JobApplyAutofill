import { useEffect, useState, type FormEvent } from 'react';
import { getLlmModel, LLM_MODELS, setLlmModel, type LlmModel } from '@/lib/llm/models';
import { clearApiKey, getApiKey, setApiKey } from '@/utils/db';
import { Button, INPUT, Section, Status, errorMessage, type StatusMessage } from '@/lib/ui/components';

function mask(key: string): string {
  return key.length > 12 ? `${key.slice(0, 7)}…${key.slice(-4)}` : '••••';
}

export function ApiKeySection() {
  const [stored, setStored] = useState<string | undefined | null>(null); // null = 还在读取
  const [input, setInput] = useState('');
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const [savedModel, setSavedModel] = useState<LlmModel | null>(null); // null = 还在读取
  const [model, setModel] = useState<LlmModel | null>(null); // 单选框当前选的，点 Save model 才存

  async function refresh() {
    try {
      setStored(await getApiKey());
    } catch (e) {
      setMessage({ tone: 'error', text: `Could not read the API key: ${errorMessage(e)}` });
    }
  }

  useEffect(() => {
    void refresh();
    getLlmModel().then(
      (m) => {
        setSavedModel(m);
        setModel(m);
      },
      (e: unknown) => setMessage({ tone: 'error', text: `Could not read the model: ${errorMessage(e)}` }),
    );
  }, []);

  async function saveModel(e: FormEvent) {
    e.preventDefault();
    if (!model) return;
    try {
      await setLlmModel(model);
      setSavedModel(model);
      setMessage({ tone: 'ok', text: 'Model saved.' });
    } catch (err) {
      setMessage({ tone: 'error', text: `Save failed: ${errorMessage(err)}` });
    }
  }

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
      title="Claude API"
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

      {/* 选项不到 6 个：用看得见的单选框，不用下拉；改了要点 Save model 才存 */}
      <form onSubmit={saveModel} className="space-y-2">
        <fieldset className="space-y-1" disabled={model === null}>
          <legend className="font-medium">Model for answering questions</legend>
          {LLM_MODELS.map((m) => (
            <div key={m.id} className="flex flex-wrap items-baseline gap-x-2">
              <input
                type="radio"
                id={`llm-model-${m.id}`}
                name="llm-model"
                value={m.id}
                checked={model === m.id}
                onChange={() => setModel(m.id)}
                aria-describedby={`llm-model-${m.id}-cost`}
              />
              <label htmlFor={`llm-model-${m.id}`}>
                {m.name}
                {m.id === savedModel ? ' (in use)' : ''}
              </label>
              <span id={`llm-model-${m.id}-cost`} className="text-sm text-slate-600">
                {m.price} per million input / output tokens; {m.perPage} per application page
              </span>
            </div>
          ))}
        </fieldset>
        <Button type="submit" disabled={model === null || model === savedModel}>
          Save model
        </Button>
      </form>

      <Status message={message} />
    </Section>
  );
}

// 引擎的真实浏览器测试用的 React 表单。结构照着 Greenhouse 新版 job-boards 写：
// react-select 用 classNamePrefix="select"，label 的 id 是 "<id>-label"，必填星号 aria-hidden。
// 页面把引擎挂在 window.engine 上，测试用 page.evaluate 调用；React state 显示在 #state 里。
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Select from 'react-select';
import * as engine from '@/lib/engine';

declare global {
  interface Window {
    engine: typeof engine;
  }
}
window.engine = engine;

type Option = { value: string; label: string };
const opts = (...labels: string[]): Option[] => labels.map((label, i) => ({ value: String(i + 1), label }));

const YES_NO = opts('Yes', 'No');
const GENDER = opts('Decline To Self Identify', 'Female', 'Male');
const CITIES = opts(
  'San Francisco, California, United States',
  'South San Francisco, California, United States',
  'San Jose, California, United States',
  'Mountain View, California, United States',
);

type State = Record<string, string | boolean | null>;

function Label({ id, text, required = false }: { id: string; text: string; required?: boolean }) {
  return (
    <label id={`${id}-label`} htmlFor={id}>
      {text}
      {required && <span aria-hidden="true">*</span>}
    </label>
  );
}

function ReactSelectField(props: { id: string; text: string; options: Option[]; onChange: (v: string | null) => void }) {
  return (
    <div className="select__container">
      <Label id={props.id} text={props.text} required />
      <Select
        inputId={props.id}
        instanceId={props.id}
        classNamePrefix="select"
        aria-labelledby={`${props.id}-label`}
        options={props.options}
        onChange={(o) => props.onChange(o?.label ?? null)}
      />
    </div>
  );
}

/**
 * 模拟 Greenhouse 的城市框：输入后先等 400 ms（防抖，这段时间菜单显示 "No options"），
 * 再“联网”加载 300 ms，然后才出结果
 */
function LocationField({ onChange }: { onChange: (v: string | null) => void }) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<Option[]>([]);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const search = (query: string) => {
    timers.current.forEach(clearTimeout);
    setResults([]);
    if (!query) return;
    timers.current = [
      setTimeout(() => setLoading(true), 400),
      setTimeout(() => {
        setLoading(false);
        setResults(CITIES.filter((c) => c.label.toLowerCase().includes(query.toLowerCase())));
      }, 700),
    ];
  };

  return (
    <div className="select__container">
      <Label id="location" text="Location (City)" required />
      <Select
        inputId="location"
        instanceId="location"
        classNamePrefix="select"
        aria-labelledby="location-label"
        inputValue={input}
        onInputChange={(value, meta) => {
          if (meta.action === 'input-change') {
            setInput(value);
            search(value);
          } else if (meta.action === 'menu-close' || meta.action === 'set-value') {
            setInput('');
          }
        }}
        isLoading={loading}
        options={results}
        filterOption={null}
        onChange={(o) => onChange(o?.label ?? null)}
      />
    </div>
  );
}

function App() {
  const [state, setState] = useState<State>({});
  const set = (key: string) => (value: string | boolean | null) => setState((s) => ({ ...s, [key]: value }));
  const text = (key: string) => (typeof state[key] === 'string' ? state[key] : '');

  return (
    <form id="application-form" onSubmit={(e) => e.preventDefault()}>
      <Label id="first_name" text="First Name" required />
      <input id="first_name" value={text('first_name')} onChange={(e) => set('first_name')(e.target.value)} />

      <Label id="why" text="Why us?" />
      <textarea id="why" value={text('why')} onChange={(e) => set('why')(e.target.value)} />

      <Label id="end_year" text="End date year" />
      <input id="end_year" type="number" value={text('end_year')} onChange={(e) => set('end_year')(e.target.value)} />

      <Label id="degree" text="Degree" />
      <select id="degree" value={text('degree')} onChange={(e) => set('degree')(e.target.value)}>
        <option value="">Select...</option>
        <option value="bs">Bachelor's Degree</option>
        <option value="ms">Master's Degree</option>
      </select>

      <ReactSelectField id="sponsor" text="Will you require sponsorship?" options={YES_NO} onChange={set('sponsor')} />
      <ReactSelectField id="gender" text="Gender" options={GENDER} onChange={set('gender')} />
      <LocationField onChange={set('location')} />

      <div role="group" aria-labelledby="upload-label-resume">
        <div id="upload-label-resume">Resume/CV</div>
        <label htmlFor="resume">Attach</label>
        <input
          id="resume"
          type="file"
          accept=".pdf"
          onChange={(e) => {
            const file = e.target.files?.[0];
            set('resume')(file ? `${file.name} (${file.size} bytes, ${file.type})` : null);
          }}
        />
        {typeof state.resume === 'string' && <div id="resume-filename">{state.resume}</div>}
      </div>

      <label>
        <input id="agree" type="checkbox" checked={state.agree === true} onChange={(e) => set('agree')(e.target.checked)} />
        Send me updates
      </label>

      <pre id="state">{JSON.stringify(state)}</pre>
    </form>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);

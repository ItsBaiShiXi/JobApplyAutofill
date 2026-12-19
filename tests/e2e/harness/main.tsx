// 引擎的真实浏览器测试用的 React 表单。结构照着 Greenhouse 新版 job-boards 写：
// react-select 用 classNamePrefix="select"，label 的 id 是 "<id>-label"，必填星号 aria-hidden。
// 页面把引擎挂在 window.engine 上，测试用 page.evaluate 调用；React state 显示在 #state 里。
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as engine from '@/lib/engine';
import { AriaLocation, GENDER, Label, LocationField, opts, ReactSelectField, YES_NO, YesNoButtons, type State } from './components';

declare global {
  interface Window {
    engine: typeof engine;
  }
}
window.engine = engine;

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
      <ReactSelectField
        id="country"
        text="Country"
        options={opts('Canada +1', 'United States +1', 'United Kingdom +44')}
        onChange={set('country')}
        shownValue={(label) => label.split(' ').pop() ?? label}
      />
      <LocationField onChange={set('location')} />

      {/* Ashby 的控件 */}
      <YesNoButtons id="authorized" text="Are you authorized to work in the country where the job is located?" onChange={set('authorized')} />
      <AriaLocation id="_systemfield_location" text="Where are you currently located?" onChange={set('ashby_location')} />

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

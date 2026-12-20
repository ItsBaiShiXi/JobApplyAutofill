// 浮层 e2e 用的申请页：照 Greenhouse 新版 job-boards 的结构，e2e 把它挂在 job-boards.greenhouse.io 上，
// 让扩展的 content script 真的跑起来。题目覆盖：adapter 认得的 id、规则题（工作授权、sponsorship、EEO）、
// 选了 Hispanic = No 才出现的 race 题、要联网搜的城市、薪资题（不能自动填）、简历上传，
// 同意类题：必填的确认题（自动同意）、仲裁协议（等我在浮层里点）、选填的短信订阅（留给我），
// 以及规则答不了、要问 Claude 的题：必填的自由文本题、规则认不出的下拉题、规则认不出的敏感题（背景调查）。
// 提交按钮被按下会记在 state.submitted 里：测试断言它从来没被按过。
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { GENDER, Label, LocationField, opts, ReactSelectField, YES_NO, type State } from './components';

const OFFICES = opts('New York', 'Oakland', 'Remote');
// 照 Anthropic 的仲裁题：唯一的选项就是同意
const ARBITRATION = opts('I understand and agree to the terms of the Agreement to Arbitrate set forth above.');
const HISPANIC = opts('Yes', 'No', 'Decline To Self Identify');
const RACE = opts(
  'American Indian or Alaskan Native',
  'Asian',
  'Black or African American',
  'Native Hawaiian or Other Pacific Islander',
  'White',
  'Two or More Races',
  'Decline To Self Identify',
);

function App() {
  const [state, setState] = useState<State>({});
  const set = (key: string) => (value: string | boolean | null) => setState((s) => ({ ...s, [key]: value }));
  const text = (key: string) => (typeof state[key] === 'string' ? state[key] : '');
  const input = (id: string, label: string, required = false) => (
    <div className="field-wrapper">
      <Label id={id} text={label} required={required} />
      <input id={id} type="text" value={text(id)} required={required} onChange={(e) => set(id)(e.target.value)} />
    </div>
  );

  return (
    <main>
      <h1 className="section-header section-header--large">Robotics Software Engineer</h1>
      <form
        id="application-form"
        onSubmit={(e) => {
          e.preventDefault();
          set('submitted')(true);
        }}
      >
        {input('first_name', 'First Name', true)}
        {input('last_name', 'Last Name', true)}
        {input('email', 'Email', true)}
        {input('phone', 'Phone')}
        <LocationField id="candidate-location" text="Location (City)" onChange={set('candidate-location')} />

        <div role="group" aria-labelledby="upload-label-resume">
          <div id="upload-label-resume">
            Resume/CV<span aria-hidden="true">*</span>
          </div>
          <label htmlFor="resume">Attach</label>
          <input
            id="resume"
            type="file"
            accept=".pdf"
            required
            onChange={(e) => set('resume')(e.target.files?.[0]?.name ?? null)}
          />
          {typeof state.resume === 'string' && <p className="file-name">{state.resume}</p>}
        </div>

        {input('question_1', 'LinkedIn Profile')}
        <ReactSelectField
          id="question_2"
          text="Are you legally authorized to work in the United States?"
          options={YES_NO}
          onChange={set('question_2')}
        />
        <ReactSelectField
          id="question_3"
          text="Will you now or in the future require sponsorship for employment visa status (e.g. H-1B visa status)?"
          options={YES_NO}
          onChange={set('question_3')}
        />
        {input('question_4', 'What are your salary expectations?', true)}
        <div className="field-wrapper">
          <input
            id="question_5"
            type="checkbox"
            required
            checked={state.question_5 === true}
            onChange={(e) => set('question_5')(e.target.checked)}
          />
          <label htmlFor="question_5">I have read and agree to the AI usage policy</label>
        </div>
        <div className="field-wrapper">
          <Label id="question_6" text="Why do you want to work at Acme?" required />
          <textarea id="question_6" required value={text('question_6')} onChange={(e) => set('question_6')(e.target.value)} />
        </div>
        <ReactSelectField
          id="question_7"
          text="Which office would you prefer?"
          description="Most teams sit in New York or Oakland."
          options={OFFICES}
          onChange={set('question_7')}
        />
        <ReactSelectField id="question_8" text="Have you ever been convicted of a felony?" options={YES_NO} onChange={set('question_8')} />
        <ReactSelectField
          id="question_9"
          text="Agreement to Arbitrate"
          description="Disputes about your employment will be resolved by binding arbitration instead of in court."
          options={ARBITRATION}
          onChange={set('question_9')}
        />
        <div className="field-wrapper">
          <input
            id="question_10"
            type="checkbox"
            checked={state.question_10 === true}
            onChange={(e) => set('question_10')(e.target.checked)}
          />
          <label htmlFor="question_10">I agree to receive text messages about my application</label>
        </div>

        <ReactSelectField id="gender" text="Gender" options={GENDER} onChange={set('gender')} />
        <ReactSelectField
          id="hispanic_ethnicity"
          text="Are you Hispanic/Latino?"
          options={HISPANIC}
          onChange={set('hispanic_ethnicity')}
        />
        {state.hispanic_ethnicity === 'No' && (
          <ReactSelectField id="race" text="Please identify your race" options={RACE} onChange={set('race')} />
        )}

        <button type="submit">Submit application</button>
        <pre id="state">{JSON.stringify(state)}</pre>
      </form>
    </main>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);

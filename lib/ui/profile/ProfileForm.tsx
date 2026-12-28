import type { ReactNode } from 'react';
import { emptyEducation, emptyExperience, type ProfileDraft, type YesNo } from '@/lib/profile/draft';
import { Button } from '@/lib/ui/components';
import { Choice, TextArea, TextField, YesNoField } from './fields';
import type { DraftForm } from './useDraft';

// 填 profile 的表单，分两半：DetailsFields（我是谁，简历里有的）和 QuestionsFields（只能我自己答的）。
// 向导一步放一半，设置页两半都放。外面的 <form> 和保存按钮由用它的人写。

/** 每一半管哪些部分：向导点下一步时只检查这一半 */
export const DETAILS = ['personal', 'links', 'education', 'experience', 'skills', 'summary'] as const;

function Group({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <fieldset className="space-y-4 border-t border-slate-200 pt-4">
      <legend className="float-left w-full text-base font-semibold">{title}</legend>
      <div className="clear-both space-y-4">
        {note && <div className="text-slate-600">{note}</div>}
        {children}
      </div>
    </fieldset>
  );
}

const ROW = 'grid gap-4 sm:grid-cols-2';

export function DetailsFields({ form }: { form: DraftForm }) {
  const { draft, update } = form;
  const { personal, links } = draft;
  const setPersonal = (change: (p: ProfileDraft['personal']) => void) => update((d) => change(d.personal));
  return (
    <>
      <p className="text-slate-600">Fields marked * are required.</p>
      <Group title="About you">
        <div className={ROW}>
          <TextField form={form} name="personal.firstName" label="First name" required autoComplete="given-name" value={personal.firstName} onValue={(v) => setPersonal((p) => (p.firstName = v))} />
          <TextField form={form} name="personal.lastName" label="Last name" required autoComplete="family-name" value={personal.lastName} onValue={(v) => setPersonal((p) => (p.lastName = v))} />
          <TextField form={form} name="personal.preferredName" label="Preferred first name" value={personal.preferredName} onValue={(v) => setPersonal((p) => (p.preferredName = v))} />
          <TextField form={form} name="personal.phone" label="Phone" required type="tel" autoComplete="tel" value={personal.phone} onValue={(v) => setPersonal((p) => (p.phone = v))} />
          <TextField form={form} name="personal.email" label="Email" required type="email" autoComplete="email" spellCheck={false} className="sm:col-span-2" value={personal.email} onValue={(v) => setPersonal((p) => (p.email = v))} />
          <TextField form={form} name="personal.location.city" label="City" required autoComplete="address-level2" value={personal.location.city} onValue={(v) => setPersonal((p) => (p.location.city = v))} />
          <TextField form={form} name="personal.location.state" label="State" required autoComplete="address-level1" value={personal.location.state} onValue={(v) => setPersonal((p) => (p.location.state = v))} />
          <TextField form={form} name="personal.location.zip" label="ZIP code" inputMode="numeric" autoComplete="postal-code" value={personal.location.zip} onValue={(v) => setPersonal((p) => (p.location.zip = v))} />
          <TextField form={form} name="personal.location.country" label="Country" required autoComplete="country-name" value={personal.location.country} onValue={(v) => setPersonal((p) => (p.location.country = v))} />
        </div>
      </Group>

      <Group title="Links">
        <div className={ROW}>
          <TextField form={form} name="links.linkedin" label="LinkedIn" inputMode="url" spellCheck={false} value={links.linkedin} onValue={(v) => update((d) => (d.links.linkedin = v))} />
          <TextField form={form} name="links.github" label="GitHub" inputMode="url" spellCheck={false} value={links.github} onValue={(v) => update((d) => (d.links.github = v))} />
          <TextField form={form} name="links.portfolio" label="Portfolio or website" inputMode="url" spellCheck={false} className="sm:col-span-2" value={links.portfolio} onValue={(v) => update((d) => (d.links.portfolio = v))} />
        </div>
        <TextArea form={form} name="links.other" label="Other links" hint="One per line." rows={1} value={links.other} onValue={(v) => update((d) => (d.links.other = v))} />
      </Group>

      <Entries
        form={form}
        section="education"
        title="Education"
        note="Most recent first: application forms that ask for one school get the first."
        one="school"
        blank={emptyEducation}
      >
        {(i) => {
          const entry = draft.education[i];
          if (!entry) return null;
          const at = `education.${i}`;
          const put = (key: keyof typeof entry) => (v: string) =>
            update((d) => {
              const target = d.education[i];
              if (target) target[key] = v;
            });
          return (
            <div className={ROW}>
              <TextField form={form} name={`${at}.school`} label="School" required className="sm:col-span-2" value={entry.school} onValue={put('school')} />
              <TextField form={form} name={`${at}.degree`} label="Degree" required list={DEGREES} value={entry.degree} onValue={put('degree')} />
              <TextField form={form} name={`${at}.major`} label="Major" required value={entry.major} onValue={put('major')} />
              <TextField form={form} name={`${at}.start`} label="Start" type="month" value={entry.start} onValue={put('start')} />
              <TextField form={form} name={`${at}.end`} label="Graduation (or expected)" required type="month" value={entry.end} onValue={put('end')} />
              <TextField form={form} name={`${at}.gpa`} label="GPA" inputMode="decimal" value={entry.gpa} onValue={put('gpa')} />
            </div>
          );
        }}
      </Entries>

      <Entries form={form} section="experience" title="Work experience" note="Most recent first. Internships count." one="job" blank={emptyExperience}>
        {(i) => {
          const entry = draft.experience[i];
          if (!entry) return null;
          const at = `experience.${i}`;
          const put = (key: Exclude<keyof typeof entry, 'current'>) => (v: string) =>
            update((d) => {
              const target = d.experience[i];
              if (target) target[key] = v;
            });
          return (
            <>
              <div className={ROW}>
                <TextField form={form} name={`${at}.company`} label="Company" required value={entry.company} onValue={put('company')} />
                <TextField form={form} name={`${at}.title`} label="Job title" required value={entry.title} onValue={put('title')} />
                <TextField form={form} name={`${at}.location`} label="Location" className="sm:col-span-2" value={entry.location} onValue={put('location')} />
                <TextField form={form} name={`${at}.start`} label="Start" required type="month" value={entry.start} onValue={put('start')} />
                {!entry.current && <TextField form={form} name={`${at}.end`} label="End" required type="month" value={entry.end} onValue={put('end')} />}
              </div>
              <label className="flex w-fit cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  name={`${at}.current`}
                  checked={entry.current}
                  className="size-4 accent-slate-900"
                  onChange={(e) => {
                    const current = e.currentTarget.checked;
                    update((d) => {
                      const target = d.experience[i];
                      if (target) Object.assign(target, { current, ...(current ? { end: '' } : {}) });
                    });
                  }}
                />
                I work here now
              </label>
              <TextArea form={form} name={`${at}.bullets`} label="What you did" hint="One point per line." value={entry.bullets} onValue={put('bullets')} />
            </>
          );
        }}
      </Entries>

      <Group title="For written answers" note="Claude uses these when it drafts answers. Leave them empty if you do not use Claude.">
        <TextArea form={form} name="skills" label="Skills" hint="One per line." value={draft.skills} onValue={(v) => update((d) => (d.skills = v))} />
        <TextArea form={form} name="summary" label="About you, in your own words" hint="A few paragraphs on what you have done and what you are looking for." value={draft.summary} onValue={(v) => update((d) => (d.summary = v))} />
      </Group>
    </>
  );
}

const DEGREES = ['Bachelor of Science', 'Bachelor of Arts', 'Master of Science', 'Master of Arts', 'Master of Business Administration', 'Doctor of Philosophy', 'Associate of Science'];

/** 学校、工作：能加能删的几条 */
function Entries({
  form,
  section,
  title,
  note,
  one,
  blank,
  children,
}: {
  form: DraftForm;
  section: 'education' | 'experience';
  title: string;
  note: string;
  /** 一条叫什么：“Add a school” */
  one: string;
  blank(): ProfileDraft['education'][number] | ProfileDraft['experience'][number];
  children(index: number): ReactNode;
}) {
  const entries = form.draft[section];
  const addId = `profile-${section}-add`;
  return (
    <Group title={title} note={note}>
      {entries.map((_, i) => (
        <fieldset key={i} className="space-y-4 rounded-md border border-slate-300 p-4">
          <legend className="sr-only">{`${title} ${i + 1}`}</legend>
          {children(i)}
          <Button
            small
            variant="danger"
            aria-label={`Remove ${one} ${i + 1}`}
            onClick={() => {
              form.update((d) => void d[section].splice(i, 1));
              form.forget(section);
              document.getElementById(addId)?.focus(); // 按的按钮没了，焦点别掉到页面上
            }}
          >
            Remove
          </Button>
        </fieldset>
      ))}
      <Button id={addId} onClick={() => form.update((d) => void (d[section] as unknown[]).push(blank()))}>
        {entries.length === 0 ? `Add a ${one}` : `Add another ${one}`}
      </Button>
    </Group>
  );
}

// 常见问卷的写法；挑选项时按词匹配（lib/engine/pickOption.ts），各家写法略有不同也认得出
const DECLINE = 'Decline to self-identify';
const GENDERS = ['Female', 'Male', 'Non-binary', DECLINE];
const RACES = [
  'American Indian or Alaska Native',
  'Asian',
  'Black or African American',
  'Native Hawaiian or Other Pacific Islander',
  'White',
  'Two or More Races',
  DECLINE,
];
const VETERAN = [
  'I am not a veteran',
  'I am not a protected veteran',
  'I identify as one or more of the classifications of a protected veteran',
  "I don't wish to answer",
];
const DISABILITY = ['No, I do not have a disability', 'Yes, I have a disability', 'I do not want to answer'];

const RELOCATE: readonly (readonly [YesNo, string])[] = [
  [true, 'Yes'],
  [false, 'No'],
  [null, 'Ask me each time'],
];

const REMOTE = [
  ['any', 'No preference'],
  ['remote', 'Remote'],
  ['hybrid', 'Hybrid'],
  ['onsite', 'On site'],
] as const;

export function QuestionsFields({ form }: { form: DraftForm }) {
  const { draft, update } = form;
  const { workAuth, eeo, preferences } = draft;
  const setAuth = (change: (w: ProfileDraft['workAuth']) => void) => update((d) => change(d.workAuth));
  return (
    <>
      <Group
        title="Work authorization in the United States"
        note="Nothing is chosen for you, and nothing is read from your resume. Fill gives employers exactly these answers."
      >
        <YesNoField form={form} name="workAuth.usCitizen" label="Are you a U.S. citizen?" required value={workAuth.usCitizen} onValue={(v) => setAuth((w) => (w.usCitizen = v))} />
        <YesNoField form={form} name="workAuth.authorizedUS" label="Are you authorized to work in the U.S.?" required value={workAuth.authorizedUS} onValue={(v) => setAuth((w) => (w.authorizedUS = v))} />
        <YesNoField form={form} name="workAuth.needsSponsorshipNow" label="Do you need visa sponsorship now?" required value={workAuth.needsSponsorshipNow} onValue={(v) => setAuth((w) => (w.needsSponsorshipNow = v))} />
        <YesNoField
          form={form}
          name="workAuth.needsSponsorshipFuture"
          label="Will you need visa sponsorship now or in the future?"
          hint="For example, F-1 OPT that will need an H-1B later is Yes."
          required
          value={workAuth.needsSponsorshipFuture}
          onValue={(v) => setAuth((w) => (w.needsSponsorshipFuture = v))}
        />
        <div className={ROW}>
          <TextField form={form} name="workAuth.clearance" label="Security clearance" value={workAuth.clearance} onValue={(v) => setAuth((w) => (w.clearance = v))} />
          <TextField form={form} name="workAuth.note" label="Note about your status" value={workAuth.note} onValue={(v) => setAuth((w) => (w.note = v))} />
        </div>
      </Group>

      <Group
        title="Voluntary self-identification"
        note="Answering is optional, here and on applications. Fill skips what you leave empty. Pick a suggestion or type the wording you want."
      >
        <div className={ROW}>
          <TextField form={form} name="eeo.gender" label="Gender" list={GENDERS} value={eeo.gender} onValue={(v) => update((d) => (d.eeo.gender = v))} />
          <TextField form={form} name="eeo.hispanicLatino" label="Hispanic or Latino" list={['Yes', 'No', DECLINE]} value={eeo.hispanicLatino} onValue={(v) => update((d) => (d.eeo.hispanicLatino = v))} />
          <TextField form={form} name="eeo.race" label="Race" list={RACES} value={eeo.race} onValue={(v) => update((d) => (d.eeo.race = v))} />
          <TextField form={form} name="eeo.veteran" label="Veteran status" list={VETERAN} value={eeo.veteran} onValue={(v) => update((d) => (d.eeo.veteran = v))} />
          <TextField form={form} name="eeo.disability" label="Disability" list={DISABILITY} className="sm:col-span-2" value={eeo.disability} onValue={(v) => update((d) => (d.eeo.disability = v))} />
        </div>
      </Group>

      <Group title="Preferences">
        <Choice form={form} name="preferences.relocate" label="Are you willing to relocate?" options={RELOCATE} value={preferences.relocate} onValue={(v) => update((d) => (d.preferences.relocate = v))} />
        <Choice form={form} name="preferences.remote" label="Where do you want to work?" options={REMOTE} value={preferences.remote} onValue={(v) => update((d) => (d.preferences.remote = v))} />
        <div className={ROW}>
          <TextField form={form} name="preferences.startDate" label="When can you start?" hint="For example, June 2027." value={preferences.startDate} onValue={(v) => update((d) => (d.preferences.startDate = v))} />
          <TextField form={form} name="preferences.salaryExpectation" label="Salary expectation" hint="A note to yourself: never filled in, never sent to Claude." value={preferences.salaryExpectation} onValue={(v) => update((d) => (d.preferences.salaryExpectation = v))} />
        </div>
        <TextArea
          form={form}
          name="preferences.howDidYouHear"
          label="“How did you hear about us?”"
          hint="One per line, best first. Fill picks the first one the form offers, for example Company website, LinkedIn, Other."
          value={preferences.howDidYouHear}
          onValue={(v) => update((d) => (d.preferences.howDidYouHear = v))}
        />
      </Group>
    </>
  );
}

/** 离开一格时念出它的错误；看得见的人看格子下面那行 */
export function Announcer({ form }: { form: DraftForm }) {
  return (
    <p aria-live="polite" className="sr-only">
      {form.announcement}
    </p>
  );
}

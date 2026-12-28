import { useEffect, useRef, useState, type FormEvent } from 'react';
import { emptyDraft, fromDraft, toDraft, type ProfileDraft } from '@/lib/profile/draft';
import { Button, Section, Status, errorMessage, type StatusMessage } from '@/lib/ui/components';
import { Announcer, DetailsFields, QuestionsFields } from '@/lib/ui/profile/ProfileForm';
import { useDraft } from '@/lib/ui/profile/useDraft';
import { profileItem } from '@/utils/storage';
import { ProfileJson } from './ProfileJson';

const same = (a: ProfileDraft, b: ProfileDraft) => JSON.stringify(a) === JSON.stringify(b);

export function ProfileSection() {
  const [saved, setSaved] = useState<ProfileDraft | null | undefined>(undefined); // undefined = 还在读取；null = 还没存过
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const form = useDraft(emptyDraft(), () => setMessage(null));
  const formEl = useRef<HTMLFormElement>(null);
  const dirty = saved !== undefined && !same(form.draft, saved ?? emptyDraft());

  /** watch 的回调里看的是最新的，不是挂上时的 */
  const latest = useRef({ saved, dirty, replace: form.replace });
  latest.current = { saved, dirty, replace: form.replace };

  useEffect(() => {
    const show = (draft: ProfileDraft | null) => {
      latest.current.saved = draft;
      setSaved(draft);
      latest.current.replace(draft ?? emptyDraft());
    };
    profileItem
      .getValue()
      .then((profile) => show(profile && toDraft(profile)))
      .catch((e: unknown) => setMessage({ tone: 'error', text: `Could not load profile: ${errorMessage(e)}` }));
    // 别处改了 profile（下面的 JSON、向导）：没有未保存的修改就跟着更新，有就提醒我。
    // 只是答案库变了，这里不用管：保存时答案库从存着的那份带过去
    return profileItem.watch((profile) => {
      const next = profile && toDraft(profile);
      const { saved: before, dirty: editing } = latest.current;
      if (next && before && same(next, before)) return;
      if (editing) {
        setMessage({ tone: 'warn', text: 'The saved profile changed in the meantime. Saving now replaces it with this form.' });
        return;
      }
      show(next);
    });
  }, []);

  // 有未保存的修改时，关闭页面前提示
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form.check(formEl.current)) {
      setMessage({ tone: 'error', text: 'Not saved: fix the fields marked in red.' });
      return;
    }
    try {
      const stored = await profileItem.getValue();
      const result = fromDraft(form.draft, stored?.answers);
      if (!result.ok) return;
      const next = toDraft(result.profile); // 存进去的样子：补上了 https://、去掉了空着的条目
      latest.current.saved = next; // 先记下，watch 收到自己存的就不当成别处改的
      await profileItem.setValue(result.profile);
      setSaved(next);
      form.replace(next);
      setMessage({ tone: 'ok', text: 'Saved.' });
    } catch (err) {
      setMessage({ tone: 'error', text: `Save failed: ${errorMessage(err)}` });
    }
  }

  return (
    <Section title="Profile" headingId="profile-title" description={<p>What Fill writes into application forms.</p>}>
      {saved === undefined ? (
        <p className="text-slate-500">Loading…</p>
      ) : (
        <form ref={formEl} noValidate aria-labelledby="profile-title" onSubmit={(e) => void save(e)} className="space-y-6">
          <DetailsFields form={form} />
          <QuestionsFields form={form} />
          <Announcer form={form} />
          {/* 表单很长：保存按钮一直看得见 */}
          <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center gap-3 border-t border-slate-200 bg-white px-6 py-3">
            <Button type="submit" variant="primary">
              Save profile
            </Button>
            <div role="status">
              <Status message={message} />
            </div>
            <span className="ml-auto text-slate-600">{dirty ? 'Unsaved changes' : saved ? 'Saved profile' : 'No profile saved yet'}</span>
          </div>
        </form>
      )}
      <details className="border-t border-slate-200 pt-4">
        <summary className="cursor-pointer font-medium">Advanced: import, back up or edit as JSON</summary>
        <ProfileJson />
      </details>
    </Section>
  );
}

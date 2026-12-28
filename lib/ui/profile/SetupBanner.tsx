import { useEffect, useState } from 'react';
import { SETUP_HASH } from '@/lib/profile/openSetup';
import { profileItem, setupItem } from '@/utils/storage';

/** 设置页顶上：还没有 profile，或者向导填到一半，提醒去填完；都好了只留一个再打开的链接 */
export function SetupBanner() {
  const [state, setState] = useState<'new' | 'started' | 'done'>();
  useEffect(() => {
    const read = async () => {
      const [profile, setup] = await Promise.all([profileItem.getValue(), setupItem.getValue()]);
      setState(profile ? 'done' : setup ? 'started' : 'new');
    };
    void read();
    return profileItem.watch(() => void read());
  }, []);
  if (state === undefined) return null;
  if (state === 'done') {
    return (
      <p>
        <a className="text-blue-700 underline" href={SETUP_HASH}>
          Open the setup guide again
        </a>
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-blue-300 bg-blue-50 p-4">
      <p className="grow">
        <strong>{state === 'new' ? 'New here?' : 'Setup is not finished.'}</strong> The guide reads your resume, asks a few questions
        and lets you try it on a practice form.
      </p>
      <a className="rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-700" href={SETUP_HASH}>
        {state === 'new' ? 'Start setup' : 'Continue setup'}
      </a>
    </div>
  );
}

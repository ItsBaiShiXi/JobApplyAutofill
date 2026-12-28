import { useEffect } from 'react';
import { AnswersSection } from './AnswersSection';
import { ApiKeySection } from './ApiKeySection';
import { AutomationSection } from './AutomationSection';
import { ConsentSection } from './ConsentSection';
import { DocumentsSection } from './DocumentsSection';
import { ProfileSection } from './ProfileSection';
import { LearnedAnswers } from '@/lib/ui/LearnedAnswers';
import { SetupBanner } from '@/lib/ui/profile/SetupBanner';
import { SavePagesSection } from '@/lib/ui/SavePagesSection';

// 设置页。第一次使用的向导也在这个页面里（main.tsx 按 #setup 切换）：API key 只有 background 和这个页面读得到
export default function App() {
  useEffect(() => {
    document.title = 'Apply Autofill — Settings';
  }, []);
  return (
    <main className="mx-auto max-w-4xl space-y-6 p-8 font-sans text-sm text-slate-800">
      <header>
        <h1 className="text-xl font-semibold">Apply Autofill — Settings</h1>
        <p className="mt-1 text-slate-500">Everything on this page is stored only in this browser profile.</p>
      </header>
      <SetupBanner />
      <LearnedAnswers />
      <ProfileSection />
      <AnswersSection />
      <AutomationSection />
      <ConsentSection />
      <SavePagesSection />
      <DocumentsSection />
      <ApiKeySection />
    </main>
  );
}

import { AnswersSection } from './AnswersSection';
import { ApiKeySection } from './ApiKeySection';
import { AutomationSection } from './AutomationSection';
import { ConsentSection } from './ConsentSection';
import { DocumentsSection } from './DocumentsSection';
import { ProfileSection } from './ProfileSection';
import { SavePagesSection } from '@/lib/ui/SavePagesSection';

export default function App() {
  return (
    <main className="mx-auto max-w-4xl space-y-6 p-8 font-sans text-sm text-slate-800">
      <header>
        <h1 className="text-xl font-semibold">Apply Autofill — Settings</h1>
        <p className="mt-1 text-slate-500">Everything on this page is stored only in this browser profile.</p>
      </header>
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

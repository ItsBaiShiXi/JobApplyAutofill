import { savePagesItem } from '@/utils/storage';
import { SavedPagesExport } from './SavedPagesExport';
import { SwitchSection } from './SwitchSection';

// Settings 里的自动存页面开关（lib/capture/）
export function SavePagesSection() {
  return (
    <SwitchSection
      id="save-pages"
      item={savePagesItem}
      title="Saved pages"
      description={
        <p>
          Copies of application pages, so the fill rules can be fixed where they went wrong. Only useful if you work on
          this extension yourself. They stay in this browser and are never sent anywhere. With “Export files by themselves”
          on (Automation), a file of them also lands in your Downloads folder.
        </p>
      }
      label="Save application pages automatically"
      hint="When you open a dropdown list, press Next or Submit, and after Fill. Includes what you typed, but never passwords. A page that looks the same as one already saved is skipped; old exported pages are deleted."
    >
      <SavedPagesExport />
    </SwitchSection>
  );
}

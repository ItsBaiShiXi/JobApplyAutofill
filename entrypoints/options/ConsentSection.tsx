import { SwitchSection } from '@/lib/ui/SwitchSection';
import { autoAgreeItem } from '@/utils/storage';

// 同意类题：必答的确认类要不要由 Fill 自动选“同意”（lib/mapping/consent.ts）。
// 仲裁协议不受这里影响：永远要我在浮层里点一下。
export function ConsentSection() {
  return (
    <SwitchSection
      id="auto-agree"
      item={autoAgreeItem}
      title="Consent questions"
      description={
        <>
          <p>
            Arbitration agreements are never agreed to automatically: the panel lists them, and you agree with one click
            after reading them.
          </p>
          <p>
            Real choices (text messages, job alerts, recording interviews), background-check authorizations, and statements
            about your work authorization, demographics or pay are always left for you.
          </p>
        </>
      }
      label="Agree automatically to required acknowledgments"
      hint="AI usage policies, privacy notices, “I have read and agree”, “I certify that this is true”. Fill picks the “agree” answer and lists these under “Agreed: check them”."
    />
  );
}

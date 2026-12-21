import { GatedAppPage } from '@/components/auth/GatedAppPage';
import { TalentPoolPanel } from '@/components/b2b/TalentPool';

export default function TalentPoolHub() {
  return (
    <GatedAppPage
      required="enterprise"
      featureName="Document Library Search"
      description="Search across stored document reports is locked to Enterprise."
    >
      <TalentPoolPanel />
    </GatedAppPage>
  );
}

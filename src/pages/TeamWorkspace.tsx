import { GatedAppPage } from '@/components/auth/GatedAppPage';
import { TeamManager } from '@/components/b2b/TeamManager';

export default function TeamWorkspace() {
  return (
    <GatedAppPage
      required="enterprise"
      featureName="Organization Team Workspace"
      description="Seat management is locked to Enterprise. The seat limit is the limit stored for your organization."
    >
      <div className="p-6 max-w-3xl mx-auto">
        <TeamManager />
      </div>
    </GatedAppPage>
  );
}

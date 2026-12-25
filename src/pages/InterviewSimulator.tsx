import { GatedAppPage } from '@/components/auth/GatedAppPage';
import { FeatureGuard } from '@/components/auth/FeatureGuard';
import { InterviewSimulatorPanel } from '@/components/interview/Simulator';

export default function InterviewSimulator() {
  return (
    <GatedAppPage
      required="elite"
      featureName="Interview practice"
      description="Built-in interview questions based on your CV and job description are locked to Elite and above. AI-generated questions are not available."
    >
      <FeatureGuard feature="interview_simulator">
        <InterviewSimulatorPanel />
      </FeatureGuard>
    </GatedAppPage>
  );
}

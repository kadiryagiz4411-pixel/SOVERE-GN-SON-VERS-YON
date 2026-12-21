/**
 * Module B — Multi-CV Extractor
 * Reads a multi-CV file and lists what each document states: skills, employment history, education.
 * No score, no ranking and no assessment of the person.
 * Route: /dashboard/analyzer
 */

import { useState } from 'react';
import { ScanSearch } from 'lucide-react';
import { GatedAppPage } from '@/components/auth/GatedAppPage';
import { FeatureGuard } from '@/components/auth/FeatureGuard';
import UniversalBatchUpload, { type BatchCompleteData } from '@/components/upload/UniversalBatchUpload';
import { DocumentCard } from '@/components/dashboard/DocumentCard';
import { logActivity } from '@/lib/memory/activityLogger';
import { useSession } from '@/contexts/SessionContext';
import type { CandidateProfile } from '@/lib/schemas/candidate';

function StatedDetails({ profile }: { profile: CandidateProfile }) {
  const history = profile.workHistory ?? [];
  if (history.length === 0 && !profile.education) return null;
  return (
    <div className="rounded-xl border border-border bg-card/60 p-3 text-xs text-muted-foreground space-y-1">
      {history.slice(0, 5).map((w, i) => (
        <p key={i}>· {[w.role, w.company].filter(Boolean).join(' at ') || 'Entry'}{w.period ? ` (${w.period})` : ''}</p>
      ))}
      {profile.education && <p>Education as stated: {profile.education}</p>}
    </div>
  );
}

export default function AnalyzerModule() {
  const { user } = useSession();
  const [profiles, setProfiles] = useState<CandidateProfile[]>([]);
  const [fileName, setFileName] = useState('');

  const handleComplete = (data: BatchCompleteData) => {
    const next = data.parsedCandidates ?? [];
    setProfiles(next);
    setFileName(data.fileName);
    if (user?.id) {
      void logActivity({
        userId: user.id,
        activityType: 'CV_AUDITED',
        entityName: data.fileName,
        entityId: data.batchId,
        summary: `Extracted ${next.length} profile(s)`,
      });
    }
  };

  return (
    <GatedAppPage
      required="enterprise"
      featureName="Multi-CV Extractor"
      description="Structured extraction of what each CV states. No scoring or ranking."
    >
      <FeatureGuard feature="fraud_detector">
        <div className="min-h-screen bg-background">
          <div className="max-w-7xl mx-auto px-4 py-8 space-y-8">
            <div>
              <p className="text-xs uppercase tracking-widest text-indigo-400 font-semibold">Module B · Document extraction</p>
              <h1 className="text-2xl font-bold flex items-center gap-2.5 mt-1">
                <ScanSearch className="w-6 h-6 text-indigo-400" />
                Multi-CV Extractor
              </h1>
              <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
                Skills, employment history and education as each document states them.
                This module does <strong>not</strong> score, rank or assess people. Use the document analysis in the Agency dashboard to compare documents with your job requirements.
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-card p-6">
              <UniversalBatchUpload
                mode="parse"
                hideJobContext
                ctaLabel="Extract document contents"
                onBatchComplete={handleComplete}
              />
            </div>

            {profiles.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-lg font-bold">{profiles.length} documents · {fileName}</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                  {profiles.map((p, i) => (
                    <div key={`${p.fullName}-${i}`} className="space-y-2">
                      <DocumentCard document={p} />
                      <StatedDetails profile={p} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </FeatureGuard>
    </GatedAppPage>
  );
}

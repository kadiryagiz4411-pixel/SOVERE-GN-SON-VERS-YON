import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { applyFeedbackRevision, buildEvidenceContext, feedbackAction, type EvidenceContext } from '@/lib/writingIntelligence';
import { readDeviceVoiceProfile } from '@/lib/writingProfileStore';
import { trackEvent } from '@/lib/analytics';

const OPTIONS = [
  { id: 'too_generic', label: 'Too generic' },
  { id: 'sounds_robotic', label: 'Sounds robotic' },
  { id: 'too_formal', label: 'Too formal' },
  { id: 'too_casual', label: 'Too casual' },
  { id: 'too_long', label: 'Too long' },
  { id: 'not_specific', label: 'Not specific to the job' },
  { id: 'not_like_me', label: 'Does not sound like me' },
  { id: 'incorrect_information', label: 'Contains incorrect information' },
  { id: 'missing_detail', label: 'Missing an important detail' },
] as const;

export function WritingFeedbackBar({
  documentKind,
  currentText,
  jobText,
  evidence,
  userId,
  onApplyRevision,
}: {
  documentKind: 'proposal' | 'cv' | 'cover_letter';
  currentText?: string;
  jobText?: string;
  evidence?: EvidenceContext;
  userId?: string | null;
  onApplyRevision?: (text: string) => void;
}) {
  const [note, setNote] = useState('');
  return (
    <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-2" data-testid="writing-feedback">
      <p className="text-xs font-medium text-foreground">Optional feedback on this draft</p>
      <div className="flex flex-wrap gap-1.5">
        {OPTIONS.map((option) => (
          <Button
            key={option.id}
            type="button"
            size="sm"
            variant="outline"
            className="h-7 text-[11px]"
            onClick={() => {
              const action = feedbackAction(option.id);
              setNote(action);
              if (currentText && onApplyRevision) {
                const profile = typeof window !== 'undefined' ? readDeviceVoiceProfile(userId) : null;
                const revised = applyFeedbackRevision({
                  text: currentText,
                  code: option.id,
                  jobText,
                  evidence: evidence || buildEvidenceContext({}),
                  voiceMode: profile?.enabled ? profile.mode : 'professional_concise',
                });
                if (revised && revised !== currentText) {
                  onApplyRevision(revised);
                  trackEvent('writing_revision_requested', { reason: option.id, document: documentKind });
                }
              }
              trackEvent('writing_quality_feedback', { reason: option.id, document: documentKind });
              try {
                localStorage.setItem('sovereign_writing_feedback', option.id);
              } catch { /* storage unavailable */ }
            }}
          >
            {option.label}
          </Button>
        ))}
      </div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {note && optionNeedsUserFact(note) && (
        <p className="text-xs text-muted-foreground">Add the missing fact yourself. Sovereign will not invent it.</p>
      )}
    </div>
  );
}

function optionNeedsUserFact(note: string): boolean {
  return /ask the user for the missing fact/i.test(note);
}

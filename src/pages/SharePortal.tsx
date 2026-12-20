/**
 * Live Client Sharing Portal — unlisted, no login required.
 * Route: /share/:shareCode
 */

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2, Lock, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CandidateCard } from '@/components/dashboard/CandidateCard';
import { BrandLogo } from '@/components/common/BrandLogo';
import {
  loadShareByCode,
  upsertDecision,
  subscribeDecisions,
  type SharedCandidate,
  type DecisionStatus,
} from '@/lib/sharing/shareLinks';
import { toast } from 'sonner';
import { SharedPortalFooter } from '@/components/share/SharedPortalFooter';
import { notifyClientDecision } from '@/lib/actions/workflowEngine';
import { useHardLoadingTimeout } from '@/hooks/useHardLoadingTimeout';

export default function SharePortal() {
  const { shareCode } = useParams<{ shareCode: string }>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useHardLoadingTimeout(setLoading);
  const [title, setTitle] = useState('Candidate Shortlist');
  const [shareId, setShareId] = useState('');
  const [ownerUserId, setOwnerUserId] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [activePasscode, setActivePasscode] = useState<string | undefined>(undefined);
  const [input, setInput] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [candidates, setCandidates] = useState<SharedCandidate[]>([]);

  // The share code and passcode are verified by the database (get_share_portal); this page never sees the passcode.
  const openShare = useCallback(async (code: string, passcode?: string): Promise<boolean> => {
    const data = await loadShareByCode(code, passcode);
    if (!data) {
      setError('This shortlist is unavailable or has been closed.');
      return false;
    }
    if (!('link' in data)) {
      setTitle(data.title || 'Candidate Shortlist');
      setLocked(true);
      return false;
    }
    setShareId(data.link.id);
    setOwnerUserId(data.link.userId ?? null);
    setTitle(data.link.title || 'Candidate Shortlist');
    setActivePasscode(passcode);
    setCandidates(data.candidates);
    setLocked(false);
    return true;
  }, []);

  useEffect(() => {
    if (!shareCode) return;
    (async () => {
      setLoading(true);
      try {
        await openShare(shareCode);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, [shareCode, openShare]);

  useEffect(() => {
    if (!shareCode || locked || !shareId) return;
    return subscribeDecisions(shareCode, activePasscode, (candidateId, status) => {
      setCandidates(prev => prev.map(c => c.id === candidateId ? { ...c, decision: status } : c));
    });
  }, [shareCode, shareId, locked, activePasscode]);

  const unlock = async () => {
    if (!shareCode || !input) return;
    setUnlocking(true);
    try {
      const opened = await openShare(shareCode, input);
      if (!opened) {
        toast.error('Wrong passcode');
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setUnlocking(false);
    }
  };

  const decide = async (candidate: SharedCandidate, status: DecisionStatus) => {
    if (!shareCode) return;
    const previous = candidate.decision;
    setCandidates(prev => prev.map(c => c.id === candidate.id ? { ...c, decision: status } : c));
    try {
      await upsertDecision({ shareCode, passcode: activePasscode, candidateId: candidate.id, status });
      if (status === 'APPROVED' || status === 'REJECTED') {
        void notifyClientDecision({
          shareId,
          candidateId: candidate.id,
          candidateName: candidate.fullName,
          status,
          ownerUserId: ownerUserId ?? undefined,
        });
      }
      toast.success(status === 'APPROVED' ? `Approved ${candidate.fullName}` : `Rejected ${candidate.fullName}`);
    } catch (err) {
      setCandidates(prev => prev.map(c => c.id === candidate.id ? { ...c, decision: previous } : c));
      toast.error((err as Error).message);
    }
  };
  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-primary" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6 text-center">
        <p className="text-muted-foreground">{error}</p>
      </div>
    );
  }

  if (locked) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 space-y-4 text-center">
          <Lock className="w-8 h-8 mx-auto text-primary" />
          <h1 className="font-semibold">Protected shortlist</h1>
          <Input
            type="password"
            placeholder="Enter passcode"
            value={input}
            onChange={e => setInput(e.target.value)}
          />
          <Button
            variant="gold"
            className="w-full"
            disabled={unlocking || !input}
            onClick={() => { void unlock(); }}
          >
            Unlock
          </Button>
        </div>
      </div>
    );
  }

  const approved = candidates.filter(c => c.decision === 'APPROVED').length;

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border px-4 py-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          <BrandLogo size="sm" />
          <div className="text-right">
            <p className="text-sm font-semibold">{title}</p>
            <p className="text-xs text-muted-foreground">{candidates.length} ranked · {approved} approved</p>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-8 space-y-6">
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-3 flex items-center gap-2 text-sm text-emerald-300">
          <CheckCircle2 className="w-4 h-4" />
          Click Approve or Reject on any card. Decisions sync live for the recruiter.
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {candidates.map(c => (
            <CandidateCard
              key={c.id}
              candidate={c}
              clientMode
              decision={c.decision}
              onApprove={(cand) => void decide(cand as SharedCandidate, 'APPROVED')}
              onReject={(cand) => void decide(cand as SharedCandidate, 'REJECTED')}
            />
          ))}
        </div>
      </main>

      <SharedPortalFooter />
    </div>
  );
}

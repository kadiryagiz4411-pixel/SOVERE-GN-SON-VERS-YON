/**
 * Read-only report portal — unlisted, no login required.
 * Route: /share/:shareCode
 *
 * Shows the documents of one batch and their document reports. Visitors cannot approve, reject, shortlist or
 * mark anyone, and there are no scores or rankings.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2, Lock, Info, ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BrandLogo } from '@/components/common/BrandLogo';
import EvidenceReportView from '@/components/b2b/EvidenceReportView';
import { loadShareByCode, type SharedDocument } from '@/lib/sharing/shareLinks';
import { toast } from 'sonner';
import { SharedPortalFooter } from '@/components/share/SharedPortalFooter';
import { useHardLoadingTimeout } from '@/hooks/useHardLoadingTimeout';

export default function SharePortal() {
  const { shareCode } = useParams<{ shareCode: string }>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useHardLoadingTimeout(setLoading);
  const [title, setTitle] = useState('Document reports');
  const [locked, setLocked] = useState(false);
  const throttledRef = useRef(false);
  const [input, setInput] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [documents, setDocuments] = useState<SharedDocument[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);

  // The share code and passcode are verified by the database (get_share_portal); this page never sees the passcode.
  const openShare = useCallback(async (code: string, passcode?: string): Promise<boolean> => {
    const data = await loadShareByCode(code, passcode);
    if (!data) {
      setError('These reports are unavailable or have been closed.');
      return false;
    }
    if (!('link' in data)) {
      setTitle(data.title || 'Document reports');
      setLocked(true);
      throttledRef.current = data.throttled === true;
      return false;
    }
    throttledRef.current = false;
    setTitle(data.link.title || 'Document reports');
    setDocuments(data.documents);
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

  const unlock = async () => {
    if (!shareCode || !input) return;
    setUnlocking(true);
    try {
      const opened = await openShare(shareCode, input);
      if (!opened) {
        toast.error(throttledRef.current ? 'Too many attempts. Please try again later.' : 'Wrong passcode');
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setUnlocking(false);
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
          <h1 className="font-semibold">Protected reports</h1>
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

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border px-4 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <BrandLogo size="sm" />
          <div className="text-right">
            <p className="text-sm font-semibold">{title}</p>
            <p className="text-xs text-muted-foreground">{documents.length} documents</p>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        <div className="rounded-xl border border-border bg-card px-4 py-3 flex items-start gap-2 text-sm text-muted-foreground">
          <Info className="w-4 h-4 mt-0.5 shrink-0" />
          Read-only document reports. They list what each document states and are not an assessment of any person.
        </div>

        <ul className="space-y-3">
          {documents.map(doc => {
            const open = openId === doc.id;
            return (
              <li key={doc.id} className="rounded-2xl border border-border bg-card">
                <button
                  type="button"
                  onClick={() => setOpenId(open ? null : doc.id)}
                  aria-expanded={open}
                  className="flex w-full items-center gap-3 p-4 text-left"
                >
                  {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium truncate">{doc.fullName}</span>
                    <span className="block text-xs text-muted-foreground truncate">{doc.title || 'Title not stated'}</span>
                  </span>
                </button>
                {open && (
                  <div className="border-t border-border p-4">
                    {doc.report ? (
                      <EvidenceReportView report={doc.report} />
                    ) : (
                      <div className="space-y-2 text-sm text-muted-foreground">
                        <p>No document report is available for this document. It was processed before document reports existed.</p>
                        {doc.skills.length > 0 && <p>Skills as extracted: {doc.skills.join(', ')}</p>}
                        {doc.summary && <p>{doc.summary}</p>}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </main>

      <SharedPortalFooter />
    </div>
  );
}

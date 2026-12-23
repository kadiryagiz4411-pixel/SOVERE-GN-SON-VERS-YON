/**
 * Module A — Multi-CV Document Analysis
 * Route: /dashboard/evaluator
 *
 * One file of CVs in, one document report per CV out: what the document states, and where it mentions each job
 * requirement you wrote. The page never scores, ranks, shortlists or rejects anyone, and it does not draft
 * invitations or rejections. Decisions about people stay with you, outside this tool.
 */

import { useState, useEffect } from 'react';
import { Layers, Link2, Copy, Check } from 'lucide-react';
import { toast } from 'sonner';
import { GatedAppPage } from '@/components/auth/GatedAppPage';
import { FeatureGuard } from '@/components/auth/FeatureGuard';
import UniversalBatchUpload, { type BatchCompleteData } from '@/components/upload/UniversalBatchUpload';
import { DocumentGrid } from '@/components/dashboard/DocumentGrid';
import { StreamingGrid } from '@/components/ui/StreamingGrid';
import { Button } from '@/components/ui/button';
import { useSession } from '@/contexts/SessionContext';
import { createShareLink, revokeShareLink, shareUrl } from '@/lib/sharing/shareLinks';
import type { AnalyzedDocument } from '@/lib/schemas/candidate';
import { candidatesToFile, readHandoffId, requestExtensionHandoff } from '@/lib/extensionHandoff';

export default function EvaluatorModule() {
  const { user } = useSession();
  const [streamed, setStreamed] = useState<AnalyzedDocument[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [batch, setBatch] = useState<BatchCompleteData | null>(null);
  const [shareHref, setShareHref] = useState('');
  const [shareId, setShareId] = useState('');
  const [copied, setCopied] = useState(false);
  const [scannedFile, setScannedFile] = useState<File | null>(null);

  useEffect(() => {
    const id = readHandoffId(window.location.search);
    if (!id) return;
    let cancelled = false;
    void requestExtensionHandoff(id).then((handoff) => {
      if (cancelled) return;
      const url = new URL(window.location.href);
      url.searchParams.delete('handoff');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      if (!handoff || handoff.kind !== 'candidates') {
        toast.error('The scan from the extension expired. Scan the screen again.');
        return;
      }
      const file = candidatesToFile(handoff.candidates);
      if (!file) {
        toast.error('The extension scan had no readable CV text.');
        return;
      }
      setScannedFile(file);
      toast.success(`${handoff.candidates.length} CV${handoff.candidates.length === 1 ? '' : 's'} loaded from the extension. Review, then run the analysis.`);
    });
    return () => { cancelled = true; };
  }, []);

  const handleItem = (doc: AnalyzedDocument) => {
    setStreaming(true);
    setStreamed(prev => (prev.some(x => x.id === doc.id) ? prev : [...prev, doc]));
  };

  const handleComplete = (data: BatchCompleteData) => {
    setStreaming(false);
    setBatch(data);
    setStreamed(data.documents);
  };

  const handleShare = async () => {
    if (!batch || !user?.id) {
      toast.error('Finish a batch while signed in to create a read-only report link.');
      return;
    }
    try {
      const link = await createShareLink({
        userId: user.id,
        batchId: batch.batchId,
        title: `Document reports. ${batch.fileName}`,
      });
      const href = shareUrl(link.shareCode);
      setShareHref(href);
      setShareId(link.id);
      await navigator.clipboard.writeText(href);
      toast.success('Read-only report link copied');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const closeShare = async () => {
    if (!shareId) return;
    try {
      await revokeShareLink(shareId);
      setShareHref('');
      setShareId('');
      toast.success('Link closed. It no longer opens.');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const copyShare = async () => {
    if (!shareHref) return;
    await navigator.clipboard.writeText(shareHref);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const documents = batch?.documents ?? [];

  return (
    <GatedAppPage
      required="enterprise"
      featureName="Multi-CV Document Analysis"
      description="Upload one file of CVs. Sovereign extracts what each document states and compares it with your job requirements."
    >
      <FeatureGuard feature="batch_cv_upload">
        <div className="min-h-screen bg-background">
          <div className="max-w-7xl mx-auto px-4 py-8 space-y-8">
            <div>
              <p className="text-xs uppercase tracking-widest text-amber-400 font-semibold">Module A · Document Evidence Analysis</p>
              <h1 className="text-2xl font-bold flex items-center gap-2.5 mt-1">
                <Layers className="w-6 h-6 text-amber-400" />
                Multi-CV Document Analysis
              </h1>
              <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
                One report per CV: skills, experience and qualifications as the document states them, with excerpts, and where the document mentions each job requirement you wrote.
                Reports describe documents. They do not score, rank or assess people, and decisions about people stay with you.
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-card p-6">
              <UniversalBatchUpload
                onBatchComplete={handleComplete}
                onItem={handleItem}
                initialFile={scannedFile}
              />
            </div>

            {(streaming || streamed.length > 0) && !batch && (
              <StreamingGrid mode="candidates" items={streamed} isStreaming={streaming} />
            )}

            {batch && documents.length > 0 && (
              <div id="batch-results" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold">{documents.length} document reports</h2>
                    <p className="text-sm text-muted-foreground">Listed in the order of the uploaded file.</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" className="gap-1.5" onClick={() => void handleShare()}>
                      <Link2 className="w-3.5 h-3.5" /> Read-only report link
                    </Button>
                    {shareHref && (
                      <Button size="sm" variant="ghost" className="gap-1.5 text-xs" onClick={() => void copyShare()}>
                        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {shareHref.replace(/^https?:\/\//, '').slice(0, 42)}
                      </Button>
                    )}
                    {shareHref && shareId && (
                      <Button size="sm" variant="ghost" className="gap-1.5 text-xs" onClick={() => void closeShare()}>
                        Close link
                      </Button>
                    )}
                  </div>
                </div>
                <DocumentGrid documents={documents} batchName={batch.fileName} />
              </div>
            )}
          </div>
        </div>
      </FeatureGuard>
    </GatedAppPage>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { sanitizeSharePayload, type PublicSharePayload } from '@/lib/growth/shareSanitize';
import { growthFetch } from '@/lib/growth/client';
import { fetchGrowthStatus } from '@/lib/growth/flags';
import type { FitScoreResult } from '@/lib/fitScore';

export function ShareReportPanel({ result, signedIn }: { result: FitScoreResult; signedIn: boolean }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<PublicSharePayload | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [includeExcerpt, setIncludeExcerpt] = useState(false);
  const [excerpt, setExcerpt] = useState('');
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [publishedPath, setPublishedPath] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const localPreview = () => sanitizeSharePayload({
    tool: 'document_match',
    advisoryLabel: result.panic ? result.warning : `Advisory fit estimate: ${result.score}%`,
    summary: result.summary,
    matched: result.matched,
    missing: result.missing,
    includeExcerpt,
    excerpt,
  });

  const startPreview = async () => {
    setError('');
    setPublishedPath(null);
    const status = await fetchGrowthStatus();
    if (!status.flags.shareReports) {
      setError('Shareable reports are not available on this deployment yet.');
      setOpen(true);
      setPreview(localPreview());
      return;
    }
    if (!signedIn) {
      setOpen(true);
      setPreview(localPreview());
      return;
    }
    setBusy(true);
    try {
      const res = await growthFetch('/api/growth/reports', {
        method: 'POST',
        body: JSON.stringify({
          advisoryLabel: result.panic ? result.warning : `Advisory fit estimate: ${result.score}%`,
          summary: result.summary,
          matched: result.matched,
          missing: result.missing,
          includeExcerpt,
          excerpt: includeExcerpt ? excerpt : '',
          expiresInDays,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.message || 'The preview could not be created.');
        setPreview(localPreview());
      } else {
        setDraftId(body.draftId);
        setPreview(body.preview);
      }
      setOpen(true);
    } catch {
      setError('The preview could not be created.');
      setOpen(true);
      setPreview(localPreview());
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    if (!draftId) return;
    setBusy(true);
    setError('');
    try {
      const res = await growthFetch('/api/growth/reports/publish', {
        method: 'POST',
        body: JSON.stringify({
          draftId,
          confirm: true,
          advisoryLabel: result.panic ? result.warning : `Advisory fit estimate: ${result.score}%`,
          summary: result.summary,
          matched: result.matched,
          missing: result.missing,
          includeExcerpt,
          excerpt: includeExcerpt ? excerpt : '',
          expiresInDays,
        }),
      });
      const body = await res.json();
      if (!res.ok) setError(body.message || 'The report was not published.');
      else setPublishedPath(body.urlPath);
    } catch {
      setError('The report was not published.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
      <p className="text-sm font-semibold text-zinc-100">Share this summary</p>
      <p className="mt-1 text-xs text-zinc-400">
        Optional. The pasted documents stay private unless you add a short excerpt. Sharing is never required.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => void startPreview()} disabled={busy}>
          Preview shareable report
        </Button>
        <Link to="/reports" className="text-sm text-amber-400 hover:underline self-center">Manage shared reports</Link>
      </div>
      {open && preview ? (
        <div className="mt-4 space-y-3 rounded-xl border border-amber-500/20 bg-black/40 p-4">
          <p className="text-xs uppercase tracking-[0.16em] text-amber-400">Preview</p>
          <p className="text-lg font-semibold text-white">{preview.advisoryLabel}</p>
          <p className="text-sm text-zinc-300">{preview.summary}</p>
          <p className="text-xs text-zinc-500">{preview.disclaimer}</p>
          {preview.matched.length ? <p className="text-xs text-zinc-400">Overlap terms: {preview.matched.join(', ')}</p> : null}
          {preview.missing.length ? <p className="text-xs text-zinc-400">Terms not found in the draft: {preview.missing.join(', ')}</p> : null}
          {preview.excerpt ? <p className="text-xs text-zinc-400">Excerpt: {preview.excerpt}</p> : <p className="text-xs text-zinc-500">No document excerpt is included.</p>}
          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input type="checkbox" checked={includeExcerpt} onChange={(e) => setIncludeExcerpt(e.target.checked)} />
            Include a short excerpt after I review it
          </label>
          {includeExcerpt ? (
            <textarea
              value={excerpt}
              onChange={(e) => setExcerpt(e.target.value)}
              maxLength={280}
              className="w-full rounded-md border border-zinc-700 bg-zinc-950 p-2 text-sm"
              placeholder="Optional excerpt. Emails and phone numbers are removed."
            />
          ) : null}
          <label className="block text-xs text-zinc-300">
            Expires in days
            <input
              type="number"
              min={1}
              max={30}
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(Number(e.target.value) || 7)}
              className="ml-2 w-16 rounded border border-zinc-700 bg-zinc-950 px-2 py-1"
            />
          </label>
          {!signedIn ? (
            <p className="text-sm text-zinc-300">
              Sign in to publish. <Link className="text-amber-400 underline" to="/auth?mode=signup">Create an account</Link>
            </p>
          ) : (
            <Button type="button" onClick={() => void publish()} disabled={busy || !draftId || Boolean(publishedPath)}>
              Publish this preview
            </Button>
          )}
          {publishedPath ? (
            <p className="text-sm text-emerald-300">
              Published: <Link className="underline" to={publishedPath}>{publishedPath}</Link>
            </p>
          ) : null}
          {error ? <p className="text-sm text-orange-300">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

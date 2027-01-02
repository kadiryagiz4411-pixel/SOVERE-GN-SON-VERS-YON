import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { trackEvent } from '@/lib/analytics';
import { PROPOSAL_LIMITS, reviewProposal, validateProposalInput, type ProposalReview } from '@/lib/proposalReview';

export function ProposalReviewTool({ toolId, jobRequiredHint }: { toolId: string; jobRequiredHint: string }) {
  const [proposal, setProposal] = useState('');
  const [job, setJob] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ProposalReview | null>(null);
  const [copied, setCopied] = useState(false);

  const runReview = () => {
    setCopied(false);
    const checked = validateProposalInput(proposal, job);
    if (!checked.ok) {
      setResult(null);
      setError(checked.error || 'The proposal could not be checked.');
      return;
    }
    setError('');
    setLoading(true);
    trackEvent('free_tool_started', { tool: toolId, has_job: Boolean(checked.job) });
    window.setTimeout(() => {
      try {
        const next = reviewProposal(checked.proposal, checked.job);
        setResult(next);
        trackEvent('free_tool_completed', { tool: toolId, issue_count: next.issues.length, has_job: Boolean(checked.job) });
      } catch (err) {
        setResult(null);
        setError(err instanceof Error ? err.message : 'The review could not be completed.');
      } finally {
        setLoading(false);
      }
    }, 0);
  };

  const copyDraft = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.revisedDraft);
      setCopied(true);
    } catch {
      setError('The revised draft could not be copied. Select the text and copy it yourself.');
    }
  };

  return (
    <section id="tool" className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-950 p-4 sm:p-6" aria-labelledby="proposal-tool-heading">
      <h2 id="proposal-tool-heading" className="text-2xl font-semibold">Proposal checker</h2>
      <p className="mt-2 text-sm text-zinc-400">
        The review stays in this browser. It does not use credits, and it does not send the proposal text to analytics.
      </p>
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <label className="block">
          <span className="mb-2 block text-sm font-medium">Your proposal draft</span>
          <Textarea
            value={proposal}
            onChange={(event) => { setProposal(event.target.value); setResult(null); }}
            rows={10}
            maxLength={PROPOSAL_LIMITS.maxChars + 1}
            aria-describedby="proposal-limit"
            className="min-h-[180px] border-zinc-700 bg-black text-zinc-100"
          />
          <span id="proposal-limit" className="mt-1 block text-xs text-zinc-500">{proposal.trim().length} / {PROPOSAL_LIMITS.maxChars} characters</span>
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-medium">Job description, optional</span>
          <Textarea
            value={job}
            onChange={(event) => { setJob(event.target.value); setResult(null); }}
            rows={10}
            maxLength={PROPOSAL_LIMITS.jobMaxChars + 1}
            placeholder={jobRequiredHint}
            className="min-h-[180px] border-zinc-700 bg-black text-zinc-100"
          />
          <span className="mt-1 block text-xs text-zinc-500">{job.trim().length} / {PROPOSAL_LIMITS.jobMaxChars} characters</span>
        </label>
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        <Button type="button" onClick={runReview} disabled={loading} className="min-h-11">
          {loading ? 'Checking…' : 'Check proposal'}
        </Button>
      </div>
      {error ? <p role="alert" className="mt-4 text-sm text-amber-300">{error}</p> : null}
      {result ? (
        <div className="mt-6 space-y-4" aria-live="polite">
          <h3 className="text-lg font-semibold">{result.issues.length === 0 ? 'No listed issues found' : `${result.issues.length} issue${result.issues.length === 1 ? '' : 's'} found`}</h3>
          {result.issues.map((issue) => (
            <article key={issue.id} className="rounded-xl border border-zinc-800 p-4">
              <h4 className="font-semibold text-amber-200">{issue.title}</h4>
              <p className="mt-1 text-sm text-zinc-300">{issue.detail}</p>
              {issue.evidence.length > 0 ? <p className="mt-2 text-sm text-zinc-400">Found: {issue.evidence.join('; ')}</p> : null}
            </article>
          ))}
          <div>
            <h3 className="font-semibold">What to change</h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-300">
              {result.improvements.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
          <label className="block">
            <span className="mb-2 block text-sm font-medium">Revised draft</span>
            <Textarea readOnly value={result.revisedDraft} rows={8} className="border-zinc-700 bg-black text-zinc-100" />
          </label>
          <Button type="button" variant="outline" onClick={() => void copyDraft()} className="min-h-11">
            {copied ? 'Copied' : 'Copy revised draft'}
          </Button>
          <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-400">
            {result.notes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

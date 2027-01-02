import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { trackEvent } from '@/lib/analytics';
import { GIG_LIMITS, reviewGig, validateGigInput, type GigReview } from '@/lib/gigReview';

export function GigOptimizerTool() {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [audience, setAudience] = useState('');
  const [keywords, setKeywords] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<GigReview | null>(null);
  const [copied, setCopied] = useState(false);

  const runReview = () => {
    setCopied(false);
    const checked = validateGigInput({ title, description, category, audience, keywords });
    if (!checked.ok) {
      setResult(null);
      setError(checked.error || 'The gig could not be reviewed.');
      return;
    }
    setError('');
    setLoading(true);
    trackEvent('free_tool_started', { tool: 'fiverr_gig_optimizer' });
    window.setTimeout(() => {
      try {
        const next = reviewGig({ title, description, category, audience, keywords });
        setResult(next);
        trackEvent('free_tool_completed', { tool: 'fiverr_gig_optimizer', issue_count: next.issues.length });
      } catch (err) {
        setResult(null);
        setError(err instanceof Error ? err.message : 'The review could not be completed.');
      } finally {
        setLoading(false);
      }
    }, 0);
  };

  const copySuggestion = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(`${result.suggestedTitle}\n\n${result.suggestedDescription}`);
      setCopied(true);
    } catch {
      setError('The suggestion could not be copied. Select the text and copy it yourself.');
    }
  };

  return (
    <section id="tool" className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-950 p-4 sm:p-6" aria-labelledby="gig-tool-heading">
      <h2 id="gig-tool-heading" className="text-2xl font-semibold">Gig optimizer</h2>
      <p className="mt-2 text-sm text-zinc-400">
        Enter a gig you own or are authorized to edit. The review stays in this browser and does not predict Fiverr ranking or sales.
      </p>
      <div className="mt-5 grid gap-4">
        <label className="block">
          <span className="mb-2 block text-sm font-medium">Gig title</span>
          <Input value={title} onChange={(event) => { setTitle(event.target.value); setResult(null); }} maxLength={GIG_LIMITS.titleMax + 1} className="min-h-11 border-zinc-700 bg-black text-zinc-100" />
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-medium">Gig description</span>
          <Textarea value={description} onChange={(event) => { setDescription(event.target.value); setResult(null); }} rows={8} maxLength={GIG_LIMITS.descriptionMax + 1} className="min-h-[160px] border-zinc-700 bg-black text-zinc-100" />
        </label>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block">
            <span className="mb-2 block text-sm font-medium">Service category</span>
            <Input value={category} onChange={(event) => { setCategory(event.target.value); setResult(null); }} maxLength={GIG_LIMITS.categoryMax + 1} className="min-h-11 border-zinc-700 bg-black text-zinc-100" />
          </label>
          <label className="block">
            <span className="mb-2 block text-sm font-medium">Target audience</span>
            <Input value={audience} onChange={(event) => { setAudience(event.target.value); setResult(null); }} maxLength={GIG_LIMITS.audienceMax + 1} className="min-h-11 border-zinc-700 bg-black text-zinc-100" />
          </label>
        </div>
        <label className="block">
          <span className="mb-2 block text-sm font-medium">Keywords, optional</span>
          <Input value={keywords} onChange={(event) => { setKeywords(event.target.value); setResult(null); }} maxLength={GIG_LIMITS.keywordsMax + 1} placeholder="Separate keywords with commas" className="min-h-11 border-zinc-700 bg-black text-zinc-100" />
        </label>
      </div>
      <Button type="button" onClick={runReview} disabled={loading} className="mt-4 min-h-11">
        {loading ? 'Reviewing…' : 'Review gig'}
      </Button>
      {error ? <p role="alert" className="mt-4 text-sm text-amber-300">{error}</p> : null}
      {result ? (
        <div className="mt-6 space-y-4" aria-live="polite">
          <h3 className="text-lg font-semibold">{result.issues.length === 0 ? 'No listed issues found' : `${result.issues.length} issue${result.issues.length === 1 ? '' : 's'} found`}</h3>
          {result.issues.map((issue, index) => (
            <article key={`${issue.id}-${index}`} className="rounded-xl border border-zinc-800 p-4">
              <h4 className="font-semibold text-amber-200">{issue.title}</h4>
              <p className="mt-1 text-sm text-zinc-300">{issue.detail}</p>
            </article>
          ))}
          <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-300">
            {result.improvements.map((item) => <li key={item}>{item}</li>)}
          </ul>
          <label className="block">
            <span className="mb-2 block text-sm font-medium">Suggested title</span>
            <Input readOnly value={result.suggestedTitle} className="min-h-11 border-zinc-700 bg-black text-zinc-100" />
          </label>
          <label className="block">
            <span className="mb-2 block text-sm font-medium">Suggested description</span>
            <Textarea readOnly value={result.suggestedDescription} rows={8} className="border-zinc-700 bg-black text-zinc-100" />
          </label>
          <Button type="button" variant="outline" onClick={() => void copySuggestion()} className="min-h-11">
            {copied ? 'Copied' : 'Copy suggested title and description'}
          </Button>
          <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-400">
            {result.notes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

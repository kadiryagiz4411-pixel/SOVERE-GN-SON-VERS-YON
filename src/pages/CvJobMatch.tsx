import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useSession } from '@/contexts/SessionContext';
import { APP_DOMAIN } from '@/lib/plans';
import { analyzeJobListing, type CvJobComparison, type CvRequirementEvidence, type CvRequirementStatus } from '@/lib/jobWorkflow';
import { isSupportedDocument, readDocumentText } from '@/lib/documentText';
import { trackEvent } from '@/lib/analytics';

const STATUS_LABEL: Record<CvRequirementStatus, string> = {
  supported: 'Supported',
  partially_supported: 'Partially supported',
  not_found: 'Not found',
  unclear: 'Unclear',
};

function evidenceRows(comparison: CvJobComparison): CvRequirementEvidence[] {
  if (comparison.requirementEvidence?.length) return comparison.requirementEvidence;
  return [{
    requirement: 'Job requirements',
    status: 'unclear',
    excerpt: null,
    note: 'This result did not include requirement-by-requirement evidence. Review the matched and missing terms below.',
  }];
}

export default function CvJobMatch() {
  const { user } = useSession();
  const [cvText, setCvText] = useState('');
  const [jobText, setJobText] = useState('');
  const [jobUrl, setJobUrl] = useState('');
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [comparison, setComparison] = useState<CvJobComparison | null>(null);

  const title = 'Free CV to job match checker | Sovereign';
  const description = 'Compare your own CV with a job description. Sovereign shows which stated requirements the CV supports, with excerpts copied from that CV. The fit score is an advisory estimate, not a hiring probability.';

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setComparison(null);
    if (!isSupportedDocument(file)) {
      setError('Use a PDF, DOCX, or TXT file.');
      return;
    }
    try {
      const text = await readDocumentText(file);
      setCvText(text.slice(0, 14000));
      setFileName(file.name);
    } catch (err) {
      setFileName('');
      setError(err instanceof Error ? err.message : 'Could not read that file.');
    }
  };

  const runCheck = async () => {
    setError('');
    setComparison(null);
    const cv = cvText.trim();
    const job = jobText.trim();
    const url = jobUrl.trim();
    if (cv.length < 20) {
      setError('Paste your CV text, or upload a file that contains at least 20 characters of text.');
      return;
    }
    if (!url && job.length < 40) {
      setError('Paste the job description (at least 40 characters), or a public job listing URL.');
      return;
    }

    setBusy(true);
    trackEvent('cv_job_match_started', { source: 'cv_job_match' });
    const outcome = await analyzeJobListing({
      mode: url && job.length < 40 ? 'url' : 'manual',
      workflow: 'cv',
      url: url || undefined,
      jobDescription: job || undefined,
      cvText: cv,
      analyticsSource: 'cv_job_match',
    });
    setBusy(false);

    if (outcome.ok === false) {
      if (outcome.fallbackRequired && url) {
        setError(`${outcome.error} Paste the job description below and try again.`);
      } else {
        setError(outcome.error);
      }
      return;
    }
    if (!outcome.cvComparison) {
      setError('The comparison could not be completed from the text provided. Sovereign will not invent a result.');
      return;
    }
    setComparison(outcome.cvComparison);
  };

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <SEOHead
        title={title}
        description={description}
        canonical={`${APP_DOMAIN}/cv-job-match`}
        keywords="CV job match checker, resume job description comparison, CV requirement evidence"
        schema={{
          '@context': 'https://schema.org',
          '@type': 'WebApplication',
          name: 'Sovereign CV to job match checker',
          url: `${APP_DOMAIN}/cv-job-match`,
          applicationCategory: 'BusinessApplication',
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
          description,
        }}
      />
      <Header />
      <main className="container mx-auto max-w-3xl px-4 pb-20 pt-40">
        <h1 className="text-4xl font-black">CV to job match checker</h1>
        <p className="mt-3 text-zinc-400">
          Paste your own CV and a job description. Sovereign lists requirements stated in the job text and marks each one Supported, Partially supported, Not found, or Unclear, using only what those documents say.
        </p>
        <p className="mt-3 text-sm text-zinc-500">
          The fit score is an advisory estimate of document overlap. It is not a hiring probability, not a ranking against other applicants, and not a prediction of an employer decision.
        </p>

        <section className="mt-8 space-y-4" aria-labelledby="cv-input">
          <h2 id="cv-input" className="text-lg font-semibold">Your CV</h2>
          <label className="block text-sm text-zinc-400">
            Upload a PDF, DOCX, or TXT file. The file is read in this browser. Only the extracted text is sent for the check.
            <input
              className="mt-2 block w-full text-sm"
              type="file"
              accept=".pdf,.docx,.txt,application/pdf,text/plain"
              onChange={(event) => void onFile(event.target.files?.[0])}
            />
          </label>
          {fileName ? <p className="text-xs text-zinc-500">Loaded text from {fileName}. The original file is not uploaded.</p> : null}
          <Textarea
            value={cvText}
            onChange={(event) => setCvText(event.target.value)}
            placeholder="Or paste your CV text"
            className="min-h-40 bg-zinc-950"
          />
        </section>

        <section className="mt-8 space-y-4" aria-labelledby="job-input">
          <h2 id="job-input" className="text-lg font-semibold">Job description</h2>
          <label className="block text-sm text-zinc-400">
            Public job listing URL
            <input
              className="mt-2 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm"
              value={jobUrl}
              onChange={(event) => setJobUrl(event.target.value)}
              placeholder="https://"
              inputMode="url"
            />
          </label>
          <Textarea
            value={jobText}
            onChange={(event) => setJobText(event.target.value)}
            placeholder="Or paste the job description"
            className="min-h-40 bg-zinc-950"
          />
        </section>

        <Button className="mt-6" onClick={() => void runCheck()} disabled={busy}>
          {busy ? 'Checking documents…' : 'Check CV against this job'}
        </Button>
        {error ? <p className="mt-3 text-sm text-amber-300" role="alert">{error}</p> : null}

        {comparison ? (
          <section className="mt-10 space-y-4" aria-labelledby="result">
            <h2 id="result" className="text-2xl font-semibold">Document comparison</h2>
            <p className="text-3xl font-black">{comparison.fitScoreEstimate}%</p>
            <p className="text-sm text-zinc-300">{comparison.fitLabel}. Advisory fit estimate.</p>
            <p className="text-sm text-amber-200">{comparison.fitDisclaimer}</p>
            <p className="text-sm text-zinc-400">{comparison.summary}</p>
            <ul className="space-y-3">
              {evidenceRows(comparison).map((row) => (
                <li key={`${row.requirement}-${row.status}`} className="rounded-xl border border-zinc-800 p-4">
                  <p className="font-medium">{row.requirement}</p>
                  <p className="mt-1 text-sm text-amber-300">{STATUS_LABEL[row.status]}</p>
                  <p className="mt-1 text-sm text-zinc-400">{row.note}</p>
                  {row.excerpt ? <p className="mt-2 text-sm text-zinc-200">From the CV: {row.excerpt}</p> : null}
                </li>
              ))}
            </ul>
            {comparison.matchingExperienceHighlights.length > 0 ? (
              <div>
                <h3 className="font-semibold">Lines copied from the CV</h3>
                <ul className="mt-2 list-disc pl-5 text-sm text-zinc-300">
                  {comparison.matchingExperienceHighlights.map((line) => <li key={line}>{line}</li>)}
                </ul>
              </div>
            ) : null}
            <p className="text-sm text-zinc-400">
              {user ? (
                <Link className="text-amber-400 underline" to="/cv-builder">Open the CV builder</Link>
              ) : (
                <Link className="text-amber-400 underline" to="/auth?mode=signup&next=%2Fcv-builder">Create an account to keep a CV and tailor a draft</Link>
              )}
              . You can also compare a proposal on the{' '}
              <Link className="text-amber-400 underline" to="/fit-score">document match checker</Link>.
            </p>
          </section>
        ) : null}

        <section className="mt-12 space-y-3 text-sm text-zinc-400" aria-labelledby="privacy-note">
          <h2 id="privacy-note" className="text-lg font-semibold text-zinc-200">Privacy and retention</h2>
          <p>
            Use only your own CV, or a document you are allowed to process. Do not paste another person&apos;s private CV.
          </p>
          <p>
            An uploaded file stays in the browser. The extracted CV text and the job text are sent to Sovereign so this check can run. This free check does not save the CV to an account. Sovereign has not set a fixed schedule for deleting hosting or request logs. Those logs, if kept by the hosting provider, follow that provider&apos;s schedule.
          </p>
          <p>
            This check compares document text. It does not send the CV to analytics. If you allow analytics cookies, Sovereign may record that a check started or finished, plus a score range and term counts. It does not record the CV, the job text, or excerpts.
          </p>
          <p>
            Guests can run a limited number of checks. If the limit is reached, wait and try again. Details are in the{' '}
            <Link className="text-amber-400 underline" to="/privacy">Privacy Policy</Link>.
          </p>
        </section>
      </main>
      <Footer />
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { ScanSearch, FileSearch } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { GatedAppPage } from '@/components/auth/GatedAppPage';
import EvidenceReportView from '@/components/b2b/EvidenceReportView';
import { buildTextMatchReport, parseRequirements } from '@/lib/b2b/evidenceReport';
import { readHandoffId, requestExtensionHandoff } from '@/lib/extensionHandoff';

/**
 * CV Document Analyzer: paste the text of one CV and, optionally, job requirements. The report lists what the
 * text states and where, and where the text mentions each requirement. It runs in the browser on the pasted text.
 * It does not score the document, judge whether it is truthful, or say anything about the person.
 */
export default function CVAnalyzer() {
  const [text, setText] = useState('');
  const [requirementsText, setRequirementsText] = useState('');
  const [ran, setRan] = useState(false);

  useEffect(() => {
    const id = readHandoffId(window.location.search);
    if (!id) return;
    let cancelled = false;
    void requestExtensionHandoff(id).then((handoff) => {
      if (cancelled || !handoff || handoff.kind !== 'cv' || !handoff.cv?.text) return;
      const url = new URL(window.location.href);
      url.searchParams.delete('handoff');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      setText(handoff.cv.text);
    });
    return () => { cancelled = true; };
  }, []);

  const report = useMemo(() => {
    if (!ran) return null;
    return buildTextMatchReport({
      documentText: text,
      requirements: parseRequirements(requirementsText),
      documentLabel: 'Pasted document',
    });
  }, [ran, text, requirementsText]);

  return (
    <GatedAppPage
      required="elite"
      featureName="CV Document Analyzer"
      description="Document analysis of one CV is available on Elite."
    >
        <div className="p-6 max-w-4xl mx-auto space-y-5">
          <div>
            <p className="text-xs uppercase tracking-widest text-amber-400 font-semibold">Elite</p>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <FileSearch className="w-6 h-6 text-amber-400" /> CV Document Analyzer
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Paste the text of one CV. You get the skills, experience and qualifications it states, and where it mentions each job requirement you list.
              The report describes the document only. It does not score it or assess the person.
            </p>
          </div>
          <Textarea
            value={text}
            onChange={(e) => { setText(e.target.value); setRan(false); }}
            placeholder="Paste resume / CV text..."
            aria-label="CV text"
            className="min-h-[240px]"
          />
          <Textarea
            value={requirementsText}
            onChange={(e) => { setRequirementsText(e.target.value); setRan(false); }}
            placeholder={'Job requirements, one per line (optional)\ne.g. 5 years of PostgreSQL'}
            aria-label="Job requirements"
            className="min-h-[90px]"
          />
          <Button type="button" onClick={() => setRan(true)} disabled={!text.trim()}>
            <ScanSearch className="w-4 h-4 mr-2" /> Analyze document
          </Button>

          {report && (
            <div className="rounded-xl border border-border p-4">
              <EvidenceReportView report={report} />
            </div>
          )}
        </div>
    </GatedAppPage>
  );
}

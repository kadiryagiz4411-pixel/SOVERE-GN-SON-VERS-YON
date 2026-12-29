/**
 * Receives a scan the browser extension stored for this tab.
 * The extension opens /dashboard?handoff=<id> or /dashboard/evaluator?handoff=<id>;
 * its content script answers one request for that id, then deletes the scan.
 */

export interface HandoffJob {
  title?: string;
  description?: string;
  skills?: string[];
  budget?: string;
  client?: string;
  location?: string;
  platform?: string;
  url?: string;
}

export interface HandoffCv {
  name?: string;
  text?: string;
}

export type HandoffIntent = 'proposal' | 'cover-letter' | 'optimize-cv' | 'analysis';

export type ExtensionHandoff =
  | { kind: 'job'; id: string; at: number; job: HandoffJob; cv?: HandoffCv | null; intent?: HandoffIntent }
  | { kind: 'candidates'; id: string; at: number; candidates: HandoffCv[] }
  | { kind: 'cv'; id: string; at: number; cv: HandoffCv; intent?: 'analyze' | 'improve' | 'match' };

const REQUEST = 'SOVEREIGN_HANDOFF_REQUEST';
const RESPONSE = 'SOVEREIGN_HANDOFF';

export function readHandoffId(search: string): string {
  try {
    return (new URLSearchParams(search).get('handoff') || '').trim().slice(0, 64);
  } catch {
    return '';
  }
}

export function requestExtensionHandoff(id: string, timeoutMs = 6000): Promise<ExtensionHandoff | null> {
  if (typeof window === 'undefined' || !id) return Promise.resolve(null);
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: ExtensionHandoff | null) => {
      if (done) return;
      done = true;
      window.removeEventListener('message', onMessage);
      window.clearInterval(ping);
      window.clearTimeout(timer);
      resolve(value);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; id?: string; payload?: ExtensionHandoff | null };
      if (data?.type !== RESPONSE || data.id !== id) return;
      finish(data.payload && (data.payload.kind === 'job' || data.payload.kind === 'candidates' || data.payload.kind === 'cv') ? data.payload : null);
    };
    window.addEventListener('message', onMessage);
    const ask = () => window.postMessage({ type: REQUEST, id }, window.location.origin);
    // The content script loads at document_idle, so ask again until it answers.
    const ping = window.setInterval(ask, 400);
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    ask();
  });
}

export function jobBriefFromHandoff(job: HandoffJob): string {
  const lines: string[] = [];
  if (job.title) lines.push(job.title);
  const facts = [
    job.platform && `Platform: ${job.platform}`,
    job.budget && `Budget: ${job.budget}`,
    job.location && `Location: ${job.location}`,
    job.client && `Client: ${job.client}`,
  ].filter(Boolean) as string[];
  if (facts.length) lines.push(facts.join('\n'));
  if (job.skills?.length) lines.push(`Required skills: ${job.skills.join(', ')}`);
  if (job.description) lines.push(job.description);
  if (job.url) lines.push(`Source: ${job.url}`);
  return lines.join('\n\n').trim();
}

/** One TXT document with clear separators so the multi-CV parser splits it per candidate. */
export function candidatesToFile(candidates: HandoffCv[]): File | null {
  const usable = candidates.filter((item) => String(item.text || '').trim().length >= 40);
  if (!usable.length) return null;
  const body = usable
    .map((item, index) => `Candidate #${index + 1}\n${String(item.text || '').trim()}`)
    .join('\n\n---\n\n');
  return new File([body], `extension-scan-${usable.length}-cvs.txt`, { type: 'text/plain' });
}

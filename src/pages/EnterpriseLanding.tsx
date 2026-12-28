import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import { Button } from '@/components/ui/button';
import { MAX_BULK_UPLOAD_FILES, MAX_MULTI_CV_DOCUMENTS } from '@/config/b2bLimits';

export default function EnterpriseLanding() {
  const [organization, setOrganization] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [role, setRole] = useState('');
  const [notes, setNotes] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch('/api/growth/pilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organization, contactEmail, role, notes }),
      });
      const body = await res.json().catch(() => ({}));
      setMessage(res.ok ? 'Pilot request received. No email was sent automatically.' : (body.message || 'The pilot request could not be stored.'));
    } catch {
      setMessage('The pilot request could not be stored.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <SEOHead
        title="Agency document analysis | Sovereign"
        description="Sovereign Agency reads application documents and prepares evidence reports. People remain responsible for hiring decisions."
        canonical="https://sovereignapp.pro/enterprise"
      />
      <Header />
      <main className="container mx-auto max-w-4xl px-4 pb-20 pt-40">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-400">Agency / B2B</p>
        <h1 className="mt-2 text-4xl font-black">Document evidence reports for hiring teams</h1>
        <p className="mt-4 max-w-2xl text-zinc-300">
          Sovereign extracts what a document states and where it mentions a job requirement. It does not score, rank, shortlist or reject people.
        </p>
        <ul className="mt-6 list-disc space-y-2 pl-5 text-sm text-zinc-400">
          <li>Bulk upload is limited to {MAX_BULK_UPLOAD_FILES.toLocaleString('en-US')} files in one queue. That figure is an upload queue limit, not a verified full-batch processing result.</li>
          <li>A file that contains several CVs is limited to {MAX_MULTI_CV_DOCUMENTS} documents.</li>
          <li>Client share links are read-only. Visitors cannot approve or reject anyone.</li>
          <li>Document analysis is not charged against subscription credits.</li>
        </ul>

        <section className="mt-10 rounded-2xl border border-zinc-800 bg-zinc-950 p-5">
          <p className="text-xs uppercase tracking-[0.16em] text-amber-400">Synthetic example</p>
          <h2 className="mt-2 text-xl font-semibold">Sample document report</h2>
          <p className="mt-2 text-sm text-zinc-400">This example uses invented text. It is not a customer record.</p>
          <dl className="mt-4 space-y-2 text-sm">
            <div><dt className="text-zinc-500">Document label</dt><dd>Sample CV A</dd></div>
            <div><dt className="text-zinc-500">Requirement</dt><dd>PostgreSQL</dd></div>
            <div><dt className="text-zinc-500">What the text states</dt><dd>“Built reporting queries in PostgreSQL for an internal inventory tool.”</dd></div>
            <div><dt className="text-zinc-500">What this does not say</dt><dd>It does not say the person should be interviewed or hired.</dd></div>
          </dl>
        </section>

        <section className="mt-10">
          <h2 className="text-2xl font-semibold">Request a pilot conversation</h2>
          <p className="mt-2 text-sm text-zinc-400">The form stores the request for the owner to review. It does not send email by itself.</p>
          <form className="mt-4 grid gap-3" onSubmit={(event) => void submit(event)}>
            <input required value={organization} onChange={(e) => setOrganization(e.target.value)} placeholder="Organization" className="rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2" />
            <input required type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="Work email" className="rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2" />
            <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="Your role" className="rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2" />
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What document review do you want to pilot?" className="min-h-24 rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2" />
            <Button type="submit" disabled={busy}>Send pilot request</Button>
          </form>
          {message ? <p className="mt-3 text-sm text-zinc-300">{message}</p> : null}
        </section>

        <p className="mt-8 text-sm text-zinc-400">
          Existing Agency workspaces sign in and open <Link className="text-amber-400 underline" to="/b2b">the Agency dashboard</Link>.
          Plan details are on <Link className="text-amber-400 underline" to="/pricing">pricing</Link>.
        </p>
      </main>
      <Footer />
    </div>
  );
}

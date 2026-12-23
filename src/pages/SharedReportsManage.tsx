import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import { Button } from '@/components/ui/button';
import { growthFetch } from '@/lib/growth/client';

interface OwnedReport {
  id: string;
  publicId: string;
  status: string;
  expiresAt: string | null;
}

export default function SharedReportsManage() {
  const [reports, setReports] = useState<OwnedReport[]>([]);
  const [message, setMessage] = useState('Loading your shared reports.');

  const load = async () => {
    const res = await growthFetch('/api/growth/reports/mine');
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMessage(body.message || 'Shared reports are not available.');
      setReports([]);
      return;
    }
    setReports(body.reports || []);
    setMessage((body.reports || []).length ? '' : 'You have not created a shareable report.');
  };

  useEffect(() => { void load(); }, []);

  const revoke = async (id: string) => {
    const res = await growthFetch('/api/growth/reports/revoke', {
      method: 'POST',
      body: JSON.stringify({ draftId: id }),
    });
    if (res.ok) await load();
  };

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <SEOHead title="Shared reports | Sovereign" description="Manage document summaries you chose to share." canonical="https://sovereignapp.pro/reports" noindex />
      <Header />
      <main className="container mx-auto max-w-3xl px-4 pb-20 pt-40">
        <h1 className="text-3xl font-black">Your shared reports</h1>
        <p className="mt-2 text-sm text-zinc-400">Revoking a report makes the public link stop working immediately.</p>
        {message ? <p className="mt-6 text-sm text-zinc-300">{message}</p> : null}
        <ul className="mt-6 space-y-3">
          {reports.map((report) => (
            <li key={report.id} className="rounded-xl border border-zinc-800 p-4">
              <p className="text-sm">Status: {report.status}</p>
              {report.status === 'published' ? (
                <Link className="text-sm text-amber-400 underline" to={`/reports/${report.publicId}`}>Open public link</Link>
              ) : null}
              {report.expiresAt ? <p className="text-xs text-zinc-500">Expires {report.expiresAt}</p> : null}
              {report.status !== 'revoked' ? (
                <Button className="mt-3" type="button" variant="outline" onClick={() => void revoke(report.id)}>Revoke</Button>
              ) : null}
            </li>
          ))}
        </ul>
        <p className="mt-8 text-sm"><Link className="text-amber-400 underline" to="/fit-score">Create a summary from the match checker</Link></p>
      </main>
      <Footer />
    </div>
  );
}

import { Link } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import { FitScorePanicTester } from '@/components/growth/FitScorePanicTester';
import { useSession } from '@/contexts/SessionContext';

/**
 * This route used to collect an email and promise an advisory estimate that the page itself did not compute.
 * It now runs the same working document match checker as /fit-score.
 */
export default function AcceptanceScorePage() {
  const { user } = useSession();
  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <SEOHead
        title="Document match checker | Sovereign"
        description="Free advisory comparison of your own proposal or resume with a job brief. Not a hiring probability."
        canonical="https://sovereignapp.pro/fit-score"
        noindex
      />
      <Header />
      <main className="container mx-auto px-4 pb-20 pt-40">
        <FitScorePanicTester variant="page" signedIn={Boolean(user)} />
        <p className="mt-8 text-center text-sm text-zinc-500">
          The canonical page for this tool is <Link className="text-amber-400 underline" to="/fit-score">/fit-score</Link>.
        </p>
      </main>
      <Footer />
    </div>
  );
}

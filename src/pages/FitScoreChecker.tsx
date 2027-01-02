import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import { FitScorePanicTester } from '@/components/growth/FitScorePanicTester';
import { useSession } from '@/contexts/SessionContext';
import { APP_DOMAIN } from '@/lib/plans';
import { Link } from 'react-router-dom';

export default function FitScoreChecker() {
  const { user } = useSession();
  const title = 'Document match checker | Sovereign';
  const description = 'Paste a job brief and your own proposal, cover letter, or resume. Sovereign shows an advisory overlap estimate. It is not a hiring probability and not a prediction that a client will reject you.';

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <SEOHead
        title={title}
        description={description}
        canonical={`${APP_DOMAIN}/fit-score`}
        keywords="document match checker, proposal overlap estimate, resume match checker"
        schema={{
          '@context': 'https://schema.org',
          '@type': 'WebApplication',
          name: 'Sovereign advisory match checker',
          url: `${APP_DOMAIN}/fit-score`,
          applicationCategory: 'BusinessApplication',
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
          description,
        }}
      />
      <Header />
      <main className="container mx-auto px-4 pb-20 pt-40">
        <FitScorePanicTester variant="page" signedIn={Boolean(user)} heading="Document match checker" />
        <p className="mt-8 text-center text-sm text-zinc-500">
          Comparing a CV with a job description? Use the{' '}
          <Link className="text-amber-400 hover:underline" to="/cv-job-match">
            CV to job match checker
          </Link>
          . Looking for a stack-specific pitch? Browse{' '}
          <Link className="text-amber-400 hover:underline" to="/proposal-checker">
            proposal checker
          </Link>
          .
        </p>
      </main>
      <Footer />
    </div>
  );
}

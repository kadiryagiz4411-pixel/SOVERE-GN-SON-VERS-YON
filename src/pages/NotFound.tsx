import { Link, useLocation } from 'react-router-dom';
import { useSession } from '@/contexts/SessionContext';
import { SEOHead } from '@/components/seo/SEOHead';

/** In-app 404. Refresh of real routes is handled by the SPA rewrite, not this page. */
const NotFound = () => {
  const location = useLocation();
  const { user } = useSession();

  return (
    <div className="min-h-screen bg-[#0B0F17] text-stone-100 flex items-center justify-center px-6">
      <SEOHead
        title="Page not found | Sovereign"
        description="This Sovereign page does not exist."
        noindex
      />
      <div className="max-w-md text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-400">404</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">This page is not in the app</h1>
        <p className="mt-3 text-sm leading-relaxed text-stone-400">
          <span className="font-mono text-stone-300">{location.pathname}</span> does not match a Sovereign screen.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            to={user ? '/dashboard' : '/'}
            className="inline-flex h-11 items-center rounded-lg bg-amber-400 px-4 text-sm font-semibold text-black"
          >
            {user ? 'Back to dashboard' : 'Back home'}
          </Link>
          <Link
            to="/pricing"
            className="inline-flex h-11 items-center rounded-lg border border-white/15 px-4 text-sm font-medium text-stone-100"
          >
            Pricing
          </Link>
        </div>
        <nav aria-label="Legal" className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm">
          <Link to="/terms" className="text-amber-300 underline underline-offset-2">Terms of Service</Link>
          <Link to="/privacy" className="text-amber-300 underline underline-offset-2">Privacy Policy</Link>
          <Link to="/refund" className="text-amber-300 underline underline-offset-2">Refund Policy</Link>
        </nav>
      </div>
    </div>
  );
};

export default NotFound;

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { OPEN_COOKIE_SETTINGS_EVENT, readConsent, saveConsent, type ConsentChoice } from '@/lib/cookieConsent';

/**
 * Small notice for the optional Google analytics / advertising tags. Until the visitor accepts,
 * Google Consent Mode (set in index.html) keeps analytics and advertising storage denied.
 */
export function CookieConsent() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(readConsent() === null);
    const reopen = () => setOpen(true);
    window.addEventListener(OPEN_COOKIE_SETTINGS_EVENT, reopen);
    return () => window.removeEventListener(OPEN_COOKIE_SETTINGS_EVENT, reopen);
  }, []);

  if (!open) return null;

  const choose = (choice: ConsentChoice) => {
    saveConsent(choice);
    setOpen(false);
  };

  return (
    <div
      role="dialog"
      aria-label="Cookie notice"
      aria-live="polite"
      className="fixed inset-x-3 bottom-3 z-[60] mx-auto max-w-2xl rounded-xl border border-zinc-700 bg-zinc-950/95 p-4 text-sm text-zinc-200 shadow-2xl backdrop-blur sm:bottom-4"
      style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
    >
      <p className="leading-relaxed">
        We use essential cookies and local storage to keep you signed in. With your permission we also use Google tags to
        measure site usage and advertising conversions. Nothing optional is stored unless you accept. See our{' '}
        <Link to="/terms" className="text-amber-400 underline underline-offset-2">Terms of Service</Link>,{' '}
        <Link to="/privacy" className="text-amber-400 underline underline-offset-2">Privacy Policy</Link>, and{' '}
        <Link to="/refund" className="text-amber-400 underline underline-offset-2">Refund Policy</Link>.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => choose('granted')}
          className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-black hover:bg-amber-300"
        >
          Accept
        </button>
        <button
          type="button"
          onClick={() => choose('denied')}
          className="rounded-lg border border-zinc-600 px-4 py-2 text-sm font-semibold text-zinc-100 hover:bg-zinc-800"
        >
          Reject
        </button>
      </div>
    </div>
  );
}

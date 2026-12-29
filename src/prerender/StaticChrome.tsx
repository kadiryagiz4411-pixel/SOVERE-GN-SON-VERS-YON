/**
 * Plain header and footer used ONLY by the build-time prerender (scripts/prerenderPublicPages.mjs).
 * They replace the interactive Header / Footer (which need auth, language and router state) so the
 * static HTML that crawlers and no-JavaScript readers receive still shows navigation, the product
 * name and the Terms / Privacy / Refund / Contact links. The browser replaces this markup as soon
 * as the real application mounts.
 */
import { Link } from 'react-router-dom';
import { MERCHANT_OF_RECORD_STATEMENT, SELLER_PROFILE, SUPPORT_RESPONSIBILITY_STATEMENT } from '@/config/legal';

const NAV = [
  { to: '/', label: 'Home' },
  { to: '/features', label: 'Features' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/tools', label: 'Tools' },
  { to: '/enterprise', label: 'Agency' },
  { to: '/fit-score', label: 'Match checker' },
  { to: '/cv-job-match', label: 'CV match' },
  { to: '/terms', label: 'Terms of Service' },
  { to: '/privacy', label: 'Privacy Policy' },
  { to: '/refund', label: 'Refund Policy' },
  { to: '/contact', label: 'Contact' },
] as const;

export function Header() {
  return (
    <header>
      <nav aria-label="Main">
        <strong>Sovereign</strong>{' '}
        {NAV.map((item) => (
          <span key={item.to}>
            <Link to={item.to}>{item.label}</Link>{' '}
          </span>
        ))}
      </nav>
    </header>
  );
}

export function Footer() {
  return (
    <footer>
      <p>
        Sovereign is operated and sold by {SELLER_PROFILE.legalName}, trading as {SELLER_PROFILE.brandName}, an individual seller. {MERCHANT_OF_RECORD_STATEMENT} {SUPPORT_RESPONSIBILITY_STATEMENT}
      </p>
      <nav aria-label="Legal">
        <Link to="/tools">Tools</Link> <Link to="/enterprise">Agency</Link> <Link to="/pricing">Pricing</Link>{' '}
        <Link to="/terms">Terms of Service</Link> <Link to="/privacy">Privacy Policy</Link>{' '}
        <Link to="/refund">Refund Policy</Link> <Link to="/contact">Contact</Link>
      </nav>
    </footer>
  );
}

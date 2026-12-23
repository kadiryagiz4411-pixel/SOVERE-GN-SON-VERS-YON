import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import {
  LEGAL_LAST_UPDATED,
  RETENTION_BEHAVIOR,
  RETENTION_PROFILE,
  SELLER_PROFILE,
  isPlaceholder,
  ownerInput,
  sellerValue,
} from '@/config/legal';

const LEGAL_LINKS = [
  { to: '/terms', label: 'Terms of Service' },
  { to: '/privacy', label: 'Privacy Policy' },
  { to: '/refund', label: 'Refund Policy' },
  { to: '/contact', label: 'Contact' },
] as const;

const LEGAL_PAGES: Record<string, { path: string; description: string }> = {
  'Terms of Service': {
    path: '/terms',
    description: 'Terms of Service for Sovereign: seller identity, Merchant of Record, subscriptions, credits, acceptable use and liability.',
  },
  'Privacy Policy': {
    path: '/privacy',
    description: 'How Sovereign processes personal data: categories, AI processing, processors, retention, your rights and contact.',
  },
  'Refund Policy': {
    path: '/refund',
    description: 'Sovereign refund and cancellation policy: 14-day money-back guarantee on subscriptions, Single Pass, and how to request a refund.',
  },
  Contact: {
    path: '/contact',
    description: 'Contact the seller of Sovereign: support, legal and privacy requests, seller identity.',
  },
};

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  const page = LEGAL_PAGES[title] || { path: '/', description: `${title} | Sovereign` };
  const path = page.path;
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SEOHead
        title={`${title} | Sovereign`}
        description={page.description}
        canonical={`https://sovereignapp.pro${path}`}
      />
      <Header />
      <main className="flex-1 pt-40 pb-16">
        <div className="max-w-4xl mx-auto px-6 py-12 text-slate-300">
          <nav aria-label="Legal pages" className="mb-6 flex flex-wrap gap-x-4 gap-y-2 text-xs">
            {LEGAL_LINKS.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={
                  item.label === title
                    ? 'font-semibold text-amber-400'
                    : 'text-slate-400 hover:text-white hover:underline'
                }
                aria-current={item.label === title ? 'page' : undefined}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <h1 className="text-3xl font-bold text-white mb-6">{title}</h1>
          <p className="mb-8 text-sm text-slate-400">Last Updated: {LEGAL_LAST_UPDATED}</p>
          {children}
        </div>
      </main>
      <Footer />
    </div>
  );
}

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="text-xl font-semibold text-white mb-3">{title}</h2>
      <div className="text-sm leading-relaxed space-y-3">{children}</div>
    </section>
  );
}

/** Renders a configured value, or a highlighted "owner input required" placeholder when it is empty. */
export function ConfigValue({ value, label }: { value: string; label: string }) {
  const text = sellerValue(value, label);
  if (isPlaceholder(text)) {
    return (
      <span
        data-owner-input="required"
        className="rounded bg-amber-400/10 px-1.5 py-0.5 font-medium text-amber-300"
      >
        {text}
      </span>
    );
  }
  return <span>{text}</span>;
}

/**
 * Owner-confirmed period when set, otherwise the verified description of what the
 * application does today. Never renders an invented period or a placeholder.
 */
export function RetentionValue({ field }: { field: keyof typeof RETENTION_PROFILE; label?: string }) {
  const configured = RETENTION_PROFILE[field].trim();
  return <span>{configured || RETENTION_BEHAVIOR[field]}</span>;
}

/** Seller identity block shared by the Terms, Privacy, Refund and Contact pages. */
export function SellerIdentityBlock() {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-lg border border-slate-700 bg-slate-900/60 p-4 sm:grid-cols-[13rem_1fr]">
      <dt className="font-medium text-white">Seller</dt>
      <dd>{SELLER_PROFILE.legalName}, trading as {SELLER_PROFILE.brandName}</dd>
      <dt className="font-medium text-white">Trading name</dt>
      <dd>{SELLER_PROFILE.brandName}</dd>
      <dt className="font-medium text-white">Seller type</dt>
      <dd>Individual seller</dd>
      <dt className="font-medium text-white">Seller legal name</dt>
      <dd><ConfigValue value={SELLER_PROFILE.legalName} label="full legal name of the individual seller" /></dd>
      <dt className="font-medium text-white">Seller address</dt>
      <dd>
        {SELLER_PROFILE.businessAddress.trim()
          ? SELLER_PROFILE.businessAddress
          : 'A postal address is not published. Contact the seller at the support email below.'}
      </dd>
      <dt className="font-medium text-white">Support email</dt>
      <dd>
        <a className="text-primary hover:underline" href={`mailto:${SELLER_PROFILE.supportEmail}`}>
          {SELLER_PROFILE.supportEmail}
        </a>
      </dd>
      <dt className="font-medium text-white">Support telephone</dt>
      <dd><ConfigValue value={SELLER_PROFILE.supportPhone} label="customer support telephone number" /></dd>
      {SELLER_PROFILE.supportHours.trim() ? (
        <>
          <dt className="font-medium text-white">Support hours</dt>
          <dd>{SELLER_PROFILE.supportHours}</dd>
        </>
      ) : null}
    </dl>
  );
}

export { ownerInput };

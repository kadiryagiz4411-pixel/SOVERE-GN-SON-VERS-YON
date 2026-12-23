import { LegalPage, LegalSection, SellerIdentityBlock } from '@/components/legal/LegalPage';
import { Link } from 'react-router-dom';
import { Mail, ShieldCheck, Scale, CreditCard } from 'lucide-react';
import { SELLER_PROFILE, PADDLE_BUYER_SUPPORT_URL, SUPPORT_RESPONSIBILITY_STATEMENT } from '@/config/legal';

const CONTACT_CARDS = [
  {
    icon: Mail,
    title: 'Customer support',
    body: 'Account access, product help and technical problems. Refund requests can also come to us.',
    email: SELLER_PROFILE.supportEmail,
  },
  {
    icon: Scale,
    title: 'Legal',
    body: 'Contract and Terms of Service questions.',
    email: SELLER_PROFILE.legalEmail,
  },
  {
    icon: ShieldCheck,
    title: 'Privacy',
    body: 'Data access, correction, or deletion requests.',
    email: SELLER_PROFILE.privacyEmail,
  },
] as const;

export default function ContactPage() {
  return (
    <LegalPage title="Contact">
      <section className="mb-8 grid gap-4 sm:grid-cols-3" aria-label="Contact options">
        {CONTACT_CARDS.map(({ icon: Icon, title, body, email }) => (
          <div key={title} className="rounded-lg border border-slate-700 bg-slate-900/60 p-4">
            <Icon className="mb-2 h-5 w-5 text-amber-400" aria-hidden />
            <h2 className="text-base font-semibold text-white">{title}</h2>
            <p className="mt-1 text-xs text-slate-400">{body}</p>
            <a className="mt-3 block break-all text-sm text-primary hover:underline" href={`mailto:${email}`}>
              {email}
            </a>
          </div>
        ))}
      </section>

      <LegalSection title="Seller and support details">
        <p>
          {SELLER_PROFILE.legalName}, trading as {SELLER_PROFILE.brandName}. Sovereign is the trading name, not a registered company.
        </p>
        <SellerIdentityBlock />
      </LegalSection>

      <LegalSection title="Orders, billing and refunds">
        <div className="flex items-start gap-3">
          <CreditCard className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden />
          <div className="space-y-2">
            <p>
              Our order process is handled by Paddle.com, our Merchant of Record. Include your account email and the
              order ID from your Paddle receipt when you contact us. Read the{' '}
              <Link to="/refund" className="text-primary hover:underline">Refund Policy</Link>{' '}
              before requesting a refund.
            </p>
            <p>{SUPPORT_RESPONSIBILITY_STATEMENT}</p>
            <p>
              You can also reach Paddle directly about an order via{' '}
              <a className="text-primary hover:underline" href={PADDLE_BUYER_SUPPORT_URL} target="_blank" rel="noopener noreferrer">
                paddle.net
              </a>{' '}
              or the link in your receipt email.
            </p>
          </div>
        </div>
      </LegalSection>

      <LegalSection title="Response time">
        <p>
          We aim to reply within two business days. Urgent billing failures (charged with no credit) are prioritized.
        </p>
      </LegalSection>
    </LegalPage>
  );
}

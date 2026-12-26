import { LegalPage, LegalSection, SellerIdentityBlock } from '@/components/legal/LegalPage';
import { Link } from 'react-router-dom';
import { Mail, ShieldCheck, Scale, CreditCard, Phone } from 'lucide-react';
import { SELLER_PROFILE, PADDLE_BUYER_SUPPORT_URL, SUPPORT_RESPONSIBILITY_STATEMENT } from '@/config/legal';
import { publicSupportEmail } from '@/config/supportChannel';

const CONTACT_CARDS = [
  {
    icon: Mail,
    title: 'Customer support',
    body: 'Account access, product help and technical problems. Eligible refund requests go to Paddle, the Merchant of Record. We can help you gather the order details.',
  },
  {
    icon: Scale,
    title: 'Legal',
    body: 'Contract and Terms of Service questions.',
  },
  {
    icon: ShieldCheck,
    title: 'Privacy',
    body: 'Data access, correction, or deletion requests.',
  },
] as const;

export default function ContactPage() {
  const supportEmail = publicSupportEmail();

  return (
    <LegalPage title="Contact">
      <section className="mb-8 grid gap-4 sm:grid-cols-3" aria-label="Contact options">
        {CONTACT_CARDS.map(({ icon: Icon, title, body }) => (
          <div key={title} className="rounded-lg border border-slate-700 bg-slate-900/60 p-4">
            <Icon className="mb-2 h-5 w-5 text-amber-400" aria-hidden />
            <h2 className="text-base font-semibold text-white">{title}</h2>
            <p className="mt-1 text-xs text-slate-400">{body}</p>
            {supportEmail ? (
              <a className="mt-3 block break-all text-sm text-primary hover:underline" href={`mailto:${supportEmail}`}>
                {supportEmail}
              </a>
            ) : (
              <p className="mt-3 text-sm text-slate-300">
                Use the seller telephone below, or Paddle for an existing order.
              </p>
            )}
          </div>
        ))}
      </section>

      <LegalSection title="Seller and support details">
        <p>
          {SELLER_PROFILE.legalName}, trading as {SELLER_PROFILE.brandName}. Sovereign is the trading name, not a registered company.
        </p>
        <SellerIdentityBlock />
        {SELLER_PROFILE.supportPhone.trim() ? (
          <p className="mt-3 flex items-center gap-2 text-sm">
            <Phone className="h-4 w-4 text-amber-400" aria-hidden />
            <a className="text-primary hover:underline" href={`tel:${SELLER_PROFILE.supportPhone}`}>
              {SELLER_PROFILE.supportPhone}
            </a>
          </p>
        ) : null}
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
            <p>
              Subscription and Single Pass payments are processed securely by Paddle (our Merchant of Record). Compare plans on the{' '}
              <Link to="/pricing" className="text-primary hover:underline">Pricing</Link> page.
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

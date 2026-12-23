import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { singlePassLabel, subscriptionPriceList } from '@/config/money';
import { SELLER_PROFILE } from '@/config/legal';

const FAQS = [
  {
    q: 'What does Sovereign do?',
    a: 'Sovereign is software. You paste a job listing or open one in the browser extension. It shows an advisory estimate of how your own CV or proposal text matches that listing, then drafts a proposal or tailored CV. The estimate is not a hiring probability. You review and send the application yourself. Sovereign is not a recruitment agency.',
  },
  {
    q: 'How does pricing work?',
    a: `${subscriptionPriceList()}. Plans include 500 (Standard), 2,500 (Pro), 5,000 (Elite) or 10,000 (Enterprise) credits per month; each proposal, cover letter, CV or CV optimization uses 20 credits, while job match analysis and Enterprise document analysis use none. On monthly billing unused credits expire at renewal; on annual billing one monthly allowance is added to unused credits per processed cycle, up to 2x the monthly allowance. Pausing your account stops credit-using generation but does not stop billing; to stop future charges, cancel your subscription. ${singlePassLabel()} is a one-time purchase that covers a single AI generation. Subscriptions renew automatically until you cancel.`,
  },
  {
    q: 'Is there a money back guarantee?',
    a: 'Yes. Subscription plans include a 14-day money-back guarantee from the charge date. Unused Single Pass purchases can also be reviewed for a refund. Paddle.com, our Merchant of Record, processes orders and issues refunds; you can send a refund request to us or to Paddle. See the Refund Policy for the full process.',
  },
  {
    q: 'Does Sovereign submit applications for me?',
    a: 'No. Forms are never submitted automatically. You stay in control of every message you send.',
  },
  {
    q: 'How do I contact support?',
    a: `Email ${SELLER_PROFILE.supportEmail} with your account email and order ID, or visit the Contact page. We support the Sovereign software itself: account access, how features work and technical problems. Questions about a payment, invoice, tax or refund can also go to Paddle.com, our Merchant of Record. We aim to reply within two business days.`,
  },
] as const;

export function FaqSection() {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <section id="faq" className="relative scroll-mt-32 border-y border-zinc-800 bg-[#09090b] py-20">
      <div className="container mx-auto px-4">
        <div className="mb-10 border-b border-zinc-800 pb-6">
          <p className="font-mono text-[11px] tracking-[0.22em] text-amber-400">SYS.FAQ // 07</p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-50 md:text-5xl">
            Frequently asked questions
          </h2>
          <p className="mt-2 max-w-xl text-sm text-zinc-500">
            Straight answers on product, pricing, and support.
          </p>
        </div>

        <div className="mx-auto max-w-3xl divide-y divide-zinc-800 border border-zinc-800">
          {FAQS.map((item, index) => {
            const isOpen = open === index;
            return (
              <div key={item.q} className="bg-zinc-950">
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : index)}
                >
                  <span className="text-sm font-medium text-zinc-100 md:text-base">{item.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-zinc-500 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                {isOpen && (
                  <p className="px-5 pb-5 text-sm leading-relaxed text-zinc-500">{item.a}</p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

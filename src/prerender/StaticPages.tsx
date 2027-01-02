/**
 * Build-time static content for the pages that cannot be rendered as-is without a browser: the home,
 * pricing and features pages. Prices, plan names and feature lists are read from the same configuration
 * the real pricing page uses (src/config/pricing.ts), so the static HTML cannot drift from what customers
 * see. Used by scripts/prerenderPublicPages.mjs; the browser replaces this markup when the app mounts.
 */
import { Link } from 'react-router-dom';
import { PRICING_TIERS, CREDIT_RULES_NOTE, CREDIT_TERMS_NOTE, TAX_NOTE, formatMoney, pricingDisplayName } from '@/config/pricing';
import { MERCHANT_OF_RECORD_STATEMENT, SELLER_PROFILE, SUPPORT_RESPONSIBILITY_STATEMENT } from '@/config/legal';
import { Header, Footer } from './StaticChrome';
import { type AcquisitionPageContent } from '@/lib/acquisitionContent';

export const PRODUCT_DESCRIPTION =
  'Sovereign is software: an AI-powered web application that helps individuals prepare job applications and helps organizations analyze documents using structured evidence reports. It helps job seekers and freelancers analyze job postings, improve their own CV or resume, check ATS compatibility, estimate how well a CV fits a job text, build a CV and export it as PDF or DOCX, and draft proposals and cover letters. Teams and agencies on the Enterprise / Agency plan can upload CVs they are authorized to process and get a neutral document report per file: what the document states and where it mentions each job requirement, with source excerpts. Sovereign is not a recruitment agency and does not score, rank, categorize or recommend people or make hiring decisions. Match estimates for your own CV are advisory only and no outcome (interview, offer, ATS result) is guaranteed.';

function Plans() {
  return (
    <section aria-labelledby="plans">
      <h2 id="plans">Plans and prices</h2>
      <p>{TAX_NOTE} Subscriptions renew automatically at the end of each billing period until you cancel. Digital services only.</p>
      <ul>
        {PRICING_TIERS.map((tier) => (
          <li key={tier.id}>
            <h3>{pricingDisplayName(tier)}</h3>
            <p>{tier.description}</p>
            <p>
              {tier.isOneTime
                ? `${formatMoney(Number(tier.priceMonthly))} one-time payment (not a subscription, no automatic renewal)`
                : `${formatMoney(Number(tier.priceMonthly))} per month, or ${formatMoney(Number(tier.annualTotal))} per year billed annually`}
            </p>
            <ul>
              {(tier.features ?? []).map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p>{CREDIT_RULES_NOTE}</p>
      <p>{CREDIT_TERMS_NOTE}</p>
      <p>
        Refunds follow the <Link to="/refund">Refund Policy</Link>, including mandatory consumer rights where they apply. Sovereign does not offer a voluntary worldwide money-back guarantee. {MERCHANT_OF_RECORD_STATEMENT} {SUPPORT_RESPONSIBILITY_STATEMENT}
      </p>
      <p>
        Enterprise / Agency pricing and product description: <a href="/enterprise-agency-pricing.pdf">download the informational PDF</a>. It is not a negotiated contract.
      </p>
    </section>
  );
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <Header />
      <main>
        <h1>{title}</h1>
        {children}
      </main>
      <Footer />
    </div>
  );
}

export function StaticHome() {
  return (
    <Shell title="Sovereign: AI CV builder, job analysis and application assistant">
      <p>{PRODUCT_DESCRIPTION}</p>
      <section aria-labelledby="what">
        <h2 id="what">What you get</h2>
        <ul>
          <li>Job-posting analysis: requirements, keywords and gaps compared with your own CV.</li>
          <li>CV optimization and ATS compatibility check for your own CV, with estimates that are advisory only.</li>
          <li>CV builder with PDF / DOCX export.</li>
          <li>Proposal and cover-letter drafts that you review and edit before you send anything.</li>
          <li>Enterprise / Agency: bulk upload of PDF / DOCX documents you are authorized to process, extraction of stated skills, experience, qualifications and employment history, and requirement-by-requirement evidence reports with source excerpts. The reports describe documents; they are not assessments of people.</li>
        </ul>
      </section>
      <Plans />
      <p>
        Sold by {SELLER_PROFILE.legalName}, trading as {SELLER_PROFILE.brandName}, an individual seller.{' '}
        <Link to="/contact">Contact</Link>.
      </p>
    </Shell>
  );
}

export function StaticPricing() {
  return (
    <Shell title="Sovereign pricing">
      <p>{PRODUCT_DESCRIPTION}</p>
      <Plans />
    </Shell>
  );
}

export function StaticCvJobMatch() {
  return (
    <Shell title="CV to job match checker">
      <p>
        Sovereign is software. This free page compares your own CV with a job description. It marks requirements stated in the job text as Supported, Partially supported, Not found, or Unclear. Excerpts are copied from the submitted CV. Sovereign does not invent skills or experience.
      </p>
      <p>
        The fit score is an advisory estimate of document overlap. It is not a hiring probability, not a ranking against other applicants, and not a prediction that an employer will accept or reject an application.
      </p>
      <p>
        The interactive checker needs JavaScript. An uploaded file is read in the browser. The extracted text and the job text are sent to Sovereign for the check. The free check does not save the CV to an account. CV text is not sent to analytics.
      </p>
      <p>{PRODUCT_DESCRIPTION}</p>
      <p>
        <Link to="/tools">Free tools</Link>
        {' · '}
        <Link to="/privacy">Privacy Policy</Link>
        {' · '}
        <Link to="/cv-builder">CV builder</Link>
      </p>
    </Shell>
  );
}

export function StaticAcquisitionPage({ page }: { page: AcquisitionPageContent }) {
  return (
    <Shell title={page.h1}>
      {page.disclaimer ? <p>{page.disclaimer}</p> : null}
      {page.intro.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
      {page.tool ? <p>The interactive checker needs JavaScript. It reviews only the text you paste, stays in the browser, and does not use credits.</p> : null}
      {page.sections.map((section) => (
        <section key={section.heading}>
          <h2>{section.heading}</h2>
          {section.body.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
        </section>
      ))}
      <section>
        <h2>{page.exampleTitle}</h2>
        {page.example.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
      </section>
      <section>
        <h2>Limitations</h2>
        <ul>
          {page.limitations.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </section>
      <section>
        <h2>Questions</h2>
        {page.faqs.map((faq) => (
          <p key={faq.question}><strong>{faq.question}</strong> {faq.answer}</p>
        ))}
      </section>
      <p>
        {page.links.map((link, index) => (
          <span key={link.to}>
            {index > 0 ? ' · ' : ''}
            <Link to={link.to}>{link.label}</Link>
          </span>
        ))}
      </p>
      <p>
        <Link to="/privacy">Privacy Policy</Link>
        {' · '}
        <Link to="/tools">Free tools</Link>
      </p>
    </Shell>
  );
}

export function StaticMatchChecker() {
  return (
    <Shell title="Document match checker">
      <p>
        Sovereign is software. This free page compares a job brief with your own proposal, cover letter or resume and shows an advisory overlap estimate for that text. It is not a hiring probability, not a ranking against other applicants, and not a prediction that a client or employer will reject you.
      </p>
      <p>
        The interactive checker needs JavaScript. The same comparison is available after you open the page in a browser. No account is required for the free check.
      </p>
      <p>{PRODUCT_DESCRIPTION}</p>
      <p>
        Sold by {SELLER_PROFILE.legalName}, trading as {SELLER_PROFILE.brandName}, an individual seller.{' '}
        <Link to="/contact">Contact</Link>.
      </p>
      <p>
        <Link to="/pricing">Pricing</Link>
        {' · '}
        <Link to="/terms">Terms of Service</Link>
        {' · '}
        <Link to="/privacy">Privacy Policy</Link>
        {' · '}
        <Link to="/refund">Refund Policy</Link>
        {' · '}
        <Link to="/contact">Contact</Link>
      </p>
    </Shell>
  );
}

export function StaticFeatures() {
  return (
    <Shell title="Sovereign features">
      <p>{PRODUCT_DESCRIPTION}</p>
      <section aria-labelledby="applicant">
        <h2 id="applicant">For applicants and freelancers</h2>
        <ul>
          <li>Advisory fit estimate for your own CV against a job text: an estimate to help you improve your application, not an employer decision and not a prediction that an employer will accept the application.</li>
          <li>Company- and role-specific tailoring of your CV and cover letter.</li>
          <li>Suggestions that show where an application can be improved. You review, edit and approve everything.</li>
          <li>Browser extension that fills in drafts only when you click.</li>
        </ul>
      </section>
      <section aria-labelledby="teams">
        <h2 id="teams">For agencies and HR teams (Enterprise / Agency)</h2>
        <ul>
          <li>Bulk PDF / DOCX upload of documents you are authorized to process (capacity stated on the pricing page).</li>
          <li>Neutral document reports: what each document states, where it mentions each requirement you wrote, with source excerpts, what is not mentioned, and what is unclear.</li>
          <li>Read-only sharing of document reports. No scoring, ranking, categorization, shortlisting or rejection of people; decisions stay with your team.</li>
        </ul>
      </section>
      <Plans />
    </Shell>
  );
}

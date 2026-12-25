import { Link } from 'react-router-dom';
import { LegalPage, LegalSection, SellerIdentityBlock } from '@/components/legal/LegalPage';
import { singlePassLabel, subscriptionPriceList } from '@/config/money';
import { MERCHANT_OF_RECORD_STATEMENT, SELLER_PROFILE, SUPPORT_RESPONSIBILITY_STATEMENT } from '@/config/legal';

export default function TermsOfServicePage() {
  return (
    <LegalPage title="Terms of Service">
      <LegalSection title="1. Acceptance of Terms">
        <p>
          By accessing or using Sovereign, you agree to these Terms of Service. If you do not agree, do not use the platform.
        </p>
      </LegalSection>

      <LegalSection title="2. Seller Identity">
        <p>
          {SELLER_PROFILE.legalName}, trading as {SELLER_PROFILE.brandName}. The service is operated and sold by this individual seller. Sovereign is the trading name, not a registered company.
        </p>
        <SellerIdentityBlock />
      </LegalSection>

      <LegalSection title="3. Merchant of Record and Orders">
        <p data-testid="merchant-of-record-statement" className="text-base text-white">
          {MERCHANT_OF_RECORD_STATEMENT}
        </p>
        <p>
          Paddle.com handles payment processing, invoicing, applicable taxes, and billing-related customer service for
          your order. See our{' '}
          <Link to="/refund" className="text-primary hover:underline">Refund Policy</Link>{' '}
          for how to request a refund.
        </p>
        <p>
          Paddle is the reseller for payments, taxes, invoices and refund requests. It does not operate the Sovereign software: the seller named above remains responsible for the software, its content and availability, product support, and for complying with the laws that apply to the seller.
        </p>
        <p>{SUPPORT_RESPONSIBILITY_STATEMENT}</p>
      </LegalSection>

      <LegalSection title="4. User Responsibilities and Acceptable Use">
        <p>
          You agree not to use Sovereign to process unlawful, defamatory, or fraudulent content. Drafts produced by the software assist your own decisions and must not be used for malicious spamming.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>You must have a lawful basis to upload resumes and candidate data (including employer instructions and applicable privacy law).</li>
          <li>You will not run unauthorized mass scraping, credential stuffing, or platform abuse against Upwork, LinkedIn, Indeed, or any third party site.</li>
          <li>The Chrome extension may be used only on pages you are permitted to view and only on your explicit click.</li>
          <li>You remain responsible for every message, proposal, or document report you send or rely on.</li>
        </ul>
      </LegalSection>

      <LegalSection title="5. Subscriptions, Credits, Single Pass and Billing">
        <p>
          Sovereign sells digital services. Checkout is processed by Paddle.com, which acts as Merchant of Record. Prices are shown in USD.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <strong className="text-white">Subscription plans</strong> ({subscriptionPriceList()}) are billed in advance, either monthly or annually, depending on the billing period you choose at checkout.
          </li>
          <li>
            <strong className="text-white">Automatic renewal.</strong> Subscriptions renew automatically at the end of each billing period (monthly or annual) at the then-current price shown at checkout, until you cancel.
          </li>
          <li>
            <strong className="text-white">Credits.</strong> Plans include 500 (Standard), 2,500 (Pro), 5,000 (Elite) or 10,000 (Enterprise / Agency) credits per month. Credits pay for generation: writing a proposal or cover letter, generating a CV and optimizing a CV each use 20 credits. The first proposal and first CV of every account are free, and a generation that fails is not charged. Job match analysis, proposal refinement, follow-up drafts, interview practice and Enterprise / Agency document analysis do not use credits. Credits are allocated when the monthly credit cycle is processed. On monthly billing, unused credits expire at renewal and do not roll over. On annual billing, one monthly allowance is added to unused credits per processed cycle, up to 2x the monthly allowance; months without a processed cycle are not added up. Pausing your account in the app stops generation that uses credits (and, for Enterprise / Agency, document analysis) and keeps your credits; it does not stop billing. To stop future charges, cancel your subscription in the billing portal.
          </li>
          <li>
            <strong className="text-white">What credits are.</strong> Credits are a usage allowance for Sovereign only. They have no cash value, are not priced or sold separately, cannot be redeemed for money (other than a refund of the payment through Paddle), cannot be transferred to another person or account, and can be used only for Sovereign's generation tools. When your credits are used up, generation is paused until your next allocation, until you upgrade your plan from the Pricing page, or until you buy a Single Pass. You are never charged for usage beyond the plan or pass you bought.
          </li>
          <li>
            <strong className="text-white">Changing plans.</strong> You can upgrade from the Pricing page. To downgrade or change between monthly and annual billing, use the{' '}
            <Link to="/contact" className="text-primary hover:underline">Contact</Link> page.
          </li>
          <li>
            <strong className="text-white">Cancellation.</strong> You can cancel at any time to stop future renewals. Cancel from the Billing page in your account (where available), from the subscription management link in your Paddle receipt email, or from the{' '}
            <Link to="/contact" className="text-primary hover:underline">Contact</Link> page.
            Cancellation normally prevents future renewal and takes effect at the end of the period you already paid for. You keep access until that period ends. Cancelling does not itself refund the current period. Refunds follow the{' '}
            <Link to="/refund" className="text-primary hover:underline">Refund Policy</Link>.
          </li>
          <li>
            <strong className="text-white">Refunds.</strong> Refunds follow the{' '}
            <Link to="/refund" className="text-primary hover:underline">Refund Policy</Link>.
            Sovereign does not offer a voluntary worldwide 14-day money-back guarantee. Mandatory consumer rights that cannot be waived still apply, including a statutory withdrawal right where the law gives one. Paddle, as Merchant of Record, reviews refund and withdrawal requests for an order.
          </li>
          <li>
            <strong className="text-white">{singlePassLabel()}</strong> is a one-time digital purchase that grants one pass credit for a single AI generation. It does not renew and is not a subscription.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="6. Intellectual Property">
        <p>
          Sovereign is software. The seller owns the platform, branding, and software. You retain ownership of resumes and job text you upload. Subject to these terms, we grant you a limited license to use generated reports and proposals for your own job search or for document review your organization is authorized to perform. Sovereign is not a recruitment agency, staffing agency, or placement service. You may not resell the service, scrape our APIs, or reverse engineer the product.
        </p>
      </LegalSection>

      <LegalSection title="7. Generated outputs. Not professional advice">
        <p>
          Document reports, ATS scores for your own CV, fit scores for your own job search, and cover letters are assistive outputs generated with AI: the content you submit is sent to a third-party AI model (OpenAI, see the <Link to="/privacy" className="text-primary hover:underline">Privacy Policy</Link>), and the output can be wrong. AI-assisted reading of documents is different from an automated hiring decision: Sovereign does the first and never the second. The outputs are not legal, hiring, or employment advice. Sovereign does not guarantee interviews, job offers, placements, proposal acceptance, or income, and results vary by person, role, and employer. Final decisions belong to you.
        </p>
        <p>
          Employer and agency tools (Enterprise / Agency plan). If you upload other people's CVs, Sovereign produces a document report for each file: what the document states (skills, experience, qualifications), where it mentions each job requirement you entered, with a source excerpt, and which requirements have no mention in the extracted text. A requirement with no mention is not a finding that the person lacks that skill, because documents are incomplete and text extraction can miss content. Sovereign does not score, rank, categorize or recommend people, does not label documents as suitable or unsuitable, does not detect fraud or assess authenticity, and does not hire, reject, shortlist or screen anyone. Any decision about a person is made by you and by people you appoint, outside the service, after reviewing the original documents. Reports can contain errors. You are responsible for having a lawful basis and giving candidates any required notice, and for complying with employment, anti-discrimination, data-protection and AI laws that apply to you.
        </p>
      </LegalSection>

      <LegalSection title="8. Limitation of Liability">
        <p>
          The service is provided “as is.” To the maximum extent permitted by law, Sovereign and its operators are not liable for indirect, incidental, special, consequential, or lost profit damages, or for decisions made using generated outputs. Our aggregate liability for a claim is limited to the fees you paid to us for the service in the three months before the claim. Nothing in these terms limits any statutory consumer right that cannot be excluded by law.
        </p>
      </LegalSection>

      <LegalSection title="9. Suspension and Termination">
        <p>
          We may suspend or terminate accounts that violate these terms, create security risk, or abuse credits, APIs, or third party platforms. You may stop using the service and request account deletion at any time.
        </p>
      </LegalSection>

      <LegalSection title="10. Changes">
        <p>
          We may update these terms. Material changes will be posted on this page with a new “Last Updated” date. Continued use after that date constitutes acceptance.
        </p>
      </LegalSection>

      <LegalSection title="11. Contact">
        <p>
          Legal questions and software support:{' '}
          <a className="text-primary hover:underline" href={`mailto:${SELLER_PROFILE.supportEmail}`}>{SELLER_PROFILE.supportEmail}</a>
          {', '}
          {SELLER_PROFILE.supportPhone}, or the{' '}
          <Link to="/contact" className="text-primary hover:underline">Contact</Link> page.
          Payment, invoice, tax and refund questions for an order are handled by Paddle at{' '}
          <a className="text-primary hover:underline" href="https://paddle.net" target="_blank" rel="noopener noreferrer">paddle.net</a>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}

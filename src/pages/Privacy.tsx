import { Link } from 'react-router-dom';
import { LegalPage, LegalSection, RetentionValue, SellerIdentityBlock } from '@/components/legal/LegalPage';
import { singlePassLabel } from '@/config/money';
import { PADDLE_PRIVACY_URL, PADDLE_TERMS_URL, SELLER_PROFILE } from '@/config/legal';

export default function PrivacyPolicyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <LegalSection title="1. Who We Are (Data Controller)">
        <p>
          Sovereign ("we", "our", "us") is the product name. The service is operated by the individual seller below, who is the controller of the personal data described in this policy.
        </p>
        <SellerIdentityBlock />
      </LegalSection>

      <LegalSection title="2. Information We Collect">
        <p>
          We collect information needed to provide CV and resume analysis, job description matching, and proposal drafting.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>Account data: email address, authentication identifiers, and profile settings.</li>
          <li>Uploaded resumes, CVs, and related career documents you choose to submit.</li>
          <li>Job posting text, application drafts, and evaluation inputs you provide, plus the AI-generated results.</li>
          <li>Credit balances, plan and subscription status, and usage events needed to run the service.</li>
          <li>Optional Bring Your Own Key (BYOK): if you add your own OpenAI API key, it is sent to our servers with your AI requests and used only to make requests on your behalf. When you save a key in your account settings, it is stored in your user profile in our Supabase database. A key saved in the browser is also kept in that browser's local storage. You can remove it at any time.</li>
          <li>Billing identifiers (such as customer, transaction, and subscription IDs) received from Paddle for the {singlePassLabel()} and subscriptions. We do not receive or store your full card number.</li>
          <li>Basic usage and advertising-measurement data collected by Google tags (see section 7).</li>
        </ul>
      </LegalSection>

      <LegalSection title="3. How We Use AI Processing">
        <p>
          When you run an analysis or generate a CV, proposal, or cover letter, the relevant content (for example your CV text and the job description) is sent to our AI provider, <strong className="text-white">OpenAI</strong>, to produce the result. We do not use any other third-party AI provider at this time. If you use BYOK, requests are made with your own OpenAI key and are also subject to OpenAI's terms and your own account settings.
        </p>
        <p>
          We do not sell, rent, or share candidate documents or hiring data with data brokers. AI outputs are assistive and may contain errors; review them before use.
        </p>
        <p>
          Sovereign does not make decisions about you. If you upload your own CV, the scores and suggestions are estimates shown to you to improve your own application. If an employer or agency uploads documents with the Enterprise / Agency tools, Sovereign produces a document report (what the document states and where it mentions the job requirements entered by that user, with source excerpts). Sovereign does not score, rank, categorize or recommend the people in those documents and does not make decisions about them; the user decides what to do and is responsible for informing candidates and for having a lawful basis (see the Terms of Service, section 7). Reports created by earlier versions of the service are kept, but their earlier automated output is no longer shown as findings.
        </p>
      </LegalSection>

      <LegalSection title="4. Browser Extension">
        <p>
          The optional Chrome extension is click only: it reads the active tab when you press Analyze and does not continuously scrape or poll pages in the background. Content you analyze is sent to Sovereign for processing as described above. The extension stores settings, your session, and saved drafts in your browser's extension storage.
        </p>
      </LegalSection>

      <LegalSection title="5. Service Providers and Third Parties">
        <ul className="list-disc pl-5 space-y-1">
          <li><strong className="text-white">Supabase</strong>: authentication, database, storage for profile images, and serverless functions.</li>
          <li><strong className="text-white">Vercel</strong>: application hosting and API routes.</li>
          <li><strong className="text-white">OpenAI</strong>: AI processing of the content you submit (section 3).</li>
          <li>
            <strong className="text-white">Paddle.com</strong>: our Merchant of Record. Paddle processes your payment, billing details, and taxes as an independent controller under its own{' '}
            <a className="text-primary hover:underline" href={PADDLE_PRIVACY_URL} target="_blank" rel="noopener noreferrer">Privacy Policy</a>{' '}
            and{' '}
            <a className="text-primary hover:underline" href={PADDLE_TERMS_URL} target="_blank" rel="noopener noreferrer">Checkout Buyer Terms</a>.
          </li>
          <li><strong className="text-white">Google</strong>: Google Tag Manager and Google Ads tags (section 7).</li>
        </ul>
      </LegalSection>

      <LegalSection title="6. Storage and Security">
        <p>
          Application data is stored in Supabase Postgres with Row Level Security (RLS) so authenticated users can access only their own records (and authorized organization members where a team workspace exists). Service role access is limited to server-side billing, webhooks, and administrative operations.
        </p>
        <p>
          We use HTTPS in transit, access-controlled hosting, and least-privilege API keys. No security program can guarantee absolute protection; do not upload data you are not authorized to process.
        </p>
      </LegalSection>

      <LegalSection title="7. Cookies, Local Storage and Tags">
        <p>
          We use cookies and local storage for session management (Supabase Auth), guest quota tracking, language preferences, and billing return after checkout.
        </p>
        <p>
          Our site also loads Google Tag Manager and a Google Ads tag, which may set cookies or use similar identifiers to measure site usage and advertising conversions. These are optional: until you choose "Accept" in the cookie notice, Google Consent Mode keeps analytics and advertising storage denied, and if you choose "Reject" it stays denied. You can change your choice at any time with the "Cookie settings" link in the footer. We do not sell cookie identifiers. You can also block or delete cookies in your browser settings or with a privacy extension.
        </p>
      </LegalSection>

      <LegalSection title="8. GDPR, KVKK and Your Rights">
        <p>
          If you are in the EEA/UK or Türkiye, you may request access, correction, deletion, restriction, portability, or objection to processing of personal data, and you may lodge a complaint with a supervisory authority (including KVKK in Türkiye). Legal bases include contract performance, legitimate interests in operating a secure SaaS product, and consent where required.
        </p>
        <p>
          To exercise these rights or to request deletion of your account and data, email{' '}
          <a className="text-primary hover:underline" href={`mailto:${SELLER_PROFILE.privacyEmail}`}>
            {SELLER_PROFILE.privacyEmail}
          </a>{' '}
          from your account address. We will respond within the period required by applicable law.
        </p>
      </LegalSection>

      <LegalSection title="9. Data Retention and Deletion">
        <p>
          Your account and the content stored in it remain until they are deleted. You can delete saved proposals, tracked applications and knowledge-base entries yourself from your account, and you can request deletion of your account and associated data by email (see section 8). Account deletion is handled manually on request; it is not an automatic or scheduled process. Backups kept by our hosting provider, and billing and tax records held by Paddle as Merchant of Record, may be retained for longer under their own policies and legal obligations. We have not set fixed retention periods; this is what currently happens to each category of data:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>Account data: <RetentionValue field="accountData" /></li>
          <li>Uploaded CVs and documents: <RetentionValue field="uploadedDocuments" /></li>
          <li>Job description and application data: <RetentionValue field="applicationData" /></li>
          <li>Billing and tax records: <RetentionValue field="billingRecords" /></li>
        </ul>
      </LegalSection>

      <LegalSection title="10. International Transfers">
        <p>
          Our providers may store or process data in the United States or other jurisdictions. Where required, we rely on appropriate safeguards such as Standard Contractual Clauses.
        </p>
      </LegalSection>

      <LegalSection title="11. Children">
        <p>
          Sovereign is not directed to children under 16. We do not knowingly collect personal data from children.
        </p>
      </LegalSection>

      <LegalSection title="12. Contact">
        <p>
          Privacy inquiries:{' '}
          <a className="text-primary hover:underline" href={`mailto:${SELLER_PROFILE.privacyEmail}`}>
            {SELLER_PROFILE.privacyEmail}
          </a>
          . General support:{' '}
          <Link to="/contact" className="text-primary hover:underline">Contact</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}

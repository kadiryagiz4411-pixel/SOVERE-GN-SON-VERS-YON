import { Link } from 'react-router-dom';
import { LegalPage, LegalSection, RetentionValue, SellerIdentityBlock } from '@/components/legal/LegalPage';
import { singlePassLabel } from '@/config/money';
import { PADDLE_PRIVACY_URL, PADDLE_TERMS_URL, SELLER_PROFILE } from '@/config/legal';

export default function PrivacyPolicyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <LegalSection title="1. Who We Are (Data Controller)">
        <p>
          {SELLER_PROFILE.legalName}, trading as {SELLER_PROFILE.brandName} ("we", "our", "us"). The service is operated by this individual seller, who is the controller of the personal data described in this policy. Sovereign is the trading name, not a registered company.
        </p>
        <SellerIdentityBlock />
        <p>
          Employer and agency customers (Enterprise / Agency plan) can upload documents about other people, for example candidates' CVs. For those documents the customer decides why and how they are used and is responsible for having a lawful basis and for informing the people concerned (Terms of Service, section 7). We process the documents only to produce the document report the customer asks for and keep them as described in section 9. A separate data processing agreement is not part of the service today. An Enterprise / Agency customer that needs one can request it through the Contact page in section 12 before uploading other people&apos;s documents; such an agreement applies only once both parties have signed it, and until then this policy and the Terms of Service are what applies. Individual users do not sign one.
        </p>
      </LegalSection>

      <LegalSection title="2. Information We Collect">
        <p>
          We collect information needed to provide CV and resume analysis, job description matching, and proposal drafting.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>Account data: email address, authentication identifiers, and profile settings.</li>
          <li>Uploaded resumes, CVs, and related career documents you choose to submit.</li>
          <li>Free CV to job match check: if you use the public checker, a file you choose is read in your browser and the extracted CV text, together with the job text or job URL you provide, is sent to our servers so the comparison can run. That free check does not save the CV to an account. We have not set a fixed schedule for deleting hosting or request logs.</li>
          <li>Job posting text, application drafts, and evaluation inputs you provide, plus the AI-generated results.</li>
          <li>Credit balances, plan and subscription status, and usage events needed to run the service.</li>
          <li>Optional Bring Your Own Key (BYOK): if you add your own OpenAI API key, it is sent to our servers with your AI requests and used only to make requests on your behalf. When you save a key in your account settings, it is stored in your user profile in our Supabase database. A key saved in the browser is also kept in that browser's local storage. You can remove it at any time.</li>
          <li>Billing identifiers (such as customer, transaction, and subscription IDs) received from Paddle for the {singlePassLabel()} and subscriptions. We do not receive or store your full card number.</li>
          <li>Basic usage and advertising-measurement data collected by Google tags (see section 7).</li>
        </ul>
      </LegalSection>

      <LegalSection title="3. How We Use AI Processing">
        <p>
          When you run an analysis or generate a CV, proposal, or cover letter, the relevant content (for example your CV text and the job description) is sent to our AI provider, <strong className="text-white">OpenAI</strong>, to produce the result. On the Enterprise / Agency plan, the text of each uploaded document and the job requirements entered by the customer are sent to OpenAI in the same way. We do not use any other third-party AI provider at this time. If you use BYOK, requests are made with your own OpenAI key and are also subject to OpenAI's terms and your own account settings.
        </p>
        <p>
          What is sent for the Enterprise / Agency document report. The text is read out of the file in your browser, and only that text is sent to OpenAI (up to the first 12,000 characters of a document, plus the job requirements and job description context you entered); the original file is not sent to OpenAI. The text is sent as it is: we do not remove names, email addresses, phone numbers or other details that the document contains, so anything the document says about a person can reach OpenAI. Requests use OpenAI&apos;s Chat Completions API (the gpt-4o and gpt-4o-mini models). We do not store the prompts we send; we store the resulting report, as described in section 9. OpenAI states that data sent to its API is not used to train its models unless the customer opts in, and that by default abuse-monitoring logs of API requests may be kept for up to 30 days; its{' '}
          <a className="text-primary hover:underline" href="https://developers.openai.com/api/docs/guides/your-data" target="_blank" rel="noopener noreferrer">data controls page</a>{' '}
          describes the details. We do not claim that any extra OpenAI retention control, such as Zero Data Retention, is enabled for our account.
        </p>
        <p>
          We do not sell, rent, or share candidate documents or document reports with data brokers. AI outputs are assistive and may contain errors; review them before use.
        </p>
        <p>
          Sovereign does not make decisions about you. If you upload your own CV, the scores and suggestions are estimates shown to you to improve your own application. If an employer or agency uploads documents with the Enterprise / Agency tools, Sovereign produces a document report (what the document states and where it mentions the job requirements entered by that user, with source excerpts). Sovereign does not score, rank, categorize or recommend the people in those documents and does not make decisions about them; the user decides what to do and is responsible for informing candidates and for having a lawful basis (see the Terms of Service, section 7). Reports created by earlier versions of the service are kept, but their earlier automated output is no longer shown as findings.
        </p>
      </LegalSection>

      <LegalSection title="4. Browser Extension">
        <p>
          The optional Chrome extension is click only: it reads the active tab when you press Analyze and does not continuously scrape or poll pages in the background. Content you analyze is sent to Sovereign for processing as described above. The extension stores settings, your session, and saved drafts in your browser's extension storage. While you are signed in it also asks Sovereign every few minutes for your plan and credit status; this request carries your session token, not page content. It never submits forms or applications for you.
        </p>
      </LegalSection>

      <LegalSection title="5. Service Providers and Third Parties">
        <ul className="list-disc pl-5 space-y-1">
          <li><strong className="text-white">Supabase</strong>: authentication, database, file storage (profile images, and the original CV files that Enterprise / Agency customers upload in the team workspace), and serverless functions.</li>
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
          To exercise these rights or to request deletion of your account and data, use the{' '}
          <Link to="/contact" className="text-primary hover:underline">Contact</Link> page
          from your account. We will respond within the period required by applicable law.
        </p>
      </LegalSection>

      <LegalSection title="9. Data Retention and Deletion">
        <p>
          Your account and the content stored in it remain until they are deleted. You can delete saved proposals, tracked applications and knowledge-base entries yourself from your account, and you can request deletion of your account and associated data through the Contact page (see section 8). Account deletion is handled manually on request; it is not an automatic or scheduled process. Backups kept by our hosting provider, and billing and tax records held by Paddle as Merchant of Record, may be retained for longer under their own policies and legal obligations. We have not set fixed retention periods; this is what currently happens to each category of data:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>Account data: <RetentionValue field="accountData" /></li>
          <li>Uploaded CVs and documents: <RetentionValue field="uploadedDocuments" /></li>
          <li>Free CV to job match check: the comparison is returned in the response and is not saved to an account. Hosting or request logs, if the hosting provider keeps them, follow that provider&apos;s schedule. We have not set a fixed deletion schedule.</li>
          <li>Job description and application data: <RetentionValue field="applicationData" /></li>
          <li>Billing and tax records: <RetentionValue field="billingRecords" /></li>
        </ul>
        <p>
          Deleting documents (Enterprise / Agency). An organization owner or HR manager can delete a document from the document list: the original file in private storage and the document report are removed together, and the action is refused for anyone else. The person who uploaded a single file containing several CVs can delete that whole batch, which also removes the extracted details of each person in it and the report links created for it. Copies held in backups of our hosting provider can remain until those backups expire under the provider&apos;s own schedule. If the original file cannot be removed, the report is not deleted and you are told so, so that nothing is left half-deleted without you knowing.
        </p>
        <p>
          Report links. A read-only report link opens the extracted details and reports of one batch for anyone who has the link, until its owner closes it (the Close link button next to the link, shown on the page where the link was created) or the batch is deleted; to close an older link, delete its batch or ask us to close it. Treat a link like the documents themselves and share it only with people who are allowed to see them. Retention periods for uploaded documents are not fixed by us: they are set by you (you delete when your own retention period ends); we have not defined an automatic expiry.
        </p>
      </LegalSection>

      <LegalSection title="10. International Transfers">
        <p>
          Our providers (Supabase, Vercel, OpenAI, Google and Paddle) may store or process data outside your country, including in the United States. The region each provider uses and the legal mechanism for each transfer (for example an adequacy decision or standard contractual clauses) depend on that provider&apos;s own terms and on our account settings, and we are still confirming them one by one. We therefore do not state that any particular mechanism covers a given transfer. If you need this for your own compliance, use the Contact page in section 12.
        </p>
      </LegalSection>

      <LegalSection title="11. Children">
        <p>
          Sovereign is not directed to children under 16. We do not knowingly collect personal data from children.
        </p>
      </LegalSection>

      <LegalSection title="12. Contact">
        <p>
          Privacy inquiries and general support:{' '}
          <a className="text-primary hover:underline" href={`mailto:${SELLER_PROFILE.supportEmail}`}>{SELLER_PROFILE.supportEmail}</a>
          {', '}
          {SELLER_PROFILE.supportPhone}, or the{' '}
          <Link to="/contact" className="text-primary hover:underline">Contact</Link> page.
        </p>
      </LegalSection>
    </LegalPage>
  );
}

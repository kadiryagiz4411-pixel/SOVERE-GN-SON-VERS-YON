import { LegalPage, LegalSection } from '@/components/legal/LegalPage';
import { Link } from 'react-router-dom';

const SUPPORT_EMAIL = 'support@sovereignapp.pro';
const LEGAL_EMAIL = 'legal@sovereignapp.pro';
const PRIVACY_EMAIL = 'privacy@sovereignapp.pro';

export default function ContactPage() {
  return (
    <LegalPage title="Contact">
      <LegalSection title="Support">
        <p>
          For billing, account access, refunds, or product help, email{' '}
          <a className="text-primary hover:underline" href={`mailto:${SUPPORT_EMAIL}`}>
            {SUPPORT_EMAIL}
          </a>
          . Include your account email and order ID when relevant.
        </p>
        <p>
          Review the{' '}
          <Link to="/refund" className="text-primary hover:underline">Refund Policy</Link>
          {' '}before requesting a refund.
        </p>
      </LegalSection>

      <LegalSection title="Legal">
        <p>
          Contract and terms questions:{' '}
          <a className="text-primary hover:underline" href={`mailto:${LEGAL_EMAIL}`}>
            {LEGAL_EMAIL}
          </a>
        </p>
      </LegalSection>

      <LegalSection title="Privacy">
        <p>
          Data access, correction, or deletion requests:{' '}
          <a className="text-primary hover:underline" href={`mailto:${PRIVACY_EMAIL}`}>
            {PRIVACY_EMAIL}
          </a>
        </p>
      </LegalSection>

      <LegalSection title="Response time">
        <p>
          We aim to reply within two business days. Urgent billing failures (charged with no credit) are prioritized.
        </p>
      </LegalSection>
    </LegalPage>
  );
}

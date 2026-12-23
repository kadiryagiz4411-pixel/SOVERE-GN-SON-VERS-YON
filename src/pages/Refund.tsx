import { Link } from 'react-router-dom';
import { LegalPage, LegalSection, SellerIdentityBlock } from '@/components/legal/LegalPage';
import { singlePassLabel, subscriptionPriceList } from '@/config/money';
import { MERCHANT_OF_RECORD_STATEMENT, PADDLE_BUYER_SUPPORT_URL, SELLER_PROFILE, SUPPORT_RESPONSIBILITY_STATEMENT } from '@/config/legal';

export default function RefundPolicyPage() {
  return (
    <LegalPage title="Refund Policy">
      <LegalSection title="1. Digital services and Paddle as Merchant of Record">
        <p>
          {SELLER_PROFILE.legalName}, trading as {SELLER_PROFILE.brandName}. Sovereign is the trading name, not a registered company.
        </p>
        <SellerIdentityBlock />
        <p>
          Sovereign sells digital services: AI-generated proposals, CV optimizations, workspace access, and related software features. Nothing physical is shipped.
        </p>
        <p>{MERCHANT_OF_RECORD_STATEMENT}</p>
        <p>{SUPPORT_RESPONSIBILITY_STATEMENT}</p>
        <p>
          Refunds are issued by Paddle to the original payment method. Your statutory consumer rights are not affected by this policy.
        </p>
      </LegalSection>

      <LegalSection title="2. 14-Day Money-Back Guarantee (Subscriptions)">
        <p>
          For monthly or annual subscription plans ({subscriptionPriceList()}), you can request a full refund within 14 days of the charge date if you are not satisfied. This applies to your first payment and to renewal payments you did not intend to make, provided you request the refund within 14 days of that charge.
        </p>
        <p>
          After the 14-day window, subscription charges are generally not refundable, except where required by law. You can still cancel at any time to stop future renewals.
        </p>
      </LegalSection>

      <LegalSection title={`3. ${singlePassLabel()}`}>
        <p>
          The {singlePassLabel()} is a one-time digital purchase that grants one pass credit, which covers a single AI generation. It is not a subscription and does not renew.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <strong className="text-white">Unused pass:</strong> if you have not used the pass credit, you can request a refund within 14 days of purchase.
          </li>
          <li>
            <strong className="text-white">Fulfillment problem:</strong> if you were charged but the pass credit did not appear on your account after signing in with the same email, contact us and we will fix it or refund you.
          </li>
          <li>
            <strong className="text-white">Used pass:</strong> once the pass credit has been used for a generation, the digital service has been delivered. We review these requests case by case and always honour refunds required by law.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="4. How to Request a Refund">
        <ol className="list-decimal pl-5 space-y-2">
          <li>
            Email{' '}
            <a className="text-primary hover:underline" href={`mailto:${SELLER_PROFILE.supportEmail}`}>{SELLER_PROFILE.supportEmail}</a>{' '}
            from your account address with your order ID (from your Paddle receipt email) and the reason for your request. You can also use our{' '}
            <Link to="/contact" className="text-primary hover:underline">Contact</Link> page.
          </li>
          <li>
            Alternatively, contact Paddle directly about your order or refund via the{' '}
            <a className="text-primary hover:underline" href={PADDLE_BUYER_SUPPORT_URL} target="_blank" rel="noopener noreferrer">
              Paddle buyer support page
            </a>{' '}
            or the link in your Paddle receipt email. Paddle provides customer service for orders and handles returns.
          </li>
          <li>Approved refunds are returned to the original payment method. Timing depends on your bank or card issuer.</li>
        </ol>
      </LegalSection>

      <LegalSection title="5. What Is Not Refundable">
        <ul className="list-disc pl-5 space-y-1">
          <li>Subscription charges requested more than 14 days after the charge, except where required by law.</li>
          <li>Used Single Pass credits, except where required by law or where fulfillment failed (see section 3).</li>
          <li>Accounts involved in abuse, fraud, or serious violations of the Terms of Service.</li>
          <li>Purchases made on third-party marketplaces, which set their own refund rules.</li>
        </ul>
      </LegalSection>

      <LegalSection title="6. Cancellations">
        <p>
          Cancel a subscription from the Billing page in your account (where available), from the subscription management link in your Paddle receipt email, or by emailing support before the renewal date. Cancellation stops future charges and you keep access until the end of the period already paid for. It does not automatically refund the current period unless you qualify under the 14-day guarantee above.
        </p>
      </LegalSection>

      <LegalSection title="7. Related policies">
        <p>
          See also our{' '}
          <Link to="/terms" className="text-primary hover:underline">Terms of Service</Link> and{' '}
          <Link to="/privacy" className="text-primary hover:underline">Privacy Policy</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}

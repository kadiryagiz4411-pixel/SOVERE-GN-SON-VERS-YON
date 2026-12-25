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
          Paddle's buyer refund policy is published at{' '}
          <a className="text-primary hover:underline" href="https://www.paddle.com/legal/refund-policy" target="_blank" rel="noopener noreferrer">
            paddle.com/legal/refund-policy
          </a>
          . If that policy, this page, or applicable law differ, the highest level of mandatory consumer rights applies. Nothing on this page limits rights that cannot be waived.
        </p>
      </LegalSection>

      <LegalSection title="2. What is refundable">
        <p>
          Unless applicable law requires a refund, transactions are not automatically refundable. Sovereign does not offer a voluntary worldwide 14-day money-back guarantee, and unused credits are not refundable in every situation.
        </p>
        <p>
          A refund can still be due when a mandatory statutory withdrawal or refund right applies, when the product is not as described, faulty, or not fit for purpose, or when Paddle approves a discretionary refund. An unused-credit rule does not override a mandatory consumer right.
        </p>
      </LegalSection>

      <LegalSection title="3. Statutory withdrawal rights">
        <p>
          Where local consumer law grants a withdrawal right, that right applies to qualifying transactions. Paddle states the following country rules. Ask Paddle if you are unsure whether your purchase qualifies.
        </p>
        <ul className="list-disc pl-5 space-y-2">
          <li>
            <strong className="text-white">Turkey and Israel.</strong> Consumers have a 14-day statutory right to withdraw from some digital content and service contracts and receive a full refund. The request must be made within 14 days of the transaction.
          </li>
          <li>
            <strong className="text-white">European Union, EEA, Switzerland and the United Kingdom.</strong> Consumers have a 14-day statutory right to withdraw from some digital content and service contracts. That right applies to one-off purchases and to the first payment under a subscription. It does not apply to later subscription payments, except that a UK consumer with an annual subscription has a new 14-day withdrawal period starting on the day the subscription renews for another year. The right does not apply to digital content that has started to be downloaded, streamed or otherwise used after the consumer gave express consent to waive the withdrawal right.
          </li>
          <li>
            <strong className="text-white">South Korea, Brazil, China and Canada.</strong> Paddle states a 7-day right to cancel qualifying digital content or service contracts after delivery, requested within 7 days of the transaction. Canada also provides the French version of Paddle's policy through Paddle.
          </li>
          <li>
            <strong className="text-white">Singapore.</strong> Paddle states a 5-day right to cancel qualifying digital content or services after delivery or first access, requested within 5 days of the transaction.
          </li>
        </ul>
        <p>
          These statutory periods are not a promise that every Sovereign purchase, in every country, can be refunded for 14 days.
        </p>
      </LegalSection>

      <LegalSection title="4. Discretionary refunds">
        <p>
          Paddle may, at its sole discretion, issue a refund if a request is submitted within 14 days of the transaction date. Submitting a request in that period does not guarantee a refund. Paddle reviews each request case by case and may consider the product, the reason, usage, and the applicable terms. Paddle may approve a full refund, a partial refund, or decline the request. A discretionary refund is voluntary and does not create a later obligation.
        </p>
      </LegalSection>

      <LegalSection title="5. Technical or product defects">
        <p>
          If a persistent technical issue or a material defect prevents you from accessing the features described, contact Sovereign first at{' '}
          <a className="text-primary hover:underline" href={`mailto:${SELLER_PROFILE.supportEmail}`}>{SELLER_PROFILE.supportEmail}</a>
          {' '}or on the <Link to="/contact" className="text-primary hover:underline">Contact</Link> page so we can try to resolve it. If the issue cannot be resolved, contact Paddle buyer support and include the details of the problem and any response from us. Where there is evidence of a material technical or product defect, Paddle will issue a refund in accordance with applicable consumer protection law.
        </p>
      </LegalSection>

      <LegalSection title={`6. ${singlePassLabel()}`}>
        <p>
          The {singlePassLabel()} is a one-time digital purchase of one pass credit for a single AI generation. It is not a subscription and does not renew. Subscription prices are {subscriptionPriceList()}.
        </p>
        <p>
          Refund eligibility for a one-time purchase follows the same statutory rights, defect rules, and Paddle discretionary review described above. A pass that has already been used is not refundable merely because it is unused, but mandatory consumer rights still apply. If you were charged and the pass credit did not appear after you signed in with the same email, contact us and we will restore the credit or ask Paddle to refund the charge.
        </p>
      </LegalSection>

      <LegalSection title="7. How to request a refund">
        <ol className="list-decimal pl-5 space-y-2">
          <li>
            Eligible refund requests should be sent to Paddle, the Merchant of Record. Visit{' '}
            <a className="text-primary hover:underline" href={PADDLE_BUYER_SUPPORT_URL} target="_blank" rel="noopener noreferrer">
              Paddle.net
            </a>
            {' '}and choose the refund or withdrawal option, or use the support link in your Paddle receipt. EU consumers may also use the withdrawal option in the Paddle customer portal during an eligible 14-day period.
          </li>
          <li>
            Sovereign support remains available for technical problems and customer assistance at{' '}
            <a className="text-primary hover:underline" href={`mailto:${SELLER_PROFILE.supportEmail}`}>{SELLER_PROFILE.supportEmail}</a>
            {' '}and {SELLER_PROFILE.supportPhone}. Include the order ID from your Paddle receipt.
          </li>
          <li>If a refund is approved, it is returned to the original payment method where possible. Paddle states that eligible refunds are processed within 14 days of approval, and that a statutory withdrawal refund is made within 14 days of the withdrawal request.</li>
        </ol>
      </LegalSection>

      <LegalSection title="8. Cancellation is separate from a refund">
        <p>
          You can cancel a subscription from the Billing page, from the subscription management link in your Paddle receipt, or through Paddle.net. Cancellation normally prevents future renewal and takes effect at the end of the billing period already paid for. You keep access until that period ends. Cancellation does not itself refund the current period.
        </p>
      </LegalSection>

      <LegalSection title="9. After an approved refund">
        <p>
          If you receive a refund in accordance with Paddle's refund policy, access to the relevant product may cease. This does not affect mandatory rights that applicable law does not allow to be waived.
        </p>
        <p>
          Refunds are not issued where there is evidence of fraud, refund abuse, or other manipulative behaviour.
        </p>
      </LegalSection>

      <LegalSection title="10. Related policies">
        <p>
          See also our{' '}
          <Link to="/terms" className="text-primary hover:underline">Terms of Service</Link> and{' '}
          <Link to="/privacy" className="text-primary hover:underline">Privacy Policy</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}

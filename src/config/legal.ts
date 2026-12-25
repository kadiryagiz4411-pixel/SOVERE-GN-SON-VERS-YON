/**
 * Seller / legal identity configuration used by the Terms, Privacy, Refund and
 * Contact pages.
 *
 * IMPORTANT: Do not invent values. Empty strings are rendered as a clearly
 * marked "owner input required" placeholder until the site owner supplies the
 * real, verifiable information (this is required for Paddle seller review).
 * The owner has asked that the private residential address not be published.
 * Do not replace it with an invented business address.
 */

export const SELLER_PROFILE = {
  /** Trading name shown to customers. The legal seller is the individual below. */
  brandName: 'Sovereign',
  /** Sovereign is sold by an individual. It is not a registered company. */
  sellerType: 'individual',
  /**
   * Full legal name of the individual seller, supplied by the owner.
   * Do not infer, abbreviate, or replace it with a Paddle account display name.
   */
  legalName: 'Kadir Yağız',
  /**
   * Public postal address. Left empty because the owner withdrew the private
   * residential address from publication. Do not invent a replacement.
   */
  businessAddress: '',
  /** Customer support telephone number already published on Sovereign. */
  supportPhone: '05510632744',
  /** Customer support hours, e.g. "Mon–Fri 09:00–17:00 (UTC+3)". Optional. */
  supportHours: '',
  /** Owner-confirmed support mailbox, used for support, legal and privacy requests. */
  contactEmail: 'supportsovereignapp@gmail.com',
  supportEmail: 'supportsovereignapp@gmail.com',
  legalEmail: 'supportsovereignapp@gmail.com',
  privacyEmail: 'supportsovereignapp@gmail.com',
} as const;

/**
 * Everything in SELLER_PROFILE is PUBLIC: it is rendered on the Terms, Privacy, Refund and Contact pages, the footer and the
 * prerendered pages. Nothing private may be added to it. The items below are what Paddle's seller verification asks for
 * privately; they belong in the Paddle dashboard only and must never be stored in this repository, in a `.env` file, in
 * documentation or in a test (tests/paddle-cli-compliance.test.mjs fails if a field with such a name appears here).
 */
export const SELLER_PRIVATE_VERIFICATION_ITEMS = [
  'government identity document',
  'date of birth',
  'tax or trader registration number',
  'bank account details',
  'proof of address',
] as const;

/**
 * What a public disclosure of an individual seller may need to show (to be confirmed by the owner's accountant / counsel
 * for the seller's country; this list is not a legal conclusion): the legal name and a working contact.
 * A public postal address is not published. If a jurisdiction or Paddle later requires one, the owner
 * must supply a non-residential address. Do not invent a postal code, tax number, company type, or trade-register number.
 */
export const SELLER_PUBLIC_DISCLOSURE_FIELDS = ['legalName', 'contactEmail', 'supportPhone'] as const;

/**
 * Owner-confirmed data-retention periods. Left empty on purpose: only the owner
 * can decide fixed periods. While a field is empty the Privacy Policy shows the
 * matching RETENTION_BEHAVIOR text instead (what the application really does today),
 * never an invented period.
 */
export const RETENTION_PROFILE = {
  accountData: '',
  uploadedDocuments: '',
  applicationData: '',
  billingRecords: '',
} as const;

/**
 * Verified description of what the application does today (no scheduled deletion job,
 * no account-deletion routine, no pg_cron retention task). Object storage holds two buckets:
 * "avatars" (profile pictures) and the private "organization-cvs" bucket, which the Enterprise / Agency
 * bulk upload writes to (src/services/b2bEvaluationEngine.ts uploadCV). Files leave it only through the
 * delete action of an organization owner or HR manager (src/services/b2b/documentDeletion.ts); nothing expires
 * them automatically and there is no scheduled job. Used as the public wording until the owner
 * sets fixed periods in RETENTION_PROFILE. Contains no numeric period on purpose.
 */
export const RETENTION_BEHAVIOR = {
  accountData:
    'kept for as long as your account exists. No automatic deletion schedule is configured; we delete the account and its data manually when you ask (see section 8).',
  uploadedDocuments:
    'on the individual plans, files you upload are processed to produce results and are not kept as files in object storage (only profile pictures are). Text extracted from a document and the results generated from it stay in your account records, for example saved analyses and CV drafts, until you delete them or ask us to delete your account. On the Enterprise / Agency plan the team workspace bulk upload does keep the original file: it is stored in a private storage bucket of your organization, with its document report in the database, and there is no automatic expiry. An organization owner or HR manager can delete a document, its original file and its report from the document list, and we delete them when you ask us to. Documents analyzed from a single multi-CV file keep the extracted details of each person (such as name, email, skills, work history and the first 2,000 characters of the source text) and the report until the person who uploaded the file deletes the whole batch from the batch results page (this also removes the report links created for that batch and the extracted details of every person in it) or you ask us to delete them. Earlier versions of the service also stored search vectors for uploaded documents; they are no longer created or read, but they stay in the database until we delete them on request.',
  applicationData:
    'job descriptions, proposals, tracked applications and knowledge-base entries are kept in your account until you delete them or ask us to delete your account. There is no automatic expiry.',
  billingRecords:
    'Paddle, as Merchant of Record, keeps transaction and tax records under its own policy and legal duties. We keep the Paddle customer, subscription and transaction identifiers and the billing events linked to your account while the account exists; they are not deleted automatically.',
} as const;

export const OWNER_INPUT_PREFIX = 'OWNER INPUT REQUIRED';

export function ownerInput(label: string): string {
  return `[${OWNER_INPUT_PREFIX}: ${label}]`;
}

/** Returns the configured value, or a clearly marked placeholder when empty. */
export function sellerValue(value: string, label: string): string {
  const trimmed = value.trim();
  return trimmed || ownerInput(label);
}

export function isPlaceholder(text: string): boolean {
  return text.startsWith(`[${OWNER_INPUT_PREFIX}`);
}

/** Exact Merchant of Record disclosure required by Paddle. */
export const MERCHANT_OF_RECORD_STATEMENT =
  'Our order process is conducted by our online reseller Paddle.com. Paddle.com is the Merchant of Record for all our orders. Paddle provides all customer service inquiries and handles returns.';

/**
 * Who answers what. The sentence above is Paddle's required wording and stays word for word. This one keeps it
 * from being read as "Paddle supports the whole product": Paddle answers for the order, the seller answers for the software.
 */
export const SUPPORT_RESPONSIBILITY_STATEMENT =
  'Paddle answers questions about payments, invoices, taxes and refunds for an order. The seller named on this page provides support for the Sovereign software itself: account access, how features work, bugs and technical problems.';

export const PADDLE_BUYER_SUPPORT_URL = 'https://paddle.net';
export const PADDLE_PRIVACY_URL = 'https://www.paddle.com/legal/privacy';
export const PADDLE_TERMS_URL = 'https://www.paddle.com/legal/checkout-buyer-terms';

export const LEGAL_LAST_UPDATED = 'December 2026';

/**
 * Identifies the wording of the Terms + Refund Policy checkout dialog. Sent with the
 * checkout request and validated by the server. Must equal CHECKOUT_CONSENT_VERSION in
 * server/_lib/checkoutRequest.ts (a regression test enforces this).
 */
export const CHECKOUT_CONSENT_VERSION = 'checkout-consent-2026-12-25';

/** Fields the owner still has to supply before the site is review-ready. */
export function missingOwnerInputs(): string[] {
  const missing: string[] = [];
  if (!SELLER_PROFILE.legalName.trim()) missing.push('legalName');
  if (!SELLER_PROFILE.supportPhone.trim()) missing.push('supportPhone');
  if (!SELLER_PROFILE.supportEmail.trim()) missing.push('supportEmail');
  // Retention periods are optional owner overrides: the public pages already state the
  // real behavior (RETENTION_BEHAVIOR) and never show a placeholder for them.
  return missing;
}

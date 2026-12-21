/**
 * Seller / legal identity configuration used by the Terms, Privacy, Refund and
 * Contact pages.
 *
 * IMPORTANT: Do not invent values. Empty strings are rendered as a clearly
 * marked "owner input required" placeholder until the site owner supplies the
 * real, verifiable information (this is required for Paddle seller review).
 */

export const SELLER_PROFILE = {
  /** Product / brand name shown to customers. */
  brandName: 'Sovereign',
  /** Sovereign is sold by an individual. It is not a registered company. */
  sellerType: 'individual',
  /**
   * Full legal name of the individual seller, exactly as it appears on their
   * government ID and in Paddle seller verification. Do not infer or abbreviate.
   */
  legalName: 'Kadir Yağız',
  /** Postal address of the individual seller (as verified with Paddle). */
  businessAddress: '',
  /** Customer support telephone number (with country code). */
  supportPhone: '05510632744',
  /** Customer support hours, e.g. "Mon–Fri 09:00–17:00 (UTC+3)". Optional. */
  supportHours: '',
  /** Owner-confirmed contact mailbox, used for support, legal and privacy requests. */
  contactEmail: 'kadiryagiz4411@gmail.com',
  supportEmail: 'kadiryagiz4411@gmail.com',
  legalEmail: 'kadiryagiz4411@gmail.com',
  privacyEmail: 'kadiryagiz4411@gmail.com',
} as const;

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
 * no account-deletion routine, no pg_cron retention task, and the only object-storage
 * bucket is "avatars" for profile pictures). Used as the public wording until the owner
 * sets fixed periods in RETENTION_PROFILE. Contains no numeric period on purpose.
 */
export const RETENTION_BEHAVIOR = {
  accountData:
    'kept for as long as your account exists. No automatic deletion schedule is configured; we delete the account and its data manually when you ask (see section 8).',
  uploadedDocuments:
    'files you upload are processed to produce results and are not kept as files in object storage (only profile pictures are). Text extracted from a document and the results generated from it stay in your account records, for example saved analyses and CV drafts, until you delete them or ask us to delete your account.',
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

export const PADDLE_BUYER_SUPPORT_URL = 'https://paddle.net';
export const PADDLE_PRIVACY_URL = 'https://www.paddle.com/legal/privacy';
export const PADDLE_TERMS_URL = 'https://www.paddle.com/legal/checkout-buyer-terms';

export const LEGAL_LAST_UPDATED = 'December 2026';

/**
 * Identifies the wording of the Terms + Refund Policy checkout dialog. Sent with the
 * checkout request and validated by the server. Must equal CHECKOUT_CONSENT_VERSION in
 * server/_lib/checkoutRequest.ts (a regression test enforces this).
 */
export const CHECKOUT_CONSENT_VERSION = 'checkout-consent-2026-12-20';

/** Fields the owner still has to supply before the site is review-ready. */
export function missingOwnerInputs(): string[] {
  const missing: string[] = [];
  if (!SELLER_PROFILE.legalName.trim()) missing.push('legalName');
  if (!SELLER_PROFILE.businessAddress.trim()) missing.push('businessAddress');
  if (!SELLER_PROFILE.supportPhone.trim()) missing.push('supportPhone');
  // Retention periods are optional owner overrides: the public pages already state the
  // real behavior (RETENTION_BEHAVIOR) and never show a placeholder for them.
  return missing;
}

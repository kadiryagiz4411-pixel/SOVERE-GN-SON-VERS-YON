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
 * Data-retention periods. Left empty on purpose: the owner must confirm the
 * actual periods before they are published.
 */
export const RETENTION_PROFILE = {
  accountData: '',
  uploadedDocuments: '',
  applicationData: '',
  billingRecords: '',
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
  for (const [key, value] of Object.entries(RETENTION_PROFILE)) {
    if (!value.trim()) missing.push(`retention.${key}`);
  }
  return missing;
}

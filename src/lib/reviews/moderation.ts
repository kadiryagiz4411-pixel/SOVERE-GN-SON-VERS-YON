/**
 * Fair, transparent, auditable review moderation and support response utilities.
 *
 * Policy invariants:
 * - Legitimate negative criticism (including 1-star or 2-star ratings) is NEVER
 *   classified as abuse or suppressed solely because of low rating or dissatisfaction.
 * - Only concrete policy violations (spam links, PII exposure, threats/harassment,
 *   hate speech, gibberish/bot repetition) are flagged for proportionate review.
 * - Support templates never promise refunds or outcomes outside Sovereign's Refund Policy
 *   and Paddle's Merchant of Record rules.
 */

export type ModerationCategory =
  | 'legitimate_positive'
  | 'legitimate_criticism'
  | 'policy_violation_spam'
  | 'policy_violation_pii'
  | 'policy_violation_abuse'
  | 'needs_human_review';

export type ModerationReasonCode =
  | 'spam_links'
  | 'pii_exposure'
  | 'harassment_or_threat'
  | 'duplicate_or_gibberish'
  | 'impersonation_or_fraud';

export interface ModerationAssessment {
  category: ModerationCategory;
  /** True only when clear policy violations require blocking or human hold. Never true solely for low ratings. */
  requiresHold: boolean;
  /** Non-empty only when concrete policy signals are detected. */
  flags: ModerationReasonCode[];
  /** Human-readable explanation for audit logs and admin moderators. */
  summary: string;
}

const URL_RE = /(?:https?:\/\/|www\.|[a-z0-9-]+\.(?:com|net|org|io|xyz|ru|cn|tk|top|click|shop)\/)/i;
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_RE = /(?:\+?\d[\d\s\-()]{8,}\d)/;
const CARD_RE = /\b(?:\d[ -]*?){13,19}\b/;
const THREAT_OR_HATE_RE = /\b(?:kill\s+you|i\s+will\s+destroy\s+you|doxx|swat\s+you|death\s+threat)\b/i;
const REPEATED_CHAR_RE = /(.)\1{9,}/;

/**
 * Evaluates a review submission strictly for safety/spam policy violations.
 * Negative sentiment or low star ratings NEVER trigger `requiresHold`.
 */
export function assessReviewSubmission(input: {
  rating: number;
  content: string;
  name?: string;
}): ModerationAssessment {
  const content = String(input.content || '').trim();
  const rating = Number(input.rating) || 0;
  const flags: ModerationReasonCode[] = [];

  if (URL_RE.test(content)) {
    flags.push('spam_links');
  }
  if (EMAIL_RE.test(content) || CARD_RE.test(content) || PHONE_RE.test(content)) {
    flags.push('pii_exposure');
  }
  if (THREAT_OR_HATE_RE.test(content)) {
    flags.push('harassment_or_threat');
  }
  if (REPEATED_CHAR_RE.test(content) || isMostlyRepeatedWords(content)) {
    flags.push('duplicate_or_gibberish');
  }

  if (flags.includes('harassment_or_threat')) {
    return {
      category: 'policy_violation_abuse',
      requiresHold: true,
      flags,
      summary: 'Flagged for potential threat or harassment. Hold for manual admin review; do not delete without audit.',
    };
  }
  if (flags.includes('pii_exposure')) {
    return {
      category: 'policy_violation_pii',
      requiresHold: true,
      flags,
      summary: 'Contains email, phone, or card-like numbers. Protect personal data before publishing.',
    };
  }
  if (flags.includes('spam_links') || flags.includes('duplicate_or_gibberish')) {
    return {
      category: 'policy_violation_spam',
      requiresHold: true,
      flags,
      summary: 'Flagged for external links or repetitive spam pattern. Verify manually before decision.',
    };
  }

  if (rating > 0 && rating <= 3) {
    return {
      category: 'legitimate_criticism',
      requiresHold: false,
      flags: [],
      summary: 'Legitimate critical feedback with no policy violations. Eligible for fair publication.',
    };
  }

  return {
    category: 'legitimate_positive',
    requiresHold: false,
    flags: [],
    summary: 'No safety or spam violations detected. Eligible for publication.',
  };
}

function isMostlyRepeatedWords(text: string): boolean {
  const words = text.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  if (words.length < 8) return false;
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) || 0) + 1);
  const max = Math.max(...counts.values());
  return max / words.length >= 0.7;
}

export interface SupportTemplate {
  id:
    | 'billing_problem'
    | 'unexpected_ai_result'
    | 'credit_discrepancy'
    | 'account_access'
    | 'feature_request'
    | 'refund_request'
    | 'general_dissatisfaction';
  title: string;
  subject: string;
  body: string;
}

/**
 * Policy-accurate support response templates. Never guarantee outcomes or refunds
 * outside Sovereign's Refund Policy and Paddle's Merchant of Record terms.
 */
export const SUPPORT_RESPONSE_TEMPLATES: readonly SupportTemplate[] = [
  {
    id: 'billing_problem',
    title: 'Billing Problem',
    subject: 'Re: Your Sovereign billing inquiry',
    body:
      'Thank you for reaching out. Orders for Sovereign are processed by Paddle.com (our Merchant of Record). ' +
      'Please share your account email and Paddle transaction ID (txn_...) from your receipt so we can verify the webhook and entitlement status on our side and resolve any sync delay.',
  },
  {
    id: 'unexpected_ai_result',
    title: 'Unexpected AI Result',
    subject: 'Re: Feedback on Sovereign AI output',
    body:
      'Thank you for flagging this result. Sovereign drafts and analyses depend on the job text and profile details provided and are intended as drafts for your review. ' +
      'If you let us know which tool you used (without sharing sensitive third-party data), we will review the prompt behavior to improve clarity and accuracy.',
  },
  {
    id: 'credit_discrepancy',
    title: 'Credit Discrepancy',
    subject: 'Re: Checking your Sovereign credit balance',
    body:
      'Thank you for contacting us. Each proposal, cover letter, or CV generation uses 20 credits after your account free allowance, and failed generations are automatically refunded by our credit ledger. ' +
      'Please share your account email and the approximate time of the action so we can audit the ledger entry for you.',
  },
  {
    id: 'account_access',
    title: 'Account Access',
    subject: 'Re: Help signing in to Sovereign',
    body:
      'Thank you for reaching out. Please check whether your signup email was confirmed (including your spam folder) and try the password reset link at https://sovereignapp.pro/auth?mode=forgot-password. ' +
      'If you still cannot sign in, reply with the email address on your account and the exact error message you see.',
  },
  {
    id: 'feature_request',
    title: 'Feature Request',
    subject: 'Re: Your Sovereign product suggestion',
    body:
      'Thank you for sharing this idea. We log all customer suggestions and prioritize improvements that make job analysis, proposal drafting, and CV optimization clearer and faster. ' +
      'We cannot promise a specific release date, but your feedback is recorded for product planning.',
  },
  {
    id: 'refund_request',
    title: 'Refund Request',
    subject: 'Re: Your Sovereign refund inquiry',
    body:
      'Thank you for contacting us. Sovereign provides digital services and orders are processed by Paddle.com as Merchant of Record. ' +
      'Refund eligibility is governed by our Refund Policy (https://sovereignapp.pro/refund) and applicable mandatory consumer rights. ' +
      'You can request a review directly via your Paddle receipt or https://paddle.net, and we can help verify your order details if needed.',
  },
  {
    id: 'general_dissatisfaction',
    title: 'General Dissatisfaction',
    subject: 'Re: Thank you for your candid feedback on Sovereign',
    body:
      'Thank you for taking the time to tell us what did not meet your expectations. We take critical feedback seriously and use it directly to fix friction in the product. ' +
      'If you are willing to share which step felt unclear or unhelpful, we will investigate and follow up with concrete next steps.',
  },
] as const;

export const REVIEW_MODERATION_POLICY_SUMMARY =
  'All genuine customer reviews — positive or critical — are published after a spam and safety check. ' +
  'Reviews are never hidden, edited, or rejected because of a low rating or honest criticism.';

/**
 * Optional contact-detail redaction for Agency document text.
 *
 * Disabled in the live analysis path. Original stored files are never changed.
 * Names are not redacted: removing them would damage evidence traceability and
 * false-positive name detection cannot be guaranteed.
 */

export interface RedactionResult {
  text: string;
  redactedEmails: number;
  redactedPhones: number;
  changed: boolean;
}

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_RE = /(?<!\w)(?:\+?\d[\d\s().-]{7,}\d)(?!\w)/g;

export function redactContactDetails(documentText: string): RedactionResult {
  const original = String(documentText || '');
  let redactedEmails = 0;
  let redactedPhones = 0;
  const withoutEmails = original.replace(EMAIL_RE, () => {
    redactedEmails += 1;
    return '[redacted-email]';
  });
  const text = withoutEmails.replace(PHONE_RE, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) return match;
    redactedPhones += 1;
    return '[redacted-phone]';
  });
  return {
    text,
    redactedEmails,
    redactedPhones,
    changed: text !== original,
  };
}

/** Live Agency analysis currently sends document text as-is. */
export const AGENCY_CONTACT_REDACTION_ENABLED = false;

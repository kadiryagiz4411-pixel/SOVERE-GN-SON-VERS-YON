/**
 * Public support destination. Checkout, pricing, billing and support UI must use this
 * module instead of printing a mailbox. A verified official address can be added later
 * by setting PUBLIC_SUPPORT_EMAIL; until then the working destination is the Contact page.
 */

export const SUPPORT_CONTACT_PATH = '/contact';

/** Leave empty until a verified official support mailbox exists. Never invent an address. */
export const PUBLIC_SUPPORT_EMAIL = '';

export const CHECKOUT_UNAVAILABLE_HEADING = 'Card payments are temporarily unavailable.';

export const CHECKOUT_UNAVAILABLE_DESCRIPTION =
  'Sovereign is completing its payment provider approval process. You can continue exploring our plans. Online card payments will become available once approval is complete.';

export const CHECKOUT_UNAVAILABLE_MESSAGE =
  `${CHECKOUT_UNAVAILABLE_HEADING} ${CHECKOUT_UNAVAILABLE_DESCRIPTION}`;

export function publicSupportEmail(): string {
  return PUBLIC_SUPPORT_EMAIL.trim();
}

export function supportContactHref(): string {
  const email = publicSupportEmail();
  return email ? `mailto:${email}` : SUPPORT_CONTACT_PATH;
}

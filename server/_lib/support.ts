/**
 * Customer-facing support destination used in API error messages.
 * Do not put a personal mailbox in checkout or billing error text.
 * A verified official address can be added later in one place.
 */
export const SUPPORT_CONTACT_PATH = '/contact';

export const CHECKOUT_UNAVAILABLE_HEADING = 'Card payments are temporarily unavailable.';

export const CHECKOUT_UNAVAILABLE_DESCRIPTION =
  'Sovereign is completing its payment provider approval process. You can continue exploring our plans. Online card payments will become available once approval is complete.';

export const CHECKOUT_UNAVAILABLE_MESSAGE =
  `${CHECKOUT_UNAVAILABLE_HEADING} ${CHECKOUT_UNAVAILABLE_DESCRIPTION}`;

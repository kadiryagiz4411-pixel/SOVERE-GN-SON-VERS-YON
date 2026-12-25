/**
 * Lifecycle email templates. Delivery is a separate boundary.
 * Templates never include CV text, document excerpts or account secrets.
 */

export const LIFECYCLE_TEMPLATES = [
  'welcome',
  'first_use_guidance',
  'incomplete_onboarding',
  'analysis_completed',
  'product_update',
  'subscription_confirmation',
  'payment_failure',
  'subscription_cancellation',
  'invite_activity',
  'inactive_reengagement',
] as const;

export type LifecycleTemplate = (typeof LIFECYCLE_TEMPLATES)[number];

const TEMPLATE_SET = new Set<string>(LIFECYCLE_TEMPLATES);

export function isLifecycleTemplate(value: string): value is LifecycleTemplate {
  return TEMPLATE_SET.has(value);
}

function safeName(value: unknown): string {
  const name = String(value ?? '').replace(/[<>&\r\n]/g, '').trim().slice(0, 40);
  return name || 'there';
}

export function renderLifecycleEmail(template: LifecycleTemplate, vars: { firstName?: unknown } = {}): { subject: string; text: string; html: string } {
  const name = safeName(vars.firstName);
  const site = 'https://sovereignapp.pro';
  const copy: Record<LifecycleTemplate, { subject: string; text: string }> = {
    welcome: {
      subject: 'Welcome to Sovereign',
      text: `Hello ${name},\n\nYour Sovereign account is ready. You can compare a job brief with your own draft, build a CV, or open the dashboard.\n\n${site}/tools\n\nYou can unsubscribe from product emails in your account settings when that control is available. Essential account messages may still be sent.`,
    },
    first_use_guidance: {
      subject: 'A first document check in Sovereign',
      text: `Hello ${name},\n\nIf you have not run a document check yet, the free match checker compares your own text with a job brief. It is an advisory comparison, not a hiring prediction.\n\n${site}/fit-score`,
    },
    incomplete_onboarding: {
      subject: 'Your Sovereign setup is unfinished',
      text: `Hello ${name},\n\nYou can finish the short setup questions, or skip them and open the dashboard.\n\n${site}/onboarding`,
    },
    analysis_completed: {
      subject: 'Your Sovereign document comparison is ready',
      text: `Hello ${name},\n\nA document comparison you started is ready in your account. This email does not include the document text.\n\n${site}/dashboard`,
    },
    product_update: {
      subject: 'Sovereign product note',
      text: `Hello ${name},\n\nThere is a product update in your Sovereign account. Open the dashboard to review it.\n\n${site}/dashboard`,
    },
    subscription_confirmation: {
      subject: 'Your Sovereign subscription',
      text: `Hello ${name},\n\nYour subscription status was updated. Plan details and cancellation are available in billing settings.\n\n${site}/settings/billing`,
    },
    payment_failure: {
      subject: 'Sovereign payment needs attention',
      text: `Hello ${name},\n\nA subscription payment did not complete. You can review billing from your account. This message does not cancel your access by itself.\n\n${site}/settings/billing`,
    },
    subscription_cancellation: {
      subject: 'Your Sovereign subscription cancellation',
      text: `Hello ${name},\n\nA cancellation was recorded for your subscription. Access follows the billing period already described in the Refund Policy.\n\n${site}/refund`,
    },
    invite_activity: {
      subject: 'Sovereign invite activity',
      text: `Hello ${name},\n\nSomeone created an account after opening your invite link. Invite rewards are not active.\n\n${site}/invite`,
    },
    inactive_reengagement: {
      subject: 'Your Sovereign workspace',
      text: `Hello ${name},\n\nYour Sovereign workspace is still available. You can run a document comparison or continue a draft when you want to.\n\n${site}/dashboard`,
    },
  };
  const rendered = copy[template];
  const htmlBody = rendered.text
    .split('\n')
    .map((line) => `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
    .join('');
  return {
    ...rendered,
    html: `<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;padding:24px;background:#1a1a1a;color:#f5f5f5;border-radius:12px"><p style="color:#d4a537;font-weight:700">Sovereign</p>${htmlBody}</div>`,
  };
}

export type EmailDeliveryOutcome = 'disabled' | 'not_configured' | 'suppressed_duplicate' | 'queued_unsent';

export function lifecycleDeliveryDecision(input: {
  flagEnabled: boolean;
  providerConfigured: boolean;
  duplicate: boolean;
  unsubscribed: boolean;
}): EmailDeliveryOutcome {
  if (!input.flagEnabled || input.unsubscribed) return 'disabled';
  if (input.duplicate) return 'suppressed_duplicate';
  if (!input.providerConfigured) return 'not_configured';
  // The flag is the owner switch. The queue handler sends only after this decision and a validated recipient.
  return 'queued_unsent';
}

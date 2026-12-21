/**
 * Pure rules for the Credit History screen. No imports, so the tests can run them directly.
 *
 * Source of truth: the spendable balance is the profile row (read by the server-authorised session); the history is the
 * append-only `credit_transactions` ledger. Nothing here invents a number: every total is a sum of ledger rows that were
 * really loaded, and a total that cannot be proven complete says so.
 *
 * Units. A ledger row belongs to one counter:
 *   credits         the monthly credit balance (what "Current balance" shows)
 *   pass            Single Pass credits (one pass covers one action)
 *   free_proposal / free_cv   the per-account free allowance
 * Added/spent totals count `credits` rows only, so a pass or a free allowance never inflates the credit totals.
 */

export type LedgerUnit = 'credits' | 'pass' | 'free_proposal' | 'free_cv';

export interface LedgerItem {
  id: string;
  amount: number;
  balance_after: number | null;
  created_at: string;
  transaction_type: string;
  description: string | null;
  reference_type: string | null;
  /** Counter the row belongs to. Absent on rows written before the unit column existed: those are credits. */
  unit?: string | null;
}

export type LedgerKind =
  | 'signup'
  | 'subscription'
  | 'purchase'
  | 'referral'
  | 'usage'
  | 'refund'
  | 'adjustment'
  | 'unattributed'
  | 'other';

export type HistoryLanguage = 'tr' | 'en';

export function ledgerUnit(item: Pick<LedgerItem, 'unit'>): LedgerUnit {
  const unit = String(item.unit ?? 'credits').toLowerCase();
  return unit === 'pass' || unit === 'free_proposal' || unit === 'free_cv' ? unit : 'credits';
}

/** What happened, from the stored transaction type (and reference when the type is generic). */
export function classifyTransaction(item: Pick<LedgerItem, 'transaction_type' | 'reference_type' | 'amount'>): LedgerKind {
  const type = String(item.transaction_type ?? '').toLowerCase();
  if (type === 'signup_bonus' || type === 'welcome_bonus') return 'signup';
  if (type === 'monthly_grant' || type === 'subscription_grant' || type === 'renewal_grant' || type === 'plan_grant') return 'subscription';
  if (type === 'single_pass_purchase' || type === 'purchase' || type === 'pass_purchase' || type === 'purchase_restore') return 'purchase';
  if (type === 'referral_bonus' || type === 'referral') return 'referral';
  if (type === 'ai_spend' || type === 'usage' || type === 'debit' || type === 'consume') return 'usage';
  if (type === 'ai_refund' || type === 'purchase_refund' || type === 'refund') return 'refund';
  if (type === 'admin_adjustment' || type === 'adjustment' || type === 'bonus' || type === 'promo_grant') return 'adjustment';
  // A balance that moved without a named cause (written by the ledger trigger, never invented by the screen).
  if (type === 'balance_change') return 'unattributed';
  return 'other';
}

const UNIT_TEXT: Record<HistoryLanguage, Record<LedgerUnit, string>> = {
  en: { credits: 'credits', pass: 'Single Pass', free_proposal: 'free proposal', free_cv: 'free CV' },
  tr: { credits: 'kredi', pass: 'Tek Seferlik Geçiş', free_proposal: 'ücretsiz teklif', free_cv: 'ücretsiz CV' },
};

const KIND_TEXT: Record<HistoryLanguage, Record<LedgerKind, string>> = {
  en: {
    signup: 'Welcome bonus',
    subscription: 'Plan credits',
    purchase: 'Purchase',
    referral: 'Referral bonus',
    usage: 'AI action',
    refund: 'Refund',
    adjustment: 'Adjustment',
    unattributed: 'Balance change (reason not recorded)',
    other: 'Credit change',
  },
  tr: {
    signup: 'Hoş geldin bonusu',
    subscription: 'Plan kredisi',
    purchase: 'Satın alma',
    referral: 'Davet bonusu',
    usage: 'Yapay zekâ işlemi',
    refund: 'İade',
    adjustment: 'Düzeltme',
    unattributed: 'Bakiye değişikliği (neden kaydedilmedi)',
    other: 'Kredi hareketi',
  },
};

export function kindLabel(kind: LedgerKind, language: HistoryLanguage): string {
  return KIND_TEXT[language][kind];
}

export function unitLabel(unit: LedgerUnit, language: HistoryLanguage): string {
  return UNIT_TEXT[language][unit];
}

/** Short, customer-facing reason. Free text in `description` is shown as detail, never as the title. */
export function transactionTitle(item: LedgerItem, language: HistoryLanguage): string {
  return kindLabel(classifyTransaction(item), language);
}

/** "+100 credits" / "-20 credits" / "+1 Single Pass". The sign always comes from the stored amount. */
export function formatDelta(item: Pick<LedgerItem, 'amount' | 'unit'>, language: HistoryLanguage): string {
  const amount = Number(item.amount) || 0;
  const sign = amount > 0 ? '+' : amount < 0 ? '-' : '';
  return `${sign}${Math.abs(amount).toLocaleString(language === 'tr' ? 'tr-TR' : 'en-US')} ${unitLabel(ledgerUnit(item), language)}`;
}

export interface PeriodTotals {
  added: number;
  spent: number;
}

export interface LedgerSummary {
  /** Calendar month of `now` (UTC), credits rows only. */
  month: PeriodTotals;
  /** Every loaded row, credits only. Exact only when `lifetimeComplete`. */
  lifetime: PeriodTotals;
  /** False when the loaded rows may be only the newest part of the ledger. */
  lifetimeComplete: boolean;
  /** Sum of signed credits rows. Equals the balance when the ledger explains the whole balance. */
  netCredits: number;
}

function inUtcMonth(iso: string, now: Date): boolean {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return false;
  return t.getUTCFullYear() === now.getUTCFullYear() && t.getUTCMonth() === now.getUTCMonth();
}

/**
 * Totals from the rows that were loaded. `limit` is the row limit of the query: when the query returned exactly that many
 * rows there may be more, so the lifetime totals are reported as incomplete instead of being presented as exact.
 */
export function summarizeLedger(items: readonly LedgerItem[], opts: { now?: Date; limit?: number } = {}): LedgerSummary {
  const now = opts.now ?? new Date();
  const month: PeriodTotals = { added: 0, spent: 0 };
  const lifetime: PeriodTotals = { added: 0, spent: 0 };
  let net = 0;
  for (const item of items) {
    if (ledgerUnit(item) !== 'credits') continue;
    const amount = Number(item.amount);
    if (!Number.isFinite(amount) || amount === 0) continue;
    net += amount;
    const bucket = amount > 0 ? 'added' : 'spent';
    lifetime[bucket] += Math.abs(amount);
    if (inUtcMonth(item.created_at, now)) month[bucket] += Math.abs(amount);
  }
  const lifetimeComplete = opts.limit === undefined ? true : items.length < opts.limit;
  return { month, lifetime, lifetimeComplete, netCredits: net };
}

export type Reconciliation =
  | { status: 'match' }
  | { status: 'unknown' }
  /** The ledger does not explain the whole balance (older balance changes were never recorded). `difference` = balance - ledger. */
  | { status: 'gap'; difference: number };

/** Compares the stored balance with the ledger. Only a complete ledger can prove anything. */
export function reconcileLedger(balance: number | null | undefined, summary: LedgerSummary): Reconciliation {
  if (balance === null || balance === undefined || !Number.isFinite(Number(balance))) return { status: 'unknown' };
  if (!summary.lifetimeComplete) return { status: 'unknown' };
  const difference = Math.floor(Number(balance)) - summary.netCredits;
  return difference === 0 ? { status: 'match' } : { status: 'gap', difference };
}

/** Newest first, credits-row balance after, only when the stored value is a real number. */
export function balanceAfterOf(item: Pick<LedgerItem, 'balance_after'>): number | null {
  const n = Number(item.balance_after);
  return item.balance_after === null || item.balance_after === undefined || !Number.isFinite(n) ? null : n;
}

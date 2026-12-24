import { Link } from 'react-router-dom';
import { ArrowDownRight, ArrowUpRight, Coins, History, ReceiptText } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { COST_PER_ACTION } from '@/lib/credits';
import { useLanguage } from '@/i18n/LanguageContext';
import type { CreditMeter } from '@/lib/dashboardEntitlements';
import {
  balanceAfterOf,
  classifyTransaction,
  formatDelta,
  ledgerUnit,
  reconcileLedger,
  summarizeLedger,
  transactionTitle,
  unitLabel,
  type HistoryLanguage,
  type LedgerItem,
} from '@/lib/creditHistory';

export type CreditActivityItem = LedgerItem;
export type CreditHistoryStatus = 'loading' | 'ready' | 'error';

/** How many recent rows the list shows. */
const VISIBLE_ROWS = 20;

interface CreditActivityPanelProps {
  /** The balance state, from the profile row (see resolveCreditMeter). */
  meter: CreditMeter;
  status: CreditHistoryStatus;
  items: CreditActivityItem[];
  /** Row limit of the query. Exactly this many rows means the ledger may be longer than what was loaded. */
  rowLimit: number;
  guestProposalAvailable?: boolean;
  onRetry: () => void;
}

const COPY = {
  en: {
    title: 'Credit history',
    description: 'Every balance change, from the credit ledger.',
    balance: 'Current balance',
    credits: 'credits',
    loading: 'Loading…',
    unavailable: 'Balance could not be read',
    owner: 'Owner entitlement',
    ownerNote: 'Not charged. This is not a credit balance.',
    legacy: 'Legacy lifetime plan',
    legacyNote: 'Stored as an old marker, not a credit count.',
    thisMonth: 'This month',
    allTime: 'All recorded activity',
    added: 'Added',
    spent: 'Spent',
    atLeast: 'at least (older rows not loaded)',
    recent: 'Recent activity',
    empty: 'No credit activity has been recorded yet.',
    error: 'The history could not be loaded.',
    retry: 'Retry',
    balanceAfter: 'Balance after',
    gap: (n: number) => `The stored balance is ${Math.abs(n).toLocaleString('en-US')} credits ${n > 0 ? 'higher' : 'lower'} than the recorded history explains. Changes made before detailed history was kept are not itemised. Nothing was added or removed to hide this.`,
    costNote: `A proposal or CV costs ${COST_PER_ACTION} credits. The server checks the balance before any work starts, and a failed action is refunded and listed here.`,
    buy: 'See plans and credit options',
    out: 'You do not have enough credits for another action.',
    guestOut: 'Guest mode still includes one free proposal. Sign in to keep a credit balance.',
  },
  tr: {
    title: 'Kredi geçmişi',
    description: 'Kredi defterindeki her bakiye değişikliği.',
    balance: 'Mevcut bakiye',
    credits: 'kredi',
    loading: 'Yükleniyor…',
    unavailable: 'Bakiye okunamadı',
    owner: 'Yönetici yetkisi',
    ownerNote: 'Ücretlendirilmez. Bu bir kredi bakiyesi değildir.',
    legacy: 'Eski ömür boyu plan',
    legacyNote: 'Eski bir işaret olarak saklanır, kredi sayısı değildir.',
    thisMonth: 'Bu ay',
    allTime: 'Kayıtlı tüm hareketler',
    added: 'Eklenen',
    spent: 'Harcanan',
    atLeast: 'en az (eski kayıtlar yüklenmedi)',
    recent: 'Son hareketler',
    empty: 'Henüz kayıtlı bir kredi hareketi yok.',
    error: 'Geçmiş yüklenemedi.',
    retry: 'Yeniden dene',
    balanceAfter: 'İşlem sonrası bakiye',
    gap: (n: number) => `Kayıtlı bakiye, geçmişin açıkladığından ${Math.abs(n).toLocaleString('tr-TR')} kredi ${n > 0 ? 'fazla' : 'az'}. Ayrıntılı geçmiş tutulmadan önceki değişiklikler tek tek listelenmez. Bunu gizlemek için hiçbir kredi eklenmedi veya silinmedi.`,
    costNote: `Bir teklif veya CV ${COST_PER_ACTION} krediye mal olur. Sunucu, işe başlamadan önce bakiyeyi kontrol eder; başarısız bir işlem iade edilir ve burada görünür.`,
    buy: 'Planları ve kredi seçeneklerini gör',
    out: 'Bir sonraki işlem için yeterli krediniz yok.',
    guestOut: 'Misafir modunda hâlâ bir ücretsiz teklif var. Kredi bakiyesi için giriş yapın.',
  },
} as const;

function formatDate(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export const CreditActivityPanel = ({ meter, status, items, rowLimit, guestProposalAvailable = false, onRetry }: CreditActivityPanelProps) => {
  const { language } = useLanguage();
  const lang: HistoryLanguage = language === 'tr' ? 'tr' : 'en';
  const t = COPY[lang];
  const numberLocale = lang === 'tr' ? 'tr-TR' : 'en-US';
  const nf = new Intl.NumberFormat(numberLocale);

  const balance = meter.kind === 'limited' ? meter.balance : null;
  const summary = summarizeLedger(items, { limit: rowLimit });
  const reconciliation = status === 'ready' ? reconcileLedger(balance, summary) : ({ status: 'unknown' } as const);
  const visible = items.slice(0, VISIBLE_ROWS);

  return (
    <Card className="rounded-3xl border-border bg-card/95" data-testid="credit-history">
      <CardHeader className="pb-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle className="text-xl text-foreground">{t.title}</CardTitle>
            <CardDescription className="mt-1">{t.description}</CardDescription>
          </div>
          <div className="rounded-2xl border border-primary/20 bg-primary/10 p-3 text-primary">
            <History className="h-5 w-5" />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-border bg-background/60 p-4" data-testid="credit-history-balance">
            <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{t.balance}</p>
            {meter.kind === 'loading' && <div className="mt-3 h-7 w-20 animate-pulse rounded bg-muted" aria-label={t.loading} />}
            {meter.kind === 'unavailable' && <p className="mt-3 text-sm text-muted-foreground">{t.unavailable}</p>}
            {meter.kind === 'owner' && (
              <>
                <p className="mt-3 text-lg font-bold text-foreground">{t.owner}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">{t.ownerNote}</p>
              </>
            )}
            {meter.kind === 'legacy_marker' && (
              <>
                <p className="mt-3 text-lg font-bold text-foreground">{t.legacy}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">{t.legacyNote}</p>
              </>
            )}
            {meter.kind === 'limited' && (
              <>
                <div className="mt-3 flex items-center gap-2 text-foreground">
                  <Coins className="h-4 w-4 text-primary" />
                  <span className="text-2xl font-bold tabular-nums">{nf.format(meter.balance)}</span>
                  <span className="text-xs text-muted-foreground">{t.credits}</span>
                </div>
                {meter.percent !== null && meter.limit !== null && (
                  <>
                    <p className="mt-1 text-[11px] text-muted-foreground">{meter.percent}% / {nf.format(meter.limit)}</p>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full transition-all ${meter.level === 'empty' ? 'bg-destructive' : meter.level === 'low' ? 'bg-amber-500' : 'bg-primary'}`}
                        style={{ width: `${meter.percent}%` }}
                      />
                    </div>
                  </>
                )}
              </>
            )}
          </div>

          <div className="rounded-2xl border border-border bg-background/60 p-4" data-testid="credit-history-added">
            <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{t.added} · {t.thisMonth}</p>
            <div className="mt-3 flex items-center gap-2 text-foreground">
              <ArrowUpRight className="h-4 w-4 text-primary" />
              <span className="text-2xl font-bold tabular-nums">{status === 'ready' ? nf.format(summary.month.added) : '–'}</span>
            </div>
            {status === 'ready' && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                {t.allTime}: {nf.format(summary.lifetime.added)}{summary.lifetimeComplete ? '' : ` (${t.atLeast})`}
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-border bg-background/60 p-4" data-testid="credit-history-spent">
            <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{t.spent} · {t.thisMonth}</p>
            <div className="mt-3 flex items-center gap-2 text-foreground">
              <ArrowDownRight className="h-4 w-4 text-muted-foreground" />
              <span className="text-2xl font-bold tabular-nums">{status === 'ready' ? nf.format(summary.month.spent) : '–'}</span>
            </div>
            {status === 'ready' && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                {t.allTime}: {nf.format(summary.lifetime.spent)}{summary.lifetimeComplete ? '' : ` (${t.atLeast})`}
              </p>
            )}
          </div>
        </div>

        {meter.kind === 'limited' && meter.level === 'empty' && (
          <div className="flex flex-col gap-2 rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between" data-testid="credit-history-empty-balance">
            <span className="text-foreground">{guestProposalAvailable ? t.guestOut : t.out}</span>
            <Button asChild size="sm" className="max-w-full whitespace-normal text-center"><Link to="/pricing">{t.buy}</Link></Button>
          </div>
        )}

        {reconciliation.status === 'gap' && (
          <p className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-muted-foreground" data-testid="credit-history-gap">
            {t.gap(reconciliation.difference)}
          </p>
        )}

        <div className="rounded-2xl border border-border bg-background/40 p-4">
          <div className="mb-4 flex items-center gap-2">
            <ReceiptText className="h-4 w-4 text-primary" />
            <p className="text-sm font-semibold text-foreground">{t.recent}</p>
          </div>

          {status === 'loading' && (
            <div className="space-y-3" data-testid="credit-history-loading">
              {[0, 1, 2].map((n) => <div key={n} className="h-14 animate-pulse rounded-2xl bg-muted" />)}
            </div>
          )}

          {status === 'error' && (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-destructive/40 px-4 py-8 text-center text-sm text-muted-foreground" data-testid="credit-history-error">
              <span>{t.error}</span>
              <Button size="sm" variant="outline" onClick={onRetry}>{t.retry}</Button>
            </div>
          )}

          {status === 'ready' && visible.length === 0 && (
            <div className="rounded-2xl border border-dashed border-border bg-background/40 px-4 py-8 text-center text-sm text-muted-foreground" data-testid="credit-history-no-rows">
              {t.empty}
            </div>
          )}

          {status === 'ready' && visible.length > 0 && (
            <div className="space-y-3">
              {visible.map((item) => {
                const positive = item.amount > 0;
                const unit = ledgerUnit(item);
                const after = balanceAfterOf(item);
                return (
                  <div key={item.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between" data-testid="credit-history-row">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">{transactionTitle(item, lang)}</span>
                        {classifyTransaction(item) === 'other' && item.transaction_type && (
                          <span className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground">
                            {item.transaction_type.replace(/_/g, ' ')}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span>{formatDate(item.created_at, numberLocale)}</span>
                        {after !== null && (
                          <span>{t.balanceAfter}: {nf.format(after)} {unitLabel(unit, lang)}</span>
                        )}
                      </div>
                    </div>
                    <span className={`self-start rounded-full px-3 py-1 text-sm font-semibold sm:self-center ${positive ? 'bg-primary/10 text-primary' : 'bg-red-500/10 text-red-400'}`}>
                      {formatDelta(item, lang)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <p className="text-xs text-muted-foreground">{t.costNote}</p>
      </CardContent>
    </Card>
  );
};

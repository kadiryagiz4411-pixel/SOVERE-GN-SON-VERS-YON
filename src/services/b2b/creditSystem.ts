/**
 * Organization credit ledger (read only).
 *
 * This reads the `b2b_credit_ledger` / `b2b_credit_transactions` tables. Nothing in the product deducts from them:
 * Agency document analysis is not metered (server/_lib/aiPolicy.ts `batch_evaluate` credits 0; the `b2b-evaluate-cv`
 * edge function has no deduction) and `consume_b2b_credit` is callable by the service role only. So this module has no
 * price list, no "analyses remaining" estimate and no deduction helper: showing those would promise accounting that
 * does not exist. See src/config/b2bLimits.ts for the limits that really apply.
 */
import { supabase } from "@/integrations/supabase/client";

export interface CreditLedger {
  id: string;
  organization_id: string;
  credits_balance: number;
  credits_lifetime: number;
  created_at: string;
  updated_at: string;
}

export interface CreditTransaction {
  id: string;
  organization_id: string;
  amount: number;
  balance_after: number;
  transaction_type: "purchase" | "evaluation" | "refund" | "bonus" | "expiry";
  reference_id: string | null;
  description: string;
  performed_by: string | null;
  created_at: string;
}

export async function fetchCreditBalance(orgId: string): Promise<CreditLedger | null> {
  const { data, error } = await supabase
    .from("b2b_credit_ledger")
    .select("*")
    .eq("organization_id", orgId)
    .maybeSingle();

  if (error) throw error;
  return data as CreditLedger | null;
}

export async function fetchCreditTransactions(orgId: string, limit = 50): Promise<CreditTransaction[]> {
  const { data, error } = await supabase
    .from("b2b_credit_transactions")
    .select("*")
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) throw error;
  return (data ?? []) as CreditTransaction[];
}

export function formatCredits(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

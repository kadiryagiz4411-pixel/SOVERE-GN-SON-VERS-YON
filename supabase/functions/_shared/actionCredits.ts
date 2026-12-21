export const COST_PER_ACTION = 20;
import { isOwnerEmail } from "./ownerIdentity.ts";

// The Supabase client is passed in untyped so the Edge Functions and the Node tests can both supply it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LooseFn = (...args: any[]) => any;

export const INSUFFICIENT_CREDITS_MESSAGE =
  `Insufficient credits. Required: ${COST_PER_ACTION}`;


export async function getCreditBalance(
  supabase: { from: LooseFn },
  userId: string,
): Promise<number> {
  const { data, error } = await supabase
    .from("profiles")
    .select("remaining_credits, credits_remaining, credits_balance")
    .or(`user_id.eq.${userId},id.eq.${userId}`)
    .maybeSingle();

  if (error) {
    console.error("[credits] failed to read balance", error);
  }

  const row = (data || {}) as {
    remaining_credits?: number | null;
    credits_remaining?: number | null;
    credits_balance?: number | null;
  };
  if (row.remaining_credits != null && Number.isFinite(Number(row.remaining_credits))) {
    return Math.max(0, Number(row.remaining_credits));
  }
  if (row.credits_remaining != null && Number.isFinite(Number(row.credits_remaining))) {
    return Math.max(0, Number(row.credits_remaining));
  }
  return Math.max(0, Number(row.credits_balance ?? 0) || 0);
}

function allowanceKind(referenceType: string): "proposal" | "cv" | null {
  const key = referenceType.toLowerCase();
  if (key.includes("proposal")) return "proposal";
  if (key.includes("cv")) return "cv";
  return null;
}

async function readFreeAllowance(
  supabase: { from: LooseFn },
  userId: string,
  referenceType: string,
): Promise<number> {
  const kind = allowanceKind(referenceType);
  if (!kind) return 0;
  const column = kind === "proposal" ? "free_proposals_left" : "free_cvs_left";
  const { data, error } = await supabase
    .from("profiles")
    .select(column)
    .or(`user_id.eq.${userId},id.eq.${userId}`)
    .maybeSingle();
  if (error) return 0;
  const n = Number((data as Record<string, unknown> | null)?.[column] ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export async function assertActionCredits(
  supabase: { from: LooseFn },
  userId: string,
  email?: string | null,
  referenceType = "",
): Promise<{ ok: true; balance: number } | { ok: false; balance: number }> {
  if (isOwnerEmail(email)) {
    // Owner is exempt from the charge; the balance reported is the owner's real stored one, not a placeholder.
    return { ok: true, balance: await getCreditBalance(supabase, userId) };
  }
  const balance = await getCreditBalance(supabase, userId);
  if (referenceType && await readFreeAllowance(supabase, userId, referenceType) > 0) {
    return { ok: true, balance };
  }
  if (balance < COST_PER_ACTION) {
    console.warn(`[credits] insufficient for ${userId}: ${balance} < ${COST_PER_ACTION}`);
    return { ok: false, balance };
  }
  return { ok: true, balance };
}

export interface ActionCharge {
  remaining: number | null;
  usedFreeAllowance: boolean;
  creditsCharged: number;
}

/**
 * Spend one free proposal/CV when one remains. Otherwise deduct COST_PER_ACTION.
 * Never call this on a failed LLM response.
 */
export async function deductActionCredits(
  supabase: { rpc: LooseFn; from: LooseFn },
  userId: string,
  referenceType: string,
  email?: string | null,
): Promise<ActionCharge> {
  if (isOwnerEmail(email)) {
    return { remaining: null, usedFreeAllowance: false, creditsCharged: 0 };
  }

  const kind = allowanceKind(referenceType);
  if (kind) {
    const free = await supabase.rpc("consume_free_allowance_for_user", {
      p_user_id: userId,
      p_kind: kind,
    });
    if (!free.error && free.data !== null && free.data !== undefined && Number.isFinite(Number(free.data))) {
      const balance = await getCreditBalance(supabase, userId);
      console.log(`[credits] used free ${kind} allowance; left=${free.data}`);
      return { remaining: balance, usedFreeAllowance: true, creditsCharged: 0 };
    }
  }

  const { data, error } = await supabase.rpc("apply_credit_change", {
    _user_id: userId,
    _amount: -COST_PER_ACTION,
    _transaction_type: "usage",
    _reference_type: referenceType,
    _description: `${referenceType} (${COST_PER_ACTION} credits)`,
  });

  if (!error && typeof data === "number") {
    console.log(`[credits] deducted ${COST_PER_ACTION} via apply_credit_change for ${referenceType}; remaining=${data}`);
    return { remaining: data, usedFreeAllowance: false, creditsCharged: COST_PER_ACTION };
  }

  console.error("[credits] apply_credit_change failed, trying consume_credit", error);

  const fallback = await supabase.rpc("consume_credit", {
    _user_id: userId,
    _amount: COST_PER_ACTION,
    _reason: referenceType,
  });

  if (fallback.error) {
    console.error("[credits] consume_credit fallback failed", fallback.error);
    return { remaining: null, usedFreeAllowance: false, creditsCharged: COST_PER_ACTION };
  }

  return {
    remaining: typeof fallback.data === "number" ? fallback.data : null,
    usedFreeAllowance: false,
    creditsCharged: COST_PER_ACTION,
  };
}

export function insufficientCreditsBody(balance: number) {
  return {
    error: INSUFFICIENT_CREDITS_MESSAGE,
    required: COST_PER_ACTION,
    available: balance,
  };
}

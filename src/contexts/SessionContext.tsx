/**
 * SessionContext — one-shot auth + credit cache for the whole app.
 * Profile/credit queries run only after getSession() resolves with a user id.
 */
import {
  createContext, useContext, useState, useEffect, useCallback, useRef,
  type ReactNode,
} from 'react';
import type { User, Session } from '@supabase/supabase-js';
import { getSupabaseUrl, supabase } from '@/integrations/supabase/client';
import { readCachedAuthSession } from '@/lib/cachedAuthSession';
import { fetchProfileByAuthId, PROFILE_SELECT_WITH_TIER } from '@/lib/profileQuery';
import { hasFullWorkspaceAccess, OWNER_PRIVILEGES, SUPERADMIN_PLAN_TYPE } from '@/lib/superadmin';
import { isTrialWindowOpen, resolveB2BAccess, type TrialProfileSlice } from '@/lib/b2bTrial';
import { planFeatureRank } from '@/lib/planRank';
import { firstPaidPlanLabel, resolveDisplayTier, type DisplayTier } from '@/lib/displayTier';
import { syncPreOnboardingMemory } from '@/utils/syncOnboardingMemory';
import { COST_PER_ACTION, resolveRemainingCredits } from '@/lib/credits';
import { resolveSpendableCredits } from '@/lib/dashboardEntitlements';
import { QUEUE_REFILL_EVENT, refillApplyQueue, requestQueueRefill } from '@/lib/queueRefill';
import { STARTUP_TIMEOUT_MS, withTimeout } from '@/lib/withTimeout';
import { BOOT_TIMEOUT_EVENT } from '@/lib/resetAppState';

const LOG = '[Sovereign Load Error]:';

interface SessionState {
  user: User | null;
  session: Session | null;
  sessionReady: boolean;
  isLoading: boolean;
  /** Real monthly credit balance read from the profile. Never a placeholder; see creditsStatus. */
  creditsBalance: number;
  /** Spendable credits: monthly balance plus Single Pass credits valued at one action each. */
  remainingCredits: number;
  /** 'loading' until the profile was read, 'error' when it could not be read (then the numbers are NOT valid). */
  creditsStatus: 'loading' | 'ready' | 'error';
  /** True only for the verified owner. A privilege, never a number of credits. */
  isOwnerEntitlement: boolean;
  monthlyCreditLimit: number;
  subscriptionPlan: string;
  subscriptionTier: string;
  planType: string;
  featureRank: number;
  isByokUnlimited: boolean;
  hasB2BAccess: boolean;
  hasApplyQueueAccess: boolean;
  hasBYOKAccess: boolean;
  isTrialActive: boolean;
  hasUsedTrial: boolean;
  b2bSubscriptionStatus: string;
  subscriptionStatus: string;
  /** ISO time the subscription first became past_due, else null. The 7-day grace runs from here. */
  pastDueSince: string | null;
  displayTier: DisplayTier;
  trialEndsAt: string | null;
  /** false only when the profiles row has onboarding_completed = false (new user) */
  onboardingCompleted: boolean;
  /** False until the first profile read (or a stored done flag) settles the gate. */
  onboardingResolved: boolean;
  /** Optimistically marks onboarding done so ProtectedRoute unlocks before DB re-fetch */
  markOnboardingComplete: () => void;
  refreshCredits: () => Promise<void>;
  setCreditsBalance: (n: number) => void;
}

function readOnboardingDoneFlag(): boolean {
  try {
    return localStorage.getItem('sovereign_onboarding_done') === 'true';
  } catch {
    return false;
  }
}

const SessionContext = createContext<SessionState>({
  user: null,
  session: null,
  sessionReady: false,
  isLoading: true,
  creditsBalance: 0,
  remainingCredits: 0,
  creditsStatus: 'loading',
  isOwnerEntitlement: false,
  monthlyCreditLimit: 0,
  subscriptionPlan: 'free',
  subscriptionTier: 'free',
  planType: 'free',
  featureRank: 0,
  isByokUnlimited: false,
  hasB2BAccess: false,
  hasApplyQueueAccess: false,
  hasBYOKAccess: false,
  isTrialActive: false,
  hasUsedTrial: false,
  b2bSubscriptionStatus: 'none',
  subscriptionStatus: 'active',
  pastDueSince: null,
  displayTier: resolveDisplayTier({}),
  trialEndsAt: null,
  onboardingCompleted: true,
  onboardingResolved: true,
  markOnboardingComplete: () => {},
  refreshCredits: async () => {},
  setCreditsBalance: () => {},
});

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [creditsBalance, setCreditsBalance] = useState(0);
  const [remainingCredits, setRemainingCredits] = useState(0);
  const [creditsStatus, setCreditsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [monthlyCreditLimit, setMonthlyCreditLimit] = useState(0);
  const [subscriptionPlan, setSubscriptionPlan] = useState('free');
  const [subscriptionTier, setSubscriptionTier] = useState('free');
  const [planType, setPlanType] = useState('free');
  const [featureRank, setFeatureRank] = useState(0);
  const [isByokUnlimited, setIsByokUnlimited] = useState(false);
  const [isTrialActive, setIsTrialActive] = useState(false);
  const [hasUsedTrial, setHasUsedTrial] = useState(false);
  const [b2bSubscriptionStatus, setB2bSubscriptionStatus] = useState('none');
  const [subscriptionStatus, setSubscriptionStatus] = useState('active');
  const [pastDueSince, setPastDueSince] = useState<string | null>(null);
  const [b2bAccessFlag, setB2bAccessFlag] = useState(false);
  // Unknown until the first profile read, unless this browser already finished onboarding.
  const [onboardingCompleted, setOnboardingCompleted] = useState(readOnboardingDoneFlag);
  const [onboardingResolved, setOnboardingResolved] = useState(readOnboardingDoneFlag);
  const onboardingHydrated = useRef(readOnboardingDoneFlag());
  const profileLoadStarted = useRef(false);
  const [applyQueueAccess, setApplyQueueAccess] = useState(false);
  const [trialEndsAt, setTrialEndsAt] = useState<string | null>(null);
  const mounted = useRef(true);
  const hydrated = useRef(false);

  const loadProfileCredits = useCallback(async (userId: string | undefined | null, email?: string | null) => {
    if (!userId) return;
    profileLoadStarted.current = true;
    const superAdmin = hasFullWorkspaceAccess({ email });
    try {
      try {
        await supabase.rpc('claim_pending_pass_grants', {
          user_id_input: userId,
          email_input: email || null,
        });
      } catch {
        /* RPC may not exist until migration is applied */
      }
      const { data, error } = await fetchProfileByAuthId<Record<string, unknown>>(
        userId,
        PROFILE_SELECT_WITH_TIER,
      );
      if (!mounted.current) return;
      if (error) {
        console.error(LOG, 'session profile/credits query failed', error.message);
      }
      // The numbers below are valid only when the row was really read. A failed or empty read shows an error state;
      // it is never turned into 0 and never into a default balance.
      const creditsRead = !error && Boolean(data);
      const planRank = planFeatureRank(data ?? null);
      const remaining = resolveRemainingCredits(data);
      const spendable = resolveSpendableCredits(remaining, data as Record<string, unknown> | null);
      const rawLimit = Number(data?.monthly_credit_limit);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 0;
      const hasKey = data?.has_byok_key === true;

      if (creditsRead) {
        setCreditsBalance(remaining);
        setRemainingCredits(spendable);
        setMonthlyCreditLimit(limit);
        setCreditsStatus('ready');
      } else {
        setCreditsStatus('error');
      }

      if (superAdmin) {
        setSubscriptionPlan('enterprise');
        setSubscriptionTier('enterprise');
        setPlanType(SUPERADMIN_PLAN_TYPE);
        setFeatureRank(OWNER_PRIVILEGES.plan_rank);
        setIsByokUnlimited(true);
        setIsTrialActive(true);
        setHasUsedTrial(false);
        setB2bSubscriptionStatus('active');
        setSubscriptionStatus('active');
        setPastDueSince(null);
        setTrialEndsAt(null);
        setOnboardingCompleted(true);
        onboardingHydrated.current = true;
        setOnboardingResolved(true);
      } else {
        const slice = data as TrialProfileSlice;
        const access = resolveB2BAccess({ email, user, profile: slice });
        const paidLabel = firstPaidPlanLabel(
          data?.plan_type,
          data?.subscription_plan,
          data?.subscription_tier,
        );
        setSubscriptionPlan(paidLabel);
        setSubscriptionTier(paidLabel);
        setPlanType(access.hasEnterpriseAccess ? SUPERADMIN_PLAN_TYPE : paidLabel);
        setFeatureRank(planRank);
        setIsByokUnlimited(planRank >= 3 && hasKey);
        setIsTrialActive(access.isTrialActive);
        setHasUsedTrial(access.hasUsedTrial);
        setB2bSubscriptionStatus(access.b2bStatus);
        setSubscriptionStatus(String(data?.subscription_status || 'active'));
        setPastDueSince(data?.past_due_since ? String(data.past_due_since) : null);
        setTrialEndsAt(slice?.trial_ends_at ?? null);
        setB2bAccessFlag(access.hasEnterpriseAccess);
        const planRaw = String(data?.plan_type ?? data?.subscription_plan ?? data?.subscription_tier ?? '').toLowerCase();
        const saasQueue = ['pro', 'elite', 'enterprise', 'b2b_enterprise', 'enterprise_b2b', 'agency'].includes(planRaw);
        setApplyQueueAccess(
          planRank >= 2 ||
          saasQueue ||
          access.hasEnterpriseAccess ||
          Boolean(data?.apply_queue_access),
        );
        // Decide the gate once. A later refresh must not flip a finished user back to onboarding.
        setOnboardingCompleted((current) => {
          if (readOnboardingDoneFlag()) return true;
          if (onboardingHydrated.current && current) return true;
          if (!data) return current;
          return data.onboarding_completed !== false;
        });
        onboardingHydrated.current = true;
        setOnboardingResolved(true);
      }

      const nextTier = superAdmin ? OWNER_PRIVILEGES.plan_rank : planRank;
      // Plan and credit state is never written to Auth user_metadata: users can edit it themselves, and the
      // server (/api/extension/me) derives plan, credits and admin from the database profile instead.

      void nextTier;
    } catch (err) {
      console.error(LOG, 'session profile/credits threw', err);
      if (mounted.current) setCreditsStatus('error');
      if (superAdmin && mounted.current) {
        setSubscriptionPlan('enterprise');
        setSubscriptionTier('enterprise');
        setPlanType(SUPERADMIN_PLAN_TYPE);
        setFeatureRank(OWNER_PRIVILEGES.plan_rank);
        setIsByokUnlimited(true);
        setIsTrialActive(true);
        setB2bAccessFlag(true);
        setApplyQueueAccess(true);
      }
      if (mounted.current) {
        if (readOnboardingDoneFlag() || superAdmin || !onboardingHydrated.current) {
          setOnboardingCompleted(true);
        }
      }
    } finally {
      if (mounted.current) {
        onboardingHydrated.current = true;
        setOnboardingResolved(true);
      }
    }
  }, [user]);

  const loadProfileCreditsRef = useRef(loadProfileCredits);
  loadProfileCreditsRef.current = loadProfileCredits;

  const refreshCredits = useCallback(async () => {
    if (!user?.id) return;
    await loadProfileCredits(user.id, user.email);
  }, [user?.id, user?.email, loadProfileCredits]);

  const previousCredits = useRef<number | null>(null);
  useEffect(() => {
    if (hasFullWorkspaceAccess(user)) return;
    if (previousCredits.current === null) {
      previousCredits.current = remainingCredits;
      return;
    }
    if (remainingCredits < previousCredits.current) {
      requestQueueRefill();
    }
    previousCredits.current = remainingCredits;
  }, [remainingCredits, user]);

  useEffect(() => {
    if (!user?.id) return;
    const onRefill = () => {
      void refillApplyQueue({ force: false });
    };
    window.addEventListener(QUEUE_REFILL_EVENT, onRefill);
    return () => window.removeEventListener(QUEUE_REFILL_EVENT, onRefill);
  }, [user?.id]);

  useEffect(() => {
    mounted.current = true;
    let released = false;

    const releaseBoot = () => {
      if (released) return;
      released = true;
      hydrated.current = true;
      setSessionReady(true);
      setOnboardingResolved(true);
    };

    const recoverCachedSession = (): Session | null => {
      try {
        const cached = readCachedAuthSession(localStorage, getSupabaseUrl());
        return cached ? (cached as Session) : null;
      } catch {
        /* ignore corrupt cache */
      }
      return null;
    };

    const watchdog = window.setTimeout(releaseBoot, STARTUP_TIMEOUT_MS);
    const onGlobalBootTimeout = () => releaseBoot();
    window.addEventListener(BOOT_TIMEOUT_EVENT, onGlobalBootTimeout);

    const initSession = async () => {
      const cached = recoverCachedSession();
      try {
        if (cached) {
          setSession(cached);
          setUser(cached.user ?? null);
          if (cached.user?.id) {
            void loadProfileCreditsRef.current(cached.user.id, cached.user.email);
          }
        }

        const { data, error } = await withTimeout(
          supabase.auth.getSession(),
          STARTUP_TIMEOUT_MS,
          { data: { session: cached }, error: null },
        );

        if (!mounted.current) return;
        if (error) {
          console.error(LOG, 'getSession failed', error.message);
        }

        // A successful getSession() is authoritative. Falling back to the boot cache here
        // would restore a signed-out or expired session into the UI.
        const next = data?.session ?? null;
        let authedUser = next?.user ?? null;
        if (authedUser?.id && !authedUser.email) {
          try {
            const { data: live } = await withTimeout(
              supabase.auth.getUser(),
              STARTUP_TIMEOUT_MS,
              { data: { user: authedUser } },
            );
            authedUser = live.user ?? authedUser;
          } catch {
            /* keep cached user */
          }
        }
        setSession(next);
        setUser(authedUser);
        if (authedUser?.id) {
          void loadProfileCreditsRef.current(authedUser.id, authedUser.email);
        } else {
          setCreditsBalance(0);
          setRemainingCredits(0);
          setMonthlyCreditLimit(0);
          setCreditsStatus('ready');
        }
      } catch (err) {
        console.error(LOG, 'getSession threw', err);
      } finally {
        releaseBoot();
        window.clearTimeout(watchdog);
      }
    };

    void initSession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      if (!mounted.current) return;
      if (!hydrated.current && event === 'INITIAL_SESSION') {
        if (next?.user) {
          setSession(next);
          setUser(next.user);
        }
        releaseBoot();
        if (next?.user?.id) {
          void loadProfileCreditsRef.current(next.user.id, next.user.email);
          void syncPreOnboardingMemory(next.user.id);
        }
        return;
      }

      setSession(next);
      setUser(next?.user ?? null);
      releaseBoot();
      if (next?.user?.id) {
        void loadProfileCreditsRef.current(next.user.id, next.user.email);
        void syncPreOnboardingMemory(next.user.id);
      } else {
        if (event === 'SIGNED_OUT') {
          // Shared-browser leftovers must not follow the next account.
          for (const key of [
            'sovereign_byok_key',
            'sovereign_voice_mode',
            'sovereign_last_cv',
            'sovereign_last_proposal',
            'sovereign_crm_proposals',
            'sovereign_onboarding_done',
          ]) {
            try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
          }
          try {
            const stale = [];
            for (let i = 0; i < localStorage.length; i += 1) {
              const key = localStorage.key(i);
              if (key && key.startsWith('sovereign_crm_proposals:')) stale.push(key);
            }
            for (const key of stale) localStorage.removeItem(key);
          } catch { /* storage unavailable */ }
        }
        setCreditsBalance(0);
        setRemainingCredits(0);
        setMonthlyCreditLimit(0);
        setSubscriptionPlan('free');
        setSubscriptionTier('free');
        setPlanType('free');
        setFeatureRank(0);
        setIsByokUnlimited(false);
        setIsTrialActive(false);
        setHasUsedTrial(false);
        setB2bSubscriptionStatus('none');
        setTrialEndsAt(null);
        setB2bAccessFlag(false);
        setApplyQueueAccess(false);
        onboardingHydrated.current = readOnboardingDoneFlag();
        setOnboardingCompleted(readOnboardingDoneFlag());
        setOnboardingResolved(true);
      }
    });

    const onProfileUpdated = () => {
      void supabase.auth.getSession().then(({ data }) => {
        if (data.session?.user?.id) {
          void loadProfileCreditsRef.current(data.session.user.id, data.session.user.email);
        }
      }).catch(() => {});
    };
    window.addEventListener('sovereign:profile-updated', onProfileUpdated);

    return () => {
      mounted.current = false;
      window.clearTimeout(watchdog);
      window.removeEventListener(BOOT_TIMEOUT_EVENT, onGlobalBootTimeout);
      subscription.unsubscribe();
      window.removeEventListener('sovereign:profile-updated', onProfileUpdated);
    };
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    const uid = user.id;
    const email = user.email;
    const channel = supabase
      .channel(`profiles-tier-${uid}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles', filter: `id=eq.${uid}` },
        () => { void loadProfileCredits(uid, email); },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles', filter: `user_id=eq.${uid}` },
        () => { void loadProfileCredits(uid, email); },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user?.id, user?.email, loadProfileCredits]);

  const owner = hasFullWorkspaceAccess(user);

  const liveTrial = owner || isTrialWindowOpen(isTrialActive, trialEndsAt);
  const paidB2B = owner || b2bSubscriptionStatus === 'active';
  // B2B access is the same rule the server applies (resolveB2BAccess: active B2B subscription, live trial or an
  // Enterprise / agency plan, and not lapsed). Owning ANY paid plan or a personal API key is not B2B access.
  const hasB2BAccessValue = owner || paidB2B || liveTrial || b2bAccessFlag;
  const displayTier = resolveDisplayTier({
    isSuperAdmin: owner,
    hasB2BAccess: hasB2BAccessValue,
    planType: owner || paidB2B || liveTrial ? SUPERADMIN_PLAN_TYPE : planType,
    subscriptionPlan,
    subscriptionTier,
  });

  return (
    <SessionContext.Provider
      value={{
        user,
        session,
        sessionReady,
        isLoading: !sessionReady,
        creditsBalance,
        remainingCredits,
        creditsStatus,
        isOwnerEntitlement: owner,
        monthlyCreditLimit,
        subscriptionPlan: owner ? 'enterprise' : subscriptionPlan,
        subscriptionTier: owner ? 'enterprise' : subscriptionTier,
        planType: owner || paidB2B || liveTrial ? SUPERADMIN_PLAN_TYPE : planType,
        featureRank: owner ? OWNER_PRIVILEGES.plan_rank : featureRank,
        isByokUnlimited: owner || isByokUnlimited,
        hasB2BAccess: hasB2BAccessValue,
        hasApplyQueueAccess: owner || applyQueueAccess || paidB2B || liveTrial,
        hasBYOKAccess: owner || isByokUnlimited || featureRank >= 3,
        isTrialActive: liveTrial,
        hasUsedTrial: owner ? false : hasUsedTrial,
        b2bSubscriptionStatus: owner ? 'active' : b2bSubscriptionStatus,
        subscriptionStatus: owner ? 'active' : subscriptionStatus,
        pastDueSince: owner ? null : pastDueSince,
        displayTier,
        trialEndsAt,
        // superadmin always passes the gate; otherwise use the resolved value
        onboardingCompleted: owner ? true : onboardingCompleted,
        onboardingResolved: owner || onboardingResolved,
        markOnboardingComplete: () => {
          onboardingHydrated.current = true;
          setOnboardingCompleted(true);
          setOnboardingResolved(true);
        },
        refreshCredits,
        setCreditsBalance,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionState {
  return useContext(SessionContext);
}

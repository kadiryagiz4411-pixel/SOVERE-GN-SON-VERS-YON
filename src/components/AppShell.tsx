import { useState, memo, useEffect, createContext, useContext, Suspense } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/i18n/LanguageContext';
import { LanguageSelector } from '@/components/LanguageSelector';
import { supabase } from '@/integrations/supabase/client';
import {
  LayoutDashboard, FileText, Briefcase, Settings, LogOut, Target, TrendingUp,
  Crown, Zap, Menu, X, Shield, ChevronLeft, Building2, Key, Users, Rocket, Loader2,
} from 'lucide-react';
import { useAdmin } from '@/hooks/useAdmin';
import { User } from '@supabase/supabase-js';
import { useSession } from '@/contexts/SessionContext';
import { usePlan } from '@/contexts/PlanContext';
import { useTierAccess, type AccessTier } from '@/hooks/useTierAccess';
import { TierGate, TierLockBadge } from '@/components/auth/TierGate';
import { ELITE_NAV_ITEMS, ENTERPRISE_NAV_ITEMS, type TierNavItem } from '@/config/tierNav';
import { OWNER_EMAIL, SUPERADMIN_PLAN_LABEL } from '@/lib/superadmin';
import { TrialCountdownBadge } from '@/components/dashboard/TrialCountdownBadge';
import { SubscriptionRequiredModal } from '@/components/modals/SubscriptionRequiredModal';
import { PaywallModal } from '@/components/modals/PaywallModal';
import { resolvePaywall, shouldAutoLockPaywall } from '@/lib/paywall';
import { isInPastDueGrace, pastDueGraceEndsAt } from '@/lib/subscriptionStatus';
import { useB2BTrial } from '@/hooks/useB2BTrial';
import { isB2BEnterprisePath } from '@/lib/b2bTrial';
import { TierBadge } from '@/components/ui/TierBadge';
import { SafeIcon } from '@/lib/safeIcon';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { BOOT_TIMEOUT_MS, resetAppState } from '@/lib/resetAppState';
import { unlockBodyScroll } from '@/lib/unlockScroll';
import { BrandLogo } from '@/components/common/BrandLogo';
import { QuickNavUpload } from '@/components/upload/QuickNavUpload';
import { SidebarNav } from '@/components/layout/Sidebar';
import { ExtensionReadyWidget } from '@/components/extension/ExtensionReadyWidget';
import { Footer } from '@/components/Footer';
import { UserAvatar } from '@/components/profile/UserAvatar';
import { useProfile } from '@/hooks/useProfile';

const AppShellPresenceContext = createContext(false);

interface AppShellProps {
  children: React.ReactNode;
  user: User | null;
  plan?: string;
  creditsBalance?: number;
  orgRole?: string;
}

function ShellRouteFallback() {
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setStalled(true);
      unlockBodyScroll();
    }, BOOT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, []);
  if (stalled) {
    return (
      <div className="min-h-[40vh] flex flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-sm text-muted-foreground">This is taking longer than expected.</p>
        <button
          type="button"
          onClick={() => resetAppState()}
          className="inline-flex items-center justify-center rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          Force Refresh / Reset App State
        </button>
      </div>
    );
  }
  return (
    <div className="min-h-[40vh] flex items-center justify-center">
      <Loader2 className="w-6 h-6 animate-spin text-primary" />
    </div>
  );
}

export function AppShellLayout() {
  const { user, creditsBalance, planType } = useSession();
  return (
    <AppShell user={user} plan={planType || 'free'} creditsBalance={creditsBalance}>
      <Suspense fallback={<ShellRouteFallback />}>
        <Outlet />
      </Suspense>
    </AppShell>
  );
}

export const AppShell = memo(({ children, user, plan = 'free', creditsBalance = 0, orgRole }: AppShellProps) => {
  const nested = useContext(AppShellPresenceContext);
  if (nested) return <>{children}</>;

  return (
    <AppShellPresenceContext.Provider value={true}>
      <AppShellFrame user={user} plan={plan} creditsBalance={creditsBalance} orgRole={orgRole}>
        {children}
      </AppShellFrame>
    </AppShellPresenceContext.Provider>
  );
});

const AppShellFrame = memo(({ children, user, plan = 'free', creditsBalance = 0, orgRole }: AppShellProps) => {
  const { language } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const session = useSession();
  const {
    remainingCredits,
    featureRank,
    isByokUnlimited,
    hasB2BAccess: sessionB2B,
    hasBYOKAccess: sessionBYOK,
    planType,
    subscriptionStatus,
    isTrialActive,
    trialEndsAt,
    b2bSubscriptionStatus,
    pastDueSince,
  } = session;
  const { isAdmin } = useAdmin(user);
  const { profile } = useProfile(user);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const access = useTierAccess();
  const planState = usePlan();
  const b2bTrial = useB2BTrial();
  const [lockModal, setLockModal] = useState<{ featureName: string; required: AccessTier } | null>(null);

  const displayName =
    (typeof profile?.full_name === 'string' && profile.full_name.trim()) ||
    String(user?.user_metadata?.full_name ?? user?.user_metadata?.name ?? '').trim() ||
    (user?.email ? user.email.split('@')[0] : '') ||
    'Account';
  const avatarSrc =
    (typeof profile?.avatar_url === 'string' && profile.avatar_url.trim()) ||
    String(user?.user_metadata?.avatar_url ?? user?.user_metadata?.picture ?? '').trim() ||
    null;

  const isSuperAdmin =
    user?.email === OWNER_EMAIL ||
    session.user?.email === OWNER_EMAIL;
  const hasB2BAccess = isSuperAdmin || sessionB2B || planState.hasEnterpriseAccess;
  const hasBYOKAccess = isSuperAdmin || sessionBYOK || Number(featureRank) >= 3;

  useEffect(() => {
    console.log('[Sovereign Auth]', {
      email: user?.email ?? session.user?.email,
      tier: isSuperAdmin ? 3 : featureRank,
      hasB2B: hasB2BAccess,
    });
  }, [user?.email, session.user?.email, featureRank, isSuperAdmin, hasB2BAccess]);

  const isElite = isSuperAdmin || plan === 'elite' || access.canAccess('elite');
  const isPro = isSuperAdmin || plan === 'pro' || plan === 'elite' || access.canAccess('pro');
  const isEnterprise =
    isSuperAdmin ||
    access.canAccess('enterprise') ||
    plan === 'enterprise' ||
    plan === 'B2B_ENTERPRISE' ||
    planType === 'B2B_ENTERPRISE';

  const currentCredits = remainingCredits > 0 ? remainingCredits : (creditsBalance || remainingCredits || 0);
  const showAgencyTools = isSuperAdmin || hasB2BAccess || Number(featureRank) >= 3;
  const showByokSettings = isSuperAdmin || hasBYOKAccess || isByokUnlimited;
  const eliteNav = isSuperAdmin
    ? ELITE_NAV_ITEMS
    : ELITE_NAV_ITEMS.filter((item) => {
      if (item.to === '/knowledge-base' || item.to === '/dashboard/proposals' || item.to === '/dashboard/intelligence') return showAgencyTools;
      return true;
    });
  const enterpriseNav = ENTERPRISE_NAV_ITEMS;

  const txt = {
    dashboard: language === 'tr' ? 'Başvuru Motoru' : language === 'de' ? 'Application Engine' : language === 'fr' ? 'Moteur de candidature' : 'Application Engine',
    cvBuilder: language === 'tr' ? 'CV Aracı' : language === 'de' ? 'CV-Tool' : language === 'fr' ? 'Outil CV' : 'CV Builder',
    pipeline: language === 'tr' ? 'Başvurular' : language === 'de' ? 'Bewerbungen' : language === 'fr' ? 'Candidatures' : 'Pipeline',
    applyQueue: language === 'tr' ? 'Akıllı Kuyruk' : language === 'de' ? 'Bewerbungsqueue' : language === 'fr' ? 'File intelligente' : 'Apply Queue',
    history: language === 'tr' ? 'Geçmiş' : language === 'de' ? 'Verlauf' : language === 'fr' ? 'Historique' : 'History',
    profile: language === 'tr' ? 'Profil' : language === 'de' ? 'Profil' : language === 'fr' ? 'Profil' : 'Profile',
    pricing: language === 'tr' ? 'Plan & Kredi' : language === 'de' ? 'Plan & Credits' : language === 'fr' ? 'Plan & Crédits' : 'Plan & Credits',
    admin: 'Admin',
    signOut: language === 'tr' ? 'Çıkış' : language === 'de' ? 'Abmelden' : language === 'fr' ? 'Déconnexion' : 'Sign Out',
    credits: language === 'tr' ? 'Kredi' : language === 'de' ? 'Credits' : language === 'fr' ? 'Crédits' : 'Credits',
  };

  const navItems = [
    { to: '/dashboard', label: txt.dashboard, icon: LayoutDashboard },
    { to: '/pipeline', label: txt.pipeline, icon: Briefcase },
    { to: '/opportunities', label: 'Opportunities', icon: Target },
    { to: '/career-change', label: 'Career change', icon: TrendingUp },
    { to: '/apply-queue', label: txt.applyQueue, icon: Target },
    { to: '/proposals', label: txt.history, icon: FileText },
    { to: '/cv-builder', label: txt.cvBuilder, icon: FileText },
    { to: '/pricing', label: txt.pricing, icon: Zap },
    { to: '/profile', label: txt.profile, icon: Settings },
  ] as Array<{ to: string; label: string; icon: typeof Settings }>;

  if (showByokSettings) {
    navItems.push({ to: '/profile#byok', label: 'BYOK Settings', icon: Key });
  }

  if (isSuperAdmin || orgRole === 'org_admin' || isEnterprise) {
    if (!navItems.some((item) => item.to === '/organization')) {
      navItems.push({ to: '/organization', label: 'Org Dashboard', icon: Building2 });
    }
    if (!navItems.some((item) => item.to === '/team')) {
      navItems.push({ to: '/team', label: 'Team Workspace', icon: Users });
    }
  }

  if (isAdmin) {
    navItems.push({ to: '/admin', label: txt.admin, icon: Shield });
  }

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate('/');
  };

  const handleLockedNav = (item: TierNavItem) => {
    if (isSuperAdmin || hasB2BAccess || access.canAccess(item.required)) {
      navigate(item.to);
      setSidebarOpen(false);
      return;
    }
    setLockModal({ featureName: item.label, required: item.required });
  };

  const renderTierNav = (items: TierNavItem[]) => items.map((item) => {
    const active = location.pathname === item.to;
  const unlocked = isSuperAdmin || planState.hasEnterpriseAccess || access.canAccess(item.required);
    if (unlocked) {
      return (
        <Link
          key={item.to}
          to={item.to}
          preventScrollReset
          onClick={() => setSidebarOpen(false)}
          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all w-full text-left ${
            active
              ? 'bg-primary/10 text-primary'
              : 'text-muted-foreground hover:text-foreground hover:bg-accent/50'
          }`}
        >
          <SafeIcon icon={item.icon} className="w-4 h-4 shrink-0" />
          <span className="min-w-0 leading-snug">{item.label}</span>
        </Link>
      );
    }
    return (
      <button
        type="button"
        key={item.to}
        onClick={() => handleLockedNav(item)}
        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all w-full text-left ${
          active
            ? 'bg-primary/10 text-primary'
            : 'text-muted-foreground hover:text-foreground hover:bg-accent/50'
        }`}
      >
        <SafeIcon icon={item.icon} className="w-4 h-4 shrink-0" />
        <span className="min-w-0 leading-snug">{item.label}</span>
        <TierLockBadge required={item.required} />
      </button>
    );
  });

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <ErrorBoundary fallback={null}>
        <SubscriptionRequiredModal
          open={!isSuperAdmin && b2bTrial.trialExpiredUnpaid && isB2BEnterprisePath(location.pathname)}
        />
      </ErrorBoundary>
      {(() => {
        const paywallInput = {
          isOwner: isSuperAdmin,
          isUnlimited: isSuperAdmin || isByokUnlimited,
          planType,
          subscriptionTier: planType,
          subscriptionStatus,
          b2bSubscriptionStatus,
          pastDueSince,
          remainingCredits: currentCredits,
          isTrialActive,
          trialEndsAt,
        };
        const resolved = resolvePaywall(paywallInput);
        if (!shouldAutoLockPaywall(paywallInput) || resolved.kind === 'none') return null;
        return (
          <PaywallModal
            open
            kind={resolved.kind}
            dismissible={false}
          />
        );
      })()}

      {/* ── SuperAdmin Unlimited Access Banner ─────────────────────────────── */}
      {isSuperAdmin && (
        <div className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-indigo-600/20 via-purple-600/20 to-indigo-600/20 border-b border-indigo-500/30 px-4 py-1.5 text-xs font-semibold text-indigo-300 z-50 flex-shrink-0">
          <Zap className="w-3 h-3 text-indigo-400 animate-pulse" />
          <span>{language === 'tr' ? 'Yönetici hesabı' : 'Administrator account'}</span>
          <span className="text-indigo-400">{language === 'tr' ? 'Tüm özellikler açık' : 'All features unlocked'}</span>
        </div>
      )}

      {/* Payment failed, still inside the 7-day grace period: access continues, the user is told when it ends. */}
      {!isSuperAdmin && isInPastDueGrace(subscriptionStatus, pastDueSince) && (
        <div
          role="status"
          data-testid="past-due-grace-banner"
          className="w-full flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-amber-500/15 border-b border-amber-500/40 px-4 py-2 text-xs font-medium text-amber-200 z-40 flex-shrink-0"
        >
          <span>
            Your last payment failed. Your plan stays active until{' '}
            {pastDueGraceEndsAt(pastDueSince)?.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}.
          </span>
          <Link to="/settings/billing" className="underline underline-offset-2 hover:text-amber-100">
            Update your payment method
          </Link>
        </div>
      )}

      <div className="flex flex-1 min-h-0">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-72 flex-col border-r border-white/10 bg-slate-900/70 backdrop-blur-md fixed h-full z-30">
        {/* Brand */}
        <div className="p-5 border-b border-border">
          <Link to="/dashboard" className="flex items-center gap-3">
            <BrandLogo size="sm" showWordmark={false} />
            <div>
              <span className="text-lg font-semibold tracking-tight text-white/90">Sovereign</span>
              <span className="ml-2 align-middle">
                <TierBadge tier={session.displayTier} />
              </span>
            </div>
          </Link>
        </div>

        <div className="px-3 pt-2">
          <ExtensionReadyWidget />
        </div>

        {/* Nav */}
        <SidebarNav className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
          <QuickNavUpload isAgency={showAgencyTools} />
          {navItems.map((item) => {
            const active = location.pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                preventScrollReset
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                  active
                    ? 'bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:text-foreground hover:bg-accent/50'
                }`}
              >
                <SafeIcon icon={item.icon} className="w-4 h-4" />
                {item.label}
              </Link>
            );
          })}
          <p className="px-3 pt-4 pb-1 text-[10px] uppercase tracking-widest text-muted-foreground">Elite</p>
          {renderTierNav(eliteNav)}
          <p className="px-3 pt-4 pb-1 text-[10px] uppercase tracking-widest text-muted-foreground">Enterprise</p>
          {renderTierNav(enterpriseNav)}
        </SidebarNav>

        {/* Bottom */}
        <div className="p-3 border-t border-border space-y-2">
          {user && (
            <Link
              to="/profile"
              className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2.5 transition-colors hover:border-zinc-700"
            >
              <UserAvatar
                name={displayName}
                email={user.email}
                src={avatarSrc}
                size="sm"
                frameClassName="border-zinc-800"
              />
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-100">
                {displayName}
              </span>
            </Link>
          )}
          <LanguageSelector />
          {user ? (
          <button
            onClick={handleSignOut}
            className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-all w-full"
          >
            <LogOut className="w-4 h-4" />
            {txt.signOut}
          </button>
          ) : (
          <Link
            to="/auth?mode=signup"
            className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold bg-primary text-primary-foreground"
          >
            Sign in
          </Link>
          )}
        </div>
      </aside>

      {/* Mobile Header */}
      <div className="lg:hidden fixed top-0 left-0 right-0 z-40 bg-background/95 backdrop-blur-sm border-b border-border">
        <div className="flex items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <button onClick={() => setSidebarOpen(!sidebarOpen)}>
              {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <Link to="/dashboard" className="flex items-center gap-2">
              <BrandLogo size="xs" showWordmark={false} />
              <span className="font-semibold tracking-tight text-white/90">Sovereign</span>
              <TierBadge tier={session.displayTier} />
            </Link>
          </div>
          <div className="flex items-center gap-2">
            {user && (
              <Link to="/profile" className="flex items-center gap-2">
                <UserAvatar
                  name={displayName}
                  email={user.email}
                  src={avatarSrc}
                  size="xs"
                  frameClassName="border-zinc-800"
                />
                <span className="hidden max-w-[7rem] truncate text-xs font-medium text-zinc-200 sm:inline">
                  {displayName}
                </span>
              </Link>
            )}
            <LanguageSelector />
          </div>
        </div>
      </div>

      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div className="lg:hidden fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />
          <aside className="absolute left-0 top-0 bottom-0 w-72 bg-card border-r border-border flex flex-col">
            <div className="p-5 border-b border-border flex items-center justify-between">
              <Link to="/dashboard" className="flex items-center gap-2" onClick={() => setSidebarOpen(false)}>
                <BrandLogo size="sm" />
              </Link>
              <button onClick={() => setSidebarOpen(false)}>
                <X className="w-5 h-5 text-muted-foreground" />
              </button>
            </div>
            <div className="px-3 pt-3">
              <ExtensionReadyWidget />
            </div>
            <SidebarNav className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const active = location.pathname === item.to;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    preventScrollReset
                    onClick={() => setSidebarOpen(false)}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                      active
                        ? 'bg-primary/10 text-primary'
                        : 'text-muted-foreground hover:text-foreground hover:bg-accent/50'
                    }`}
                  >
                    <SafeIcon icon={item.icon} className="w-4 h-4" />
                    {item.label}
                  </Link>
                );
              })}
              <p className="px-3 pt-4 pb-1 text-[10px] uppercase tracking-widest text-muted-foreground">Elite</p>
              {renderTierNav(eliteNav)}
              <p className="px-3 pt-4 pb-1 text-[10px] uppercase tracking-widest text-muted-foreground">Enterprise</p>
              {renderTierNav(enterpriseNav)}
            </SidebarNav>
            <div className="p-3 border-t border-border">
              {user ? (
              <button
                onClick={handleSignOut}
                className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-muted-foreground hover:text-destructive w-full"
              >
                <LogOut className="w-4 h-4" />
                {txt.signOut}
              </button>
              ) : (
              <Link
                to="/auth?mode=signup"
                className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold bg-primary text-primary-foreground"
              >
                Sign in
              </Link>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Main content */}
      <main className="min-w-0 flex-1 overflow-x-clip lg:ml-72 min-h-screen pt-14 lg:pt-0">
        {/* Wrap B2B widgets in a boundary so a render error there never blocks the main UI */}
        <div className="hidden lg:flex sticky top-0 z-20 items-center justify-end gap-3 px-6 py-3 border-b border-border bg-background/90 backdrop-blur-sm">
          <ErrorBoundary fallback={null}>
            <TrialCountdownBadge />
          </ErrorBoundary>
          <div className="w-52">
            <ExtensionReadyWidget compact />
          </div>
        </div>
        <ErrorBoundary>
          {children}
        </ErrorBoundary>
        <Footer compact />
      </main>
      <TierGate
        open={!!lockModal}
        onClose={() => setLockModal(null)}
        featureName={lockModal?.featureName ?? 'Locked feature'}
        requiredTier={lockModal?.required ?? 'elite'}
      />
      </div>{/* end flex-1 flex */}
    </div>
  );
});

AppShell.displayName = 'AppShell';
AppShellFrame.displayName = 'AppShellFrame';

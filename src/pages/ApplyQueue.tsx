import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { AppShell } from '@/components/AppShell';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { useProfile } from '@/hooks/useProfile';
import { useLanguage } from '@/i18n/LanguageContext';
import { useSession } from '@/contexts/SessionContext';
import { isOwnerEmail } from '@/lib/superadmin';
import { resolveRemainingCredits } from '@/lib/credits';
import { decideApplyQueueScan } from '@/lib/paidOperations';
import { opportunityToQueueRow } from '@/lib/opportunityFallback';
import { fetchLiveOpportunities, isIndiePlatform, normalizeOpportunityUrl, type OpportunityFilter } from '@/lib/opportunities';
import { skillsForMatching } from '@/lib/matchScore';
import { COMPENSATION_NOT_DISCLOSED, applyFreeVisibility, detectEmploymentType, evaluateOpportunityRelevance, listingStatusMessage, parseCompensation, profileSearchKeywords, normalizeOpportunityProfile, visibilitySummary } from '@/lib/opportunityIntel';
import { applicationWriteKey, decideApplicationWrite, findExistingApplication, isMissingColumn, isUniqueViolation, withApplicationWriteLock, type ExistingApplicationRef } from '@/lib/applicationIdentity';
import { trackEvent } from '@/lib/analytics';
import { evaluateApplicationReadiness, FIT_SCORE_EXPLANATION } from '@/lib/applicationQuality';
import { computeCareerInsights } from '@/lib/careerIntelligence';
import { resolveCareerPreferences } from '@/lib/careerProfile';
import { OpportunitiesScanner, OpportunityJobLink } from '@/components/apply/OpportunitiesScanner';
import { useApplyQueue } from '@/hooks/useApplyQueue';
import { compareApplyQueueRows } from '@/lib/applyQueuePage';
import { MonsterScore } from '@/components/MonsterScore';
import { PoachBanner } from '@/components/PoachBanner';
import { computeMonsterScore } from '@/lib/monsterScore';
import { inspectHiringTarget, stashPoachJob } from '@/services/poachingEngine';
import {
  Loader2, Copy,
  ChevronDown, Target, TrendingUp,
  Shield, Sparkles,
} from 'lucide-react';

const PLATFORM_COLORS: Record<string, string> = {
  Upwork: 'bg-green-500/15 text-green-500 border-green-500/30',
  Fiverr: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
  Freelancer: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
  LinkedIn: 'bg-blue-500/15 text-blue-500 border-blue-500/30',
  'We Work Remotely': 'bg-orange-500/15 text-orange-400 border-orange-500/30',
  'Remote.co': 'bg-teal-500/15 text-teal-400 border-teal-500/30',
  Remotive: 'bg-teal-500/15 text-teal-400 border-teal-500/30',
  'Remote OK': 'bg-teal-500/15 text-teal-400 border-teal-500/30',
  'Indie Hackers': 'bg-yellow-500/15 text-yellow-400 border-yellow-500/30',
};

async function loadApplicationRefs(userId: string): Promise<ExistingApplicationRef[]> {
  const full = await supabase
    .from('applications')
    .select('id, job_url, status, notes, opportunity_id')
    .eq('user_id', userId);
  if (!full.error) return (full.data || []) as unknown as ExistingApplicationRef[];
  const fallback = await supabase
    .from('applications')
    .select('id, job_url, status, notes')
    .eq('user_id', userId);
  return (fallback.data || []) as unknown as ExistingApplicationRef[];
}

async function insertApplicationRow(row: Record<string, unknown>) {
  const first = await supabase.from('applications').insert(row as never);
  if (first.error && row.opportunity_id && isMissingColumn(first.error, 'opportunity_id')) {
    const { opportunity_id: _opportunityId, ...rest } = row;
    return supabase.from('applications').insert(rest as never);
  }
  return first;
}

function opportunityProfileFromUser(profile: Record<string, unknown> | null | undefined, profileSkills: string[]) {
  const prefs = resolveCareerPreferences(profile, String(profile?.user_id || profile?.id || '')).preferences;
  const workMode = String(profile?.work_mode || '').toLowerCase();
  const workArrangement = workMode.includes('remote') ? 'remote'
    : workMode.includes('hybrid') ? 'hybrid'
      : workMode.includes('site') || workMode.includes('office') ? 'onsite'
        : 'unspecified';
  let cvText = '';
  try { cvText = localStorage.getItem('sovereign_last_cv') || localStorage.getItem('sovereign_default_cv_text') || ''; } catch { /* storage unavailable */ }
  const projects = Array.isArray(profile?.portfolio_projects) ? profile.portfolio_projects as Array<{ url?: string }> : [];
  const portfolioUrl = String(projects.find((project) => project?.url)?.url || '');
  return normalizeOpportunityProfile({
    skills: profileSkills,
    profession: String(profile?.profession || profile?.profession_cluster || profile?.onboarding_role || ''),
    onboardingRole: String(profile?.onboarding_role || ''),
    experience: String(profile?.experience || ''),
    cvText,
    portfolioUrl,
    workArrangement: workArrangement as 'remote' | 'hybrid' | 'onsite' | 'unspecified',
    secondaryRoles: [...prefs.targetTitles, ...prefs.freelanceSpecialties].slice(0, 8),
    preferredIndustries: prefs.preferredIndustries,
    languages: prefs.languages,
    compensationExpectation: prefs.salaryExpectation,
    employmentTypes: prefs.employmentTypes
      .map((item) => detectEmploymentType(item))
      .filter((item) => item !== 'unspecified'),
    locations: prefs.locationPreference ? [prefs.locationPreference] : [],
  });
}

const ApplyQueue = () => {
  // Use the global SessionContext user — it is always resolved before the
  // page renders (SessionProvider waits for getSession). This prevents the
  // false "Please sign in" toast that fires when useAuth()'s own loading
  // state initialises with user=null before getSession() completes.
  const { user } = useSession();
  const navigate = useNavigate();
  const { profile } = useProfile(user);
  const { language } = useLanguage();
  const credits = resolveRemainingCredits(profile);
  const { isByokUnlimited, hasApplyQueueAccess, displayTier } = useSession();
  const isUnlimitedUser =
    isOwnerEmail(user?.email) ||
    hasApplyQueueAccess ||
    isByokUnlimited;

  const { items, loading, refresh, invalidate, hasMore, loadingMore, loadMoreError, loadMore } = useApplyQueue(user?.id);
  const [scanning, setScanning] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingProposal, setEditingProposal] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<'all' | 'pending'>('all');
  const [platformFilter, setPlatformFilter] = useState<OpportunityFilter>('All');
  const [scanSummary, setScanSummary] = useState('');

  const txt = {
    title: language === 'tr' ? 'Akıllı Başvuru Kuyruğu' : language === 'de' ? 'Intelligente Bewerbungswarteschlange' : language === 'fr' ? 'File de candidature intelligente' : 'Preloaded Apply Queue',
    subtitle: language === 'tr' ? 'Taradığınız ilanları profilinizle karşılaştırın. Sonuçlar tavsiye amaçlıdır.' : language === 'de' ? 'Vergleichen Sie gescannte Anzeigen mit Ihrem Profil. Die Ergebnisse sind Hinweise.' : language === 'fr' ? 'Comparez les annonces analysées avec votre profil. Les résultats sont indicatifs.' : 'Compare scanned listings with your profile. The estimates are advisory.',
    scan: language === 'tr' ? 'Tara ve Yenile' : language === 'de' ? 'Scannen & Aktualisieren' : language === 'fr' ? 'Analyser & Actualiser' : 'Scan & Refresh',
    scanning: language === 'tr' ? 'Taranıyor...' : language === 'de' ? 'Wird gescannt...' : language === 'fr' ? 'Analyse en cours...' : 'Scanning…',
    copyProposal: language === 'tr' ? 'Teklifi kopyala' : language === 'de' ? 'Vorschlag kopieren' : language === 'fr' ? 'Copier la proposition' : 'Copy Proposal',
    viewOriginal: language === 'tr' ? 'Platformda gör / başvur ↗' : language === 'de' ? 'Auf der Plattform öffnen ↗' : language === 'fr' ? 'Voir / postuler ↗' : 'View / Apply on Platform ↗',
    noItems: language === 'tr' ? 'Henüz fırsat yok. Tarama yaparak başlayın.' : language === 'de' ? 'Noch keine Chancen. Starten Sie einen Scan.' : language === 'fr' ? 'Pas encore d\'opportunités. Lancez une recherche.' : 'No opportunities yet. Start a scan to find matches.',
    acceptance: language === 'tr' ? 'Uyum tahmini' : language === 'de' ? 'Fit-Schätzung' : language === 'fr' ? 'Estimation d\'adéquation' : 'Advisory fit estimate',
    whyThis: language === 'tr' ? 'Neden bu iş?' : language === 'de' ? 'Warum dieser Job?' : language === 'fr' ? 'Pourquoi ce poste ?' : 'Why this job?',
    doNotApply: language === 'tr' ? 'Tavsiye: örtüşme düşük. Başvurup başvurmamaya siz karar verirsiniz.' : language === 'de' ? 'Hinweis: geringe Überschneidung. Sie entscheiden, ob Sie sich bewerben.' : language === 'fr' ? 'Indication : faible recoupement. Vous décidez de postuler ou non.' : 'Advisory: overlap is low. You decide whether to apply.',
    editProposal: language === 'tr' ? 'Teklifi Düzenle' : language === 'de' ? 'Vorschlag bearbeiten' : language === 'fr' ? 'Modifier la proposition' : 'Edit Proposal',
    all: language === 'tr' ? 'Tümü' : language === 'de' ? 'Alle' : language === 'fr' ? 'Tout' : 'All',
    pending: language === 'tr' ? 'Bekleyen' : language === 'de' ? 'Ausstehend' : language === 'fr' ? 'En attente' : 'Pending',
    loadMore: language === 'tr' ? 'Daha fazla yükle' : language === 'de' ? 'Mehr laden' : language === 'fr' ? 'Charger plus' : 'Load more',
    loadingMore: language === 'tr' ? 'Yükleniyor...' : language === 'de' ? 'Wird geladen...' : language === 'fr' ? 'Chargement...' : 'Loading more…',
    endOfList: language === 'tr' ? 'Yüklenen fırsatların tümü gösteriliyor.' : language === 'de' ? 'Alle geladenen Chancen werden angezeigt.' : language === 'fr' ? 'Toutes les opportunités chargées sont affichées.' : 'All loaded opportunities are shown.',
  };

  const handleScan = async () => {
    // Search uses 0 credits. Signed-in accounts may discover listings; unpaid
    // accounts receive a limited visibility slice. The client never charges credits.
    const access = decideApplyQueueScan({ entitled: isUnlimitedUser, signedIn: Boolean(user?.id) });
    if (!access.allowed) {
      toast.error(access.message ?? 'Please sign in to search for opportunities.');
      return;
    }
    if (!user?.id) {
      toast.error(language === 'tr' ? 'Oturum gerekli' : 'Please sign in');
      return;
    }
    const profileSkills = skillsForMatching({
      skills: [
        ...(Array.isArray(profile?.skills) ? profile.skills : []),
        String(profile?.onboarding_role || ''),
        String(profile?.onboarding_industry || ''),
      ],
      profession: String(profile?.profession_cluster || ''),
    });
    const opportunityProfile = opportunityProfileFromUser(profile as Record<string, unknown> | null, profileSkills);
    const searchTerms = profileSearchKeywords(opportunityProfile);
    if (!searchTerms.length) {
      toast.message(language === 'tr'
        ? 'Fırsat aramak için profilinize bir rol veya beceri ekleyin.'
        : 'Add a role or skills to your profile before searching for opportunities.');
      return;
    }
    setScanning(true);
    trackEvent('opportunity_search_started', { source: 'apply_queue' });
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20000);

    try {
      const query = searchTerms.join(',');
      const { data: sessionData } = await supabase.auth.getSession();
      const live = await fetchLiveOpportunities({
        query,
        platform: 'All',
        signal: controller.signal,
        accessToken: sessionData.session?.access_token,
        skills: searchTerms,
        persist: true,
        profile: {
          skills: profileSkills,
          experience: String(profile?.experience || ''),
          profession: String(profile?.profession || profile?.profession_cluster || profile?.onboarding_role || ''),
          hourlyRate: typeof profile?.hourly_rate === 'number' ? profile.hourly_rate : null,
        },
      });

      const existing = new Set(
        items.map((item) => normalizeOpportunityUrl(item.job_url)).filter(Boolean),
      );
      const fresh = live.items.filter((item) => {
        const identity = normalizeOpportunityUrl(item.url);
        if (!identity || existing.has(identity)) return false;
        return evaluateOpportunityRelevance(opportunityProfile, item).eligible;
      });
      const batchId = crypto.randomUUID();
      const matchProfile = {
        skills: profileSkills,
        experience: String(profile?.experience || ''),
        profession: String(profile?.profession || profile?.profession_cluster || profile?.onboarding_role || ''),
        hourlyRate: typeof profile?.hourly_rate === 'number' ? profile.hourly_rate : null,
      };

      if (!live.persisted && fresh.length) {
        const stored = new Set(existing);
        for (let offset = 0; offset < 20000; offset += 500) {
          const page = await supabase
            .from('apply_queue')
            .select('job_url')
            .eq('user_id', user.id)
            .range(offset, offset + 499);
          if (page.error) break;
          const rows = page.data || [];
          for (const row of rows) {
            const identity = normalizeOpportunityUrl(row.job_url);
            if (identity) stored.add(identity);
          }
          if (rows.length < 500) break;
        }
        const rows = fresh
          .filter((item) => {
            const identity = normalizeOpportunityUrl(item.url);
            return Boolean(identity) && !stored.has(identity);
          })
          .map((item) => opportunityToQueueRow(item, user.id, batchId, matchProfile));
        if (rows.length) {
          const { error } = await supabase.from('apply_queue').insert(rows);
          if (error && !isUniqueViolation(error)) console.warn('[ApplyQueue] persist skipped', error.message);
        }
      }

      // No client-side credit deduction: the client never charges for a scan.

      const eligible = Number(live.eligibleCount || 0);
      const visibleLimit = Number(live.visibleLimit || live.items.length || 0);
      const summary = live.upgradeHint || visibilitySummary({
        eligibleCount: eligible,
        visibleLimit,
        fullAccess: isUnlimitedUser,
      });
      setScanSummary(summary);
      if (live.searchOutcome === 'PARTIAL_RESULTS' || live.searchOutcome === 'SOURCE_UNAVAILABLE' || live.searchOutcome === 'SEARCH_FAILED') {
        trackEvent(live.searchOutcome === 'SEARCH_FAILED' ? 'opportunity_search_failed' : 'opportunity_search_partial', { outcome: live.searchOutcome });
        toast.message(live.searchMessage || live.searchOutcome);
      } else if (live.searchOutcome === 'NO_RESULTS' || eligible === 0) {
        trackEvent('opportunity_search_completed', { eligible: 0 });
        toast.message(live.searchMessage || (language === 'tr'
          ? 'Mevcut kriterlerinize uyan fırsat bulunamadı.'
          : "We couldn't find opportunities that meet your current criteria."));
      } else if (live.items.length) {
        trackEvent('opportunity_search_completed', { eligible });
        toast.success(summary);
      } else {
        toast.message(language === 'tr'
          ? 'Yeni ilan gelmedi. Mevcut kuyruk korundu.'
          : 'No new listings. Existing queue kept.');
      }
      await invalidate();
      await refresh().catch(() => undefined);
    } catch (err) {
      console.warn('[ApplyQueue scan]', err);
      toast.error(language === 'tr'
        ? 'Tarama tamamlanamadı. Mevcut kuyruk korundu.'
        : 'Scan could not finish. Existing queue kept.');
    } finally {
      window.clearTimeout(timeout);
      setScanning(false);
    }
  };

  const opportunityProfile = opportunityProfileFromUser(
    profile as Record<string, unknown> | null,
    skillsForMatching({
      skills: [
        ...(Array.isArray(profile?.skills) ? profile.skills : []),
        String(profile?.onboarding_role || ''),
        String(profile?.onboarding_industry || ''),
      ],
      profession: String(profile?.profession_cluster || ''),
    }),
  );
  const eligibleQueue = [...items]
    .filter((item, index, rows) => rows.findIndex((row) => normalizeOpportunityUrl(row.job_url) === normalizeOpportunityUrl(item.job_url)) === index)
    .filter((item) => evaluateOpportunityRelevance(opportunityProfile, {
      title: item.job_title,
      description: item.job_description,
      url: item.job_url,
      skills: item.skills_matched,
      budget: item.budget,
    }).eligible)
    .sort(compareApplyQueueRows);
  const visibility = applyFreeVisibility(eligibleQueue, isUnlimitedUser);
  const visibleIds = new Set(visibility.visible.map((item) => item.id));
  const queueSummary = visibilitySummary({
    eligibleCount: visibility.eligibleCount,
    visibleLimit: visibility.visibleLimit,
    fullAccess: isUnlimitedUser,
  });

  const filtered = [...items]
    .filter((i) => {
      const statusOk = filter === 'all' || i.status === filter;
      const platformOk = platformFilter === 'All'
        || (platformFilter === 'Remote' && isIndiePlatform(i.platform))
        || i.platform === platformFilter;
      const visibilityOk = isUnlimitedUser || visibleIds.has(i.id) || i.status === 'applied';
      return statusOk && platformOk && visibilityOk;
    })
    .sort(compareApplyQueueRows);
  const platformCounts = {
    All: items.length,
    Fiverr: items.filter((i) => i.platform === 'Fiverr').length,
    Upwork: items.filter((i) => i.platform === 'Upwork').length,
    Freelancer: items.filter((i) => i.platform === 'Freelancer').length,
    LinkedIn: items.filter((i) => i.platform === 'LinkedIn').length,
    Remote: items.filter((i) => isIndiePlatform(i.platform)).length,
  };

  const getScoreColor = (s: number) => s >= 70 ? 'text-green-400' : s >= 45 ? 'text-amber-400' : 'text-red-400';
  const getScoreBg = (s: number) => s >= 70 ? 'from-green-500/20 to-green-500/5' : s >= 45 ? 'from-amber-500/20 to-amber-500/5' : 'from-red-500/20 to-red-500/5';

  const isPaid = isUnlimitedUser;

  return (
    <AppShell user={user} plan={displayTier.id} creditsBalance={credits}>
      <div className="max-w-5xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-primary flex items-center justify-center">
              <Target className="w-5 h-5 text-primary-foreground" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-foreground">{txt.title}</h1>
              <p className="text-sm text-muted-foreground">{txt.subtitle}</p>
            </div>
          </div>
        </div>

          <>
            {!isPaid && (
              <div className="mb-6 rounded-xl border border-border bg-card p-4">
                <p className="text-sm text-foreground">
                  Signed-in accounts can search the same opportunity sources and see a limited number of genuinely matching listings. Search uses 0 credits.
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Pro or Elite shows the full matching set. Hidden results are a visibility limit, not locked fake cards.
                </p>
              </div>
            )}
            {(scanSummary || (!isPaid && items.length > 0)) && (
              <div className="mb-4 rounded-xl border border-border bg-card p-4" data-testid="opportunity-visibility">
                <p className="text-sm text-foreground">{scanSummary || queueSummary}</p>
                {!isPaid && (
                  <Button asChild variant="outline" size="sm" className="mt-3">
                    <Link to="/pricing">{language === 'tr' ? 'Planları Gör' : 'View plans for full matching results'}</Link>
                  </Button>
                )}
              </div>
            )}
            {/* Controls */}
            <div className="mb-6">
              <OpportunitiesScanner
                platform={platformFilter}
                onPlatformChange={setPlatformFilter}
                scanning={scanning}
                onScan={handleScan}
                scanLabel={txt.scan}
                scanningLabel={txt.scanning}
                creditLabel=""
                counts={platformCounts}
              />
              <div className="flex gap-1 ml-auto">
                {(['all', 'pending'] as const).map(f => (
                  <Button
                    key={f}
                    variant={filter === f ? 'default' : 'ghost'}
                    size="sm"
                    onClick={() => setFilter(f)}
                    className="text-xs"
                  >
                    {txt[f]}
                    {f !== 'all' && <span className="ml-1 opacity-60">({items.filter(i => i.status === f).length})</span>}
                  </Button>
                ))}
              </div>
            </div>

            {items.length > 0 && (
              <div className="mb-4 rounded-xl border border-border bg-card p-4">
                <p className="text-xs font-semibold uppercase text-muted-foreground mb-1">From the listings currently in your queue</p>
                <p className="text-sm text-foreground/80">{computeCareerInsights(items.map((item) => ({
                  title: item.job_title,
                  description: item.job_description,
                  skills: item.skills_matched,
                  budget: item.budget,
                  platform: item.platform,
                })), Array.isArray(profile?.skills) ? profile.skills : []).scopeNote}</p>
              </div>
            )}

            {/* Queue List */}
            {loading ? (
              <div className="flex items-center justify-center py-20">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
              </div>
            ) : filtered.length === 0 ? (
              <div className="text-center py-16 rounded-xl border border-border bg-card">
                <Target className="w-12 h-12 mx-auto mb-4 opacity-20" />
                <p className="text-muted-foreground">{txt.noItems}</p>
                {hasMore && (
                  <Button className="mt-4" variant="outline" onClick={() => { void loadMore(); }} disabled={loadingMore}>
                    {loadingMore ? txt.loadingMore : txt.loadMore}
                  </Button>
                )}
                {loadMoreError && <p className="text-xs text-muted-foreground mt-3">{loadMoreError}</p>}
              </div>
            ) : (
              <div className="space-y-4">
                {filtered.map((item) => {
                  const isExpanded = expandedId === item.id;
                  const poach = inspectHiringTarget({
                    title: item.job_title,
                    text: item.job_description,
                    url: item.job_url,
                  });
                  const monster = computeMonsterScore({
                    jobTitle: item.job_title,
                    jobText: item.job_description,
                    proposalText: editingProposal[item.id] ?? item.generated_proposal,
                    listedSkills: item.skills_matched,
                  });
                  return (
                    <div
                      key={item.id}
                      className={`rounded-2xl border backdrop-blur-md bg-slate-900/60 transition-all duration-300 hover:border-white/20 hover:shadow-2xl hover:shadow-indigo-500/10 ${
                        item.status === 'applied'
                          ? 'border-blue-500/20 bg-blue-500/5'
                          : 'border-border bg-card'
                      }`}
                    >
                      {/* Card Header */}
                      <div
                        className="p-4 cursor-pointer"
                        onClick={() => setExpandedId(isExpanded ? null : item.id)}
                      >
                        <div className="flex items-start gap-3">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1 flex-wrap">
                              <span className={`text-[10px] px-2 py-0.5 rounded-full border font-medium ${PLATFORM_COLORS[item.platform] || 'bg-muted text-muted-foreground'}`}>
                                {item.platform}
                              </span>
                              <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                                item.urgency === 'high' ? 'bg-red-500/15 text-red-400' : item.urgency === 'medium' ? 'bg-amber-500/15 text-amber-400' : 'bg-muted text-muted-foreground'
                              }`}>
                                {item.urgency === 'high' ? '🔥' : item.urgency === 'medium' ? '⚡' : '📋'} {item.urgency}
                              </span>
                              <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-muted text-muted-foreground">
                                Advisory
                              </span>
                              {item.status === 'applied' && (
                                <Badge className="bg-blue-500/20 text-blue-400 text-[10px]">Applied</Badge>
                              )}
                            </div>
                            <h3 className="text-sm font-semibold text-foreground truncate">{item.job_title}</h3>
                            <p className="text-xs text-muted-foreground">{item.company}</p>
                            <p className="text-xs font-medium text-foreground mt-1">
                              {parseCompensation(item.budget).disclosed ? parseCompensation(item.budget).display : (item.budget || COMPENSATION_NOT_DISCLOSED)}
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              {language === 'tr' ? 'Son kaynak kontrolü' : 'Last source check'}: {item.scanned_at ? new Date(item.scanned_at).toLocaleString() : '—'}
                              <span className="block">{listingStatusMessage('unknown')}</span>
                            </p>
                            <div className="mt-2" onClick={(e) => e.stopPropagation()}>
                              <OpportunityJobLink
                                url={item.job_url}
                                platform={item.platform}
                                title={item.job_title}
                                opportunityId={item.id}
                                label={txt.viewOriginal}
                              />
                            </div>
                          </div>

                          {/* Scores */}
                          <div className="flex gap-2">
                            <div className={`flex flex-col items-center min-w-[55px] rounded-lg p-2 bg-gradient-to-b ${getScoreBg(item.match_score)}`}>
                              <span className={`text-lg font-bold ${getScoreColor(item.match_score)}`}>{item.match_score}%</span>
                              <span className="text-[8px] text-muted-foreground uppercase">Fit</span>
                            </div>
                            <div className={`flex flex-col items-center min-w-[55px] rounded-lg p-2 bg-gradient-to-b ${getScoreBg(item.acceptance_probability)}`}>
                              <span className={`text-lg font-bold ${getScoreColor(item.acceptance_probability)}`}>{item.acceptance_probability}%</span>
                              <span className="text-[8px] text-muted-foreground uppercase">{language === 'tr' ? 'Uyum' : 'Fit'}</span>
                            </div>
                          </div>

                          <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                        </div>

                        {/* Skills */}
                        <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                          {item.skills_matched?.slice(0, 5).map((s) => (
                            <span key={`${item.id}-${s}`} className="text-[10px] px-2 py-0.5 rounded-full bg-muted text-muted-foreground">{s}</span>
                          ))}
                        </div>
                      </div>

                      {/* Expanded Content */}
                      {isExpanded && (
                        <div className="border-t border-border px-4 py-4 space-y-4">
                          <PoachBanner
                            target={poach}
                            onDeploy={() => {
                              stashPoachJob({
                                title: item.job_title,
                                text: item.job_description || item.generated_proposal || item.job_title,
                                url: item.job_url,
                              });
                              navigate('/dashboard?poach=1');
                            }}
                          />
                          <MonsterScore score={monster.score} compact />
                          {/* Job Description */}
                          <div>
                            <h4 className="text-xs font-semibold text-muted-foreground uppercase mb-1">
                              {language === 'tr' ? 'İş Açıklaması' : 'Job Description'}
                            </h4>
                            <p className="text-sm text-foreground/80 whitespace-pre-line">{item.job_description}</p>
                          </div>

                          {(() => {
                            const readiness = evaluateApplicationReadiness({
                              jobText: `${item.job_title}\n${item.job_description}`,
                              documentText: editingProposal[item.id] ?? item.generated_proposal,
                              evidenceText: `${(profile?.skills || []).join(', ')}\n${profile?.experience || ''}`,
                              requirements: item.skills_matched,
                              hasCv: Boolean(profile?.experience || (profile?.skills || []).length),
                              hasProposal: Boolean((editingProposal[item.id] ?? item.generated_proposal ?? '').trim()),
                            });
                            return (
                              <div className="rounded-lg border border-border p-3 space-y-1">
                                <h4 className="text-xs font-semibold uppercase text-muted-foreground">Application readiness</h4>
                                <p className="text-[11px] text-muted-foreground">{readiness.readinessNote}</p>
                                {readiness.warnings.map((warning) => <p key={warning} className="text-xs text-foreground/80">{warning}</p>)}
                                {readiness.missingItems.length > 0 && (
                                  <p className="text-xs text-foreground/80">Missing before review: {readiness.missingItems.join(', ')}. You can still proceed after reviewing this warning.</p>
                                )}
                              </div>
                            );
                          })()}

                          {/* Why this job */}
                          <div>
                            <h4 className="text-xs font-semibold text-amber-500 uppercase mb-2 flex items-center gap-1">
                              <TrendingUp className="w-3 h-3" /> {txt.whyThis}
                            </h4>
                            <ul className="space-y-1">
                              {(item.match_reasoning as string[])?.map((r, i) => (
                                <li key={i} className="text-xs text-foreground/70 flex items-start gap-2">
                                  <span className="text-amber-500 mt-0.5">◆</span> {r}
                                </li>
                              ))}
                            </ul>
                          </div>

                          {/* Advisory fit estimate */}
                          <div className="bg-muted/30 rounded-lg p-3">
                            <h4 className="text-xs font-semibold text-foreground uppercase mb-2 flex items-center gap-1">
                              <Shield className="w-3 h-3 text-primary" /> {txt.acceptance}: {item.acceptance_probability}%
                            </h4>
                            <div className="h-2 rounded-full bg-muted overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  item.acceptance_probability >= 70 ? 'bg-green-500' : item.acceptance_probability >= 45 ? 'bg-amber-500' : 'bg-red-500'
                                }`}
                                style={{ width: `${item.acceptance_probability}%` }}
                              />
                            </div>
                            <p className="text-[10px] text-muted-foreground mt-1">
                              Advisory fit estimate only. It is not an acceptance probability and not a measure of client quality or competition. {FIT_SCORE_EXPLANATION}
                            </p>
                          </div>

                          {/* Generated Proposal (editable) */}
                          <div>
                            <h4 className="text-xs font-semibold text-foreground uppercase mb-2 flex items-center gap-1">
                              <Sparkles className="w-3 h-3 text-primary" /> {txt.editProposal}
                            </h4>
                            <Textarea
                              value={editingProposal[item.id] ?? item.generated_proposal}
                              onChange={(e) => setEditingProposal(prev => ({ ...prev, [item.id]: e.target.value }))}
                              className="min-h-[200px] text-sm"
                              disabled={item.status === 'applied'}
                            />
                          </div>

                          {/* Actions */}
                          {item.status !== 'applied' && (
                            <div className="flex items-center gap-3 pt-2">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={async () => {
                                  const text = editingProposal[item.id] ?? item.generated_proposal;
                                  if (!text) return;
                                  try {
                                    await navigator.clipboard.writeText(text);
                                    toast.success(language === 'tr'
                                      ? 'Teklif kopyalandı. Orijinal ilanda elle yapıştırın.'
                                      : 'Proposal copied. Paste it yourself on the original job post.');
                                  } catch {
                                    toast.error(language === 'tr' ? 'Kopyalanamadı' : 'Could not copy');
                                  }
                                }}
                              >
                                <Copy className="w-4 h-4 mr-1" /> {txt.copyProposal}
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={async () => {
                                  if (!user?.id) return;
                                  const result = await withApplicationWriteLock(applicationWriteKey(user.id, item.job_url, item.id), async () => {
                                    const rows = await loadApplicationRefs(user.id);
                                    const existing = findExistingApplication(rows, { jobUrl: item.job_url, opportunityId: item.id });
                                    const decision = decideApplicationWrite({
                                      intent: 'save',
                                      jobUrl: item.job_url,
                                      opportunityId: item.id,
                                      existing,
                                    });
                                    if (decision.action === 'duplicate' || decision.action === 'invalid') {
                                      toast.message(decision.message);
                                      return decision;
                                    }
                                    const insertRow = {
                                      user_id: user.id,
                                      job_title: item.job_title,
                                      company: item.company,
                                      job_url: item.job_url,
                                      job_description: item.job_description,
                                      generated_proposal: editingProposal[item.id] ?? item.generated_proposal,
                                      notes: '',
                                      status: 'saved' as const,
                                      opportunity_id: item.id,
                                    };
                                    const { error } = await insertApplicationRow(insertRow);
                                    if (error && isUniqueViolation(error)) {
                                      toast.message('This listing is already in your pipeline. The existing application was left unchanged.');
                                      return decision;
                                    }
                                    if (error) { toast.error('Could not save'); return decision; }
                                    trackEvent('opportunity_saved', { platform: item.platform });
                                    toast.success(language === 'tr' ? 'Başvuru hattına kaydedildi' : 'Saved to your application pipeline');
                                    return decision;
                                  });
                                  if (result && 'locked' in result) {
                                    toast.message('This listing is already being saved. The existing request was left unchanged.');
                                  }
                                }}
                              >
                                {language === 'tr' ? 'Kaydet' : 'Save'}
                              </Button>
                              <OpportunityJobLink
                                url={item.job_url}
                                platform={item.platform}
                                title={item.job_title}
                                opportunityId={item.id}
                                label={txt.viewOriginal}
                                className="ml-auto"
                              />
                              <Button
                                size="sm"
                                onClick={async () => {
                                  if (!user?.id) return;
                                  const result = await withApplicationWriteLock(applicationWriteKey(user.id, item.job_url, item.id), async () => {
                                    const rows = await loadApplicationRefs(user.id);
                                    const existing = findExistingApplication(rows, { jobUrl: item.job_url, opportunityId: item.id });
                                    const decision = decideApplicationWrite({
                                      intent: 'confirm_applied',
                                      jobUrl: item.job_url,
                                      opportunityId: item.id,
                                      existing,
                                    });
                                    if (decision.action === 'duplicate' || decision.action === 'invalid') {
                                      toast.message(decision.message);
                                      return decision;
                                    }
                                    if (decision.action === 'confirm_existing') {
                                      const { error } = await supabase
                                        .from('applications')
                                        .update({
                                          status: 'applied',
                                          generated_proposal: editingProposal[item.id] ?? item.generated_proposal,
                                        })
                                        .eq('id', decision.id)
                                        .eq('user_id', user.id);
                                      if (error) { toast.error('Could not confirm'); return decision; }
                                      await supabase.from('apply_queue').update({ status: 'applied' }).eq('id', item.id).eq('user_id', user.id);
                                      trackEvent('opportunity_application_confirmed', { platform: item.platform });
                                      toast.success(language === 'tr' ? 'Başvuru kaydedildi. Gönderimi siz yaptığınız için işaretlendi.' : 'Marked as applied because you confirmed you submitted it.');
                                      return decision;
                                    }
                                    const { error } = await insertApplicationRow({
                                      user_id: user.id,
                                      job_title: item.job_title,
                                      company: item.company,
                                      job_url: item.job_url,
                                      job_description: item.job_description,
                                      generated_proposal: editingProposal[item.id] ?? item.generated_proposal,
                                      notes: '',
                                      status: 'applied',
                                      opportunity_id: item.id,
                                    });
                                    if (error && isUniqueViolation(error)) {
                                      const raced = findExistingApplication(await loadApplicationRefs(user.id), { jobUrl: item.job_url, opportunityId: item.id });
                                      if (raced && ['saved', 'preparing', 'ready_to_apply'].includes(String(raced.status || '').toLowerCase())) {
                                        const confirmed = await supabase.from('applications').update({ status: 'applied' }).eq('id', raced.id).eq('user_id', user.id);
                                        if (confirmed.error) { toast.error('Could not confirm'); return decision; }
                                      } else {
                                        toast.message('This listing is already in your pipeline. Status and notes were left unchanged.');
                                        return decision;
                                      }
                                    } else if (error) { toast.error('Could not confirm'); return decision; }
                                    await supabase.from('apply_queue').update({ status: 'applied' }).eq('id', item.id).eq('user_id', user.id);
                                    trackEvent('opportunity_application_confirmed', { platform: item.platform });
                                    toast.success(language === 'tr' ? 'Başvuru kaydedildi. Gönderimi siz yaptığınız için işaretlendi.' : 'Marked as applied because you confirmed you submitted it.');
                                    return decision;
                                  });
                                  if (result && 'locked' in result) {
                                    toast.message('This listing is already being saved. The existing request was left unchanged.');
                                  }
                                }}
                              >
                                {language === 'tr' ? 'Başvurdum' : 'I applied'}
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                <div className="flex flex-col items-center gap-2 pt-2">
                  {hasMore ? (
                    <Button variant="outline" onClick={() => { void loadMore(); }} disabled={loadingMore}>
                      {loadingMore ? txt.loadingMore : txt.loadMore}
                    </Button>
                  ) : (
                    <p className="text-xs text-muted-foreground">{txt.endOfList}</p>
                  )}
                  {loadMoreError && <p className="text-xs text-muted-foreground">{loadMoreError}</p>}
                </div>
              </div>
            )}
          </>
      </div>
    </AppShell>
  );
};

export default ApplyQueue;

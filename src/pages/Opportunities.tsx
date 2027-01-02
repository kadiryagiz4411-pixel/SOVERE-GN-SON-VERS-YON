import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '@/components/AppShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSession } from '@/contexts/SessionContext';
import { useProfile } from '@/hooks/useProfile';
import { resolveRemainingCredits } from '@/lib/credits';
import { fetchLiveOpportunities, normalizeOpportunityUrl, type OpportunityItem } from '@/lib/opportunities';
import { detectEmploymentType, listingStatusMessage, normalizeOpportunityProfile, evaluateOpportunityRelevance } from '@/lib/opportunityIntel';
import { skillsForMatching } from '@/lib/matchScore';
import { opportunityToQueueRow } from '@/lib/opportunityFallback';
import {
  mergeOpportunityActivityIntoRoadmap,
  readAlertPreferencesFromRoadmap,
  readOpportunityActivityFromRoadmap,
  resolveCareerPreferences,
} from '@/lib/careerProfile';
import {
  dismissOpportunity,
  hydrateOpportunityActivity,
  markOpportunityViewed,
  readOpportunityActivity,
  reportOpportunity,
} from '@/lib/opportunityActivity';
import { isUniqueViolation } from '@/lib/applicationIdentity';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

function listingKind(item: OpportunityItem): 'freelance' | 'job' {
  const hay = `${item.platform} ${item.title} ${item.description}`.toLowerCase();
  if (['upwork', 'fiverr', 'freelancer'].includes(String(item.platform || '').toLowerCase()) || /\bfreelance\b/.test(hay)) {
    return 'freelance';
  }
  return 'job';
}

function listingWorkMode(item: OpportunityItem): string {
  const hay = `${item.title} ${item.description} ${item.clientCountry || ''}`.toLowerCase();
  if (/\bhybrid\b/.test(hay)) return 'hybrid';
  if (/\b(on[- ]?site|onsite|in office)\b/.test(hay)) return 'onsite';
  if (/\bremote\b/.test(hay) || String(item.platform) === 'Remote') return 'remote';
  return 'unspecified';
}

export default function Opportunities() {
  const { user, session, displayTier } = useSession();
  const { profile, updateProfile } = useProfile(user);
  const credits = resolveRemainingCredits(profile);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'all' | 'job' | 'freelance'>('all');
  const [workMode, setWorkMode] = useState<'all' | 'remote' | 'hybrid' | 'onsite'>('all');
  const [locationFilter, setLocationFilter] = useState('');
  const [compensationOnly, setCompensationOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [items, setItems] = useState<OpportunityItem[]>([]);
  const [message, setMessage] = useState('Search uses your career profile. Listings stay unconfirmed until each source page is checked.');
  const [activity, setActivity] = useState(() => readOpportunityActivity(user?.id));
  const [savingId, setSavingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 8;
  const resolvedPrefs = resolveCareerPreferences(profile as { career_roadmap?: unknown } | null, user?.id);
  const prefs = resolvedPrefs.preferences;

  useEffect(() => {
    const fromProfile = readOpportunityActivityFromRoadmap((profile as { career_roadmap?: unknown } | null)?.career_roadmap);
    setActivity(hydrateOpportunityActivity(user?.id, fromProfile));
  }, [user?.id, profile]);

  const skills = skillsForMatching(profile);
  const visible = useMemo(() => {
    return items.filter((item) => {
      if (activity.dismissed.includes(item.id) || activity.reported.includes(item.id)) return false;
      if (kind !== 'all' && listingKind(item) !== kind) return false;
      if (workMode !== 'all') {
        const mode = listingWorkMode(item);
        if (mode !== 'unspecified' && mode !== workMode) return false;
      }
      if (query.trim()) {
        const hay = `${item.title} ${item.description} ${item.platform}`.toLowerCase();
        if (!hay.includes(query.trim().toLowerCase())) return false;
      }
      if (locationFilter.trim()) {
        const hay = `${item.title} ${item.description} ${item.clientCountry || ''}`.toLowerCase();
        if (!hay.includes(locationFilter.trim().toLowerCase())) return false;
      }
      if (compensationOnly) {
        const disclosed = Boolean(item.compensationDisplay && !/not disclosed/i.test(item.compensationDisplay));
        if (!disclosed) return false;
      }
      return true;
    });
  }, [activity.dismissed, activity.reported, compensationOnly, items, kind, locationFilter, query, workMode]);

  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const paged = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => {
    setPage(1);
  }, [compensationOnly, kind, locationFilter, query, workMode, items]);

  const recentlyViewed = activity.viewed
    .map((id) => items.find((item) => item.id === id))
    .filter((item): item is OpportunityItem => Boolean(item))
    .slice(0, 5);

  const search = async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const currentPrefs = resolveCareerPreferences(profile as { career_roadmap?: unknown } | null, user.id).preferences;
      const defaultQuery = query
        || currentPrefs.targetTitles[0]
        || currentPrefs.careerDirection
        || String(profile?.profession || profile?.onboarding_role || skills.slice(0, 3).join(' '));
      const locationPref = currentPrefs.locationPreference.toLowerCase();
      const workArrangement = String(profile?.work_mode || '')
        || (locationPref.includes('remote') ? 'remote'
          : locationPref.includes('hybrid') ? 'hybrid'
            : locationPref.includes('site') || locationPref.includes('office') ? 'onsite'
              : '');
      const result = await fetchLiveOpportunities({
        query: defaultQuery,
        accessToken: session?.access_token,
        skills,
        profile: {
          skills,
          experience: String(profile?.experience || ''),
          profession: String(profile?.profession || profile?.onboarding_role || ''),
          hourlyRate: profile?.hourly_rate ?? null,
          secondaryRoles: [...currentPrefs.targetTitles, ...currentPrefs.freelanceSpecialties].slice(0, 8),
          preferredIndustries: currentPrefs.preferredIndustries,
          workArrangement,
          languages: currentPrefs.languages,
          compensationExpectation: currentPrefs.salaryExpectation,
          employmentTypes: currentPrefs.employmentTypes
            .map((item) => detectEmploymentType(item))
            .filter((item) => item !== 'unspecified'),
          locations: currentPrefs.locationPreference ? [currentPrefs.locationPreference] : [],
        },
        persist: false,
      });
      setItems(result.items || []);
      setMessage(result.searchMessage || listingStatusMessage('unknown'));
    } catch {
      setItems([]);
      setError("We couldn't complete your opportunity search. Please try again.");
      setMessage("We couldn't complete your opportunity search. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const persistActivity = async (next: ReturnType<typeof readOpportunityActivity>) => {
    setActivity(next);
    if (!user) return;
    const { error } = await updateProfile({
      career_roadmap: mergeOpportunityActivityIntoRoadmap((profile as { career_roadmap?: unknown } | null)?.career_roadmap, next),
    } as never);
    if (error) {
      toast.error('This action was kept on this device. It could not be saved to your account.');
    }
  };

  const saveItem = async (item: OpportunityItem) => {
    if (!user || savingId) return;
    setSavingId(item.id);
    try {
      const identity = normalizeOpportunityUrl(item.url);
      const existing = await supabase
        .from('apply_queue')
        .select('id, job_url')
        .eq('user_id', user.id)
        .limit(500);
      if (existing.error) {
        toast.error('The opportunity could not be saved.');
        return;
      }
      const already = (existing.data || []).some((row) => normalizeOpportunityUrl(row.job_url) === identity);
      if (already) {
        toast.success('This opportunity is already in your Apply Queue.');
        return;
      }
      const row = opportunityToQueueRow(item, user.id, crypto.randomUUID(), {
        skills,
        experience: String(profile?.experience || ''),
        profession: String(profile?.profession || profile?.onboarding_role || ''),
        hourlyRate: typeof profile?.hourly_rate === 'number' ? profile.hourly_rate : null,
      });
      const { error } = await supabase.from('apply_queue').insert(row);
      if (error && isUniqueViolation(error)) {
        toast.success('This opportunity is already in your Apply Queue.');
        return;
      }
      if (error) {
        toast.error('The opportunity could not be saved.');
        return;
      }
      toast.success('Saved to Apply Queue. Opening the listing does not mark it as applied.');
    } finally {
      setSavingId(null);
    }
  };

  const workArrangement = String(profile?.work_mode || '').toLowerCase();
  const arrangement = workArrangement.includes('remote') ? 'remote'
    : workArrangement.includes('hybrid') ? 'hybrid'
      : workArrangement.includes('site') || workArrangement.includes('office') ? 'onsite'
        : 'unspecified';
  let cvText = '';
  try { cvText = localStorage.getItem('sovereign_last_cv') || ''; } catch { /* storage unavailable */ }

  return (
    <AppShell user={user} plan={displayTier.id} creditsBalance={credits}>
      <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-8">
        <div>
          <h1 className="text-3xl font-semibold text-foreground">Opportunities</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Personalized job and freelance listings from the existing opportunity sources. Match notes are advisory estimates, not hiring probabilities.
          </p>
        </div>

        <div className="flex flex-col gap-3 md:flex-row">
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search title, skill, or keyword" />
          <select
            className="rounded-md border border-border bg-background px-3 py-2 text-sm"
            value={kind}
            onChange={(event) => setKind(event.target.value as 'all' | 'job' | 'freelance')}
          >
            <option value="all">Jobs and freelance</option>
            <option value="job">Jobs</option>
            <option value="freelance">Freelance projects</option>
          </select>
          <select
            className="rounded-md border border-border bg-background px-3 py-2 text-sm"
            value={workMode}
            onChange={(event) => setWorkMode(event.target.value as 'all' | 'remote' | 'hybrid' | 'onsite')}
          >
            <option value="all">Any work mode</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">Onsite</option>
          </select>
          <Button onClick={() => void search()} disabled={loading}>{loading ? 'Searching…' : 'Search opportunities'}</Button>
        </div>
        <div className="flex flex-col gap-3 md:flex-row">
          <Input value={locationFilter} onChange={(event) => setLocationFilter(event.target.value)} placeholder="Filter by location text when the listing includes it" />
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" checked={compensationOnly} onChange={(event) => setCompensationOnly(event.target.checked)} />
            Only listings with disclosed compensation
          </label>
        </div>

        <p className="text-sm text-muted-foreground">{message}</p>
        {readAlertPreferencesFromRoadmap((profile as { career_roadmap?: unknown } | null)?.career_roadmap).relevantOpportunities && items.length ? (
          <p className="text-xs text-muted-foreground">
            {items.length} listing{items.length === 1 ? '' : 's'} matched this search. This notice stays in the app and is not emailed.
          </p>
        ) : null}
        {error ? (
          <Button variant="outline" onClick={() => void search()}>Retry search</Button>
        ) : null}
        {prefs.targetTitles.length ? (
          <p className="text-xs text-muted-foreground">
            Using {resolvedPrefs.persistence === 'profile' ? 'account' : 'device'} target titles: {prefs.targetTitles.join(', ')}
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          <Link to="/career-change">Open career-change guidance</Link>
          {' · '}
          <Link to="/profile">Correct profile preferences</Link>
        </p>

        <div className="space-y-4">
          {paged.map((item) => {
            const relevance = evaluateOpportunityRelevance(
              normalizeOpportunityProfile({
                skills,
                profession: String(profile?.profession || profile?.onboarding_role || ''),
                experience: String(profile?.experience || ''),
                cvText,
                workArrangement: arrangement,
                secondaryRoles: [...prefs.targetTitles, ...prefs.freelanceSpecialties].slice(0, 8),
                preferredIndustries: prefs.preferredIndustries,
                languages: prefs.languages,
                compensationExpectation: prefs.salaryExpectation,
                employmentTypes: prefs.employmentTypes
                  .map((item) => detectEmploymentType(item))
                  .filter((item) => item !== 'unspecified'),
                locations: prefs.locationPreference ? [prefs.locationPreference] : [],
              }),
              item,
            );
            return (
              <article key={item.id} className="rounded-xl border border-border bg-card p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-medium text-foreground">{item.title}</h2>
                  <span className="text-xs uppercase tracking-wide text-muted-foreground">{listingKind(item)} · {item.platform}</span>
                </div>
                <p className="text-sm text-muted-foreground line-clamp-3">{item.description}</p>
                <p className="text-xs text-muted-foreground">{listingStatusMessage(item.listingStatus || 'unknown')}</p>
                <p className="text-xs text-muted-foreground">Source: {item.platform}{item.lastVerifiedAt ? ` · last checked ${item.lastVerifiedAt}` : ''}</p>
                <p className="text-xs text-muted-foreground">Compensation: {item.compensationDisplay || item.budget || 'Not disclosed by the employer.'}</p>
                {relevance.whyMatched?.length ? (
                  <p className="text-xs text-foreground">Why it matched: {relevance.whyMatched.join(' ')}</p>
                ) : null}
                {relevance.missingRequirements?.length ? (
                  <p className="text-xs text-muted-foreground">Possible gaps: {relevance.missingRequirements.join(', ')}</p>
                ) : null}
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button asChild variant="outline" size="sm">
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => user && void persistActivity(markOpportunityViewed(user.id, item.id))}
                    >
                      Open source listing
                    </a>
                  </Button>
                  <Button size="sm" onClick={() => void saveItem(item)} disabled={savingId === item.id}>
                    {savingId === item.id ? 'Saving…' : 'Save'}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => user && void persistActivity(dismissOpportunity(user.id, item.id))}>Dismiss</Button>
                  <Button size="sm" variant="outline" onClick={() => user && void persistActivity(reportOpportunity(user.id, item.id))}>Report irrelevant</Button>
                  <Button asChild size="sm" variant="outline">
                    <Link to="/cv-builder">Prepare CV</Link>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link to="/apply-queue">Open Apply Queue</Link>
                  </Button>
                </div>
              </article>
            );
          })}
          {!visible.length && !loading ? (
            <p className="text-sm text-muted-foreground">No opportunities are shown yet. Search after adding skills or a target role to your profile.</p>
          ) : null}
          {visible.length > pageSize ? (
            <div className="flex items-center gap-3 text-sm">
              <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</Button>
              <span className="text-muted-foreground">Page {currentPage} of {pageCount}</span>
              <Button variant="outline" size="sm" disabled={currentPage >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Next</Button>
            </div>
          ) : null}
        </div>

        {recentlyViewed.length ? (
          <div className="space-y-2">
            <h2 className="text-sm font-medium text-foreground">Recently viewed</h2>
            <ul className="text-xs text-muted-foreground space-y-1">
              {recentlyViewed.map((item) => (
                <li key={`viewed-${item.id}`}>{item.title}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}

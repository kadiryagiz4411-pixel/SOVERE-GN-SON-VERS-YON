import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '@/components/AppShell';
import { useSession } from '@/contexts/SessionContext';
import { useProfile } from '@/hooks/useProfile';
import { resolveRemainingCredits } from '@/lib/credits';
import { resolveCareerPreferences } from '@/lib/careerProfile';
import { buildCareerChangeGuidance } from '@/lib/careerChange';

export default function CareerChange() {
  const { user, displayTier } = useSession();
  const { profile } = useProfile(user);
  const credits = resolveRemainingCredits(profile);
  const prefs = resolveCareerPreferences(profile as { career_roadmap?: unknown } | null, user?.id);
  const guidance = useMemo(() => buildCareerChangeGuidance({
    profession: String((profile as { profession?: string | null } | null)?.profession || profile?.onboarding_role || ''),
    skills: profile?.skills,
    experience: profile?.experience,
    preferences: prefs.preferences,
  }), [prefs.preferences, profile]);

  return (
    <AppShell user={user} plan={displayTier.id} creditsBalance={credits}>
      <div className="mx-auto max-w-3xl space-y-6 p-4 md:p-8">
        <div>
          <h1 className="text-3xl font-semibold text-foreground">Career-change guidance</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            This page uses your saved profile and preferences. It does not invent qualifications or predict hiring.
          </p>
        </div>
        <section className="rounded-xl border border-border bg-card p-4 space-y-2">
          <p className="text-sm"><span className="text-muted-foreground">Current direction:</span> {guidance.currentDirection || 'Not set'}</p>
          <p className="text-sm"><span className="text-muted-foreground">Target direction:</span> {guidance.targetDirection || 'Not set'}</p>
          <p className="text-sm text-muted-foreground">{guidance.progress.label}</p>
          <p className="text-xs text-muted-foreground">
            Preference source: {prefs.persistence === 'profile' ? 'account profile' : 'this device until you save the profile'}
          </p>
        </section>
        <section className="rounded-xl border border-border bg-card p-4 space-y-2">
          <h2 className="text-sm font-medium">Transferable skills already on your profile</h2>
          <p className="text-sm text-muted-foreground">{guidance.transferableSkills.join(', ') || 'No saved skills yet.'}</p>
        </section>
        <section className="rounded-xl border border-border bg-card p-4 space-y-2">
          <h2 className="text-sm font-medium">Suggested development areas</h2>
          <p className="text-sm text-muted-foreground">{guidance.suggestedDevelopment.join(', ') || 'No skills-to-develop are saved yet.'}</p>
        </section>
        {guidance.missingFromProfile.length ? (
          <section className="rounded-xl border border-border bg-card p-4 space-y-2">
            <h2 className="text-sm font-medium">Profile gaps</h2>
            <ul className="text-sm text-muted-foreground list-disc pl-5">
              {guidance.missingFromProfile.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </section>
        ) : null}
        <section className="rounded-xl border border-border bg-card p-4 space-y-2">
          <h2 className="text-sm font-medium">Related opportunity search</h2>
          <p className="text-sm text-muted-foreground">
            {guidance.opportunityQuery
              ? `Search Opportunities with “${guidance.opportunityQuery}” using the same career profile.`
              : 'Add a target direction or title before searching related opportunities.'}
          </p>
        </section>
        <ul className="text-xs text-muted-foreground space-y-1">
          {guidance.notes.map((note) => <li key={note}>{note}</li>)}
        </ul>
        <div className="flex flex-wrap gap-3 text-sm">
          <Link to="/profile">Update career profile</Link>
          <Link to="/opportunities">Search related opportunities</Link>
          <Link to="/cv-builder">Adapt a CV</Link>
        </div>
      </div>
    </AppShell>
  );
}

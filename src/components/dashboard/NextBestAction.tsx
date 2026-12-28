import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { nextBestActions, pipelineStats } from '@/lib/applicationPipeline';
import { useProfile } from '@/hooks/useProfile';
import { useSession } from '@/contexts/SessionContext';

export function NextBestAction() {
  const { user } = useSession();
  const { profile } = useProfile(user);
  const [actions, setActions] = useState<Array<{ label: string; href: string }>>([]);

  useEffect(() => {
    if (!user?.id) {
      setActions([]);
      return;
    }
    let cancelled = false;
    const load = async () => {
      const [{ count }, { data: apps }] = await Promise.all([
        supabase.from('apply_queue').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
        supabase.from('applications').select('id, status, job_title, notes').eq('user_id', user.id),
      ]);
      if (cancelled) return;
      const records = Array.isArray(apps) ? apps : [];
      const stats = pipelineStats(records);
      const portfolioProjects = (profile as { portfolio_projects?: unknown[] } | null)?.portfolio_projects;
      const hasPortfolio = Array.isArray(portfolioProjects) && portfolioProjects.length > 0;
      const unanswered = records.filter((row) => {
        const status = String(row.status || '');
        return status === 'applied' || status === 'waiting' || status === 'awaiting';
      }).length;
      setActions(nextBestActions({
        hasRole: Boolean(profile?.onboarding_role || (profile as { profession_cluster?: string } | null)?.profession_cluster || (profile?.skills || []).length),
        opportunityCount: Number(count || 0),
        followUpsDue: stats.followUpsDue,
        interviews: stats.interviews,
        portfolioMissing: !hasPortfolio,
        unanswered,
      }));
    };
    void load();
    return () => { cancelled = true; };
  }, [user?.id, profile]);

  if (!actions.length) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-4" data-testid="next-best-action">
      <h2 className="text-sm font-semibold text-foreground mb-2">Next useful step</h2>
      <ul className="space-y-2">
        {actions.map((action) => (
          <li key={action.label}>
            <Link to={action.href} className="text-sm text-primary hover:underline">{action.label}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

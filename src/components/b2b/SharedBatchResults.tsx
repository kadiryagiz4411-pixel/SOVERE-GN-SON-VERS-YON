import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useSession } from '@/contexts/SessionContext';
import { useLanguage } from '@/i18n/LanguageContext';
import { fetchOrgTeam, orgMessage, type OrgLanguage, type OrgTeamMember } from '@/lib/organization';

/**
 * Batch evaluation results shared inside one organization.
 *
 * Ownership model (see section 10 of the organization migration): a batch belongs to its uploader (user_id) and,
 * when the uploader was a member at upload time, to the organization (organization_id, set by the database).
 * Row-level security lets every member of that organization READ the batch, its candidates and evaluations; only the
 * uploader can change or delete it. Batches uploaded before joining stay private and never appear here.
 * Nothing in this component bypasses RLS: it reads with the signed-in user's own session.
 */

interface BatchRow {
  id: string;
  user_id: string | null;
  file_name: string;
  status: string | null;
  total_candidates: number | null;
  created_at: string | null;
}

interface EvaluationRow {
  id: string;
  overall_score: number | null;
  rank_position: number;
  recommendation: string | null;
  why_this_candidate: string;
  key_strengths: string[] | null;
  missing_skills: string[] | null;
  batch_candidates: { full_name: string; title: string | null } | null;
}

const COPY = {
  tr: {
    title: 'Ekip toplu değerlendirmeleri',
    note: 'Kuruluşa katıldıktan sonra yüklenen toplu değerlendirmeler tüm üyeler tarafından görüntülenebilir. Yalnızca yükleyen kişi değiştirebilir veya silebilir.',
    empty: 'Henüz paylaşılan bir toplu değerlendirme yok.',
    you: 'Siz',
    colleague: 'Ekip arkadaşı',
    candidates: 'aday',
    open: 'Sonuçları göster',
    close: 'Kapat',
    score: 'Puan',
    loadFailed: 'Toplu değerlendirmeler yüklenemedi.',
    noResults: 'Bu toplu değerlendirmede sonuç yok.',
  },
  en: {
    title: 'Team batch evaluations',
    note: 'Batch evaluations uploaded after joining the organization are visible to every member. Only the uploader can change or delete them.',
    empty: 'No shared batch evaluations yet.',
    you: 'You',
    colleague: 'Teammate',
    candidates: 'candidates',
    open: 'Show results',
    close: 'Close',
    score: 'Score',
    loadFailed: 'Batch evaluations could not be loaded.',
    noResults: 'This batch has no results.',
  },
};

export function SharedBatchResults() {
  const { user } = useSession();
  const { language } = useLanguage();
  const lang: OrgLanguage = language === 'tr' ? 'tr' : 'en';
  const t = COPY[lang];

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [team, setTeam] = useState<OrgTeamMember[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [rows, setRows] = useState<EvaluationRow[]>([]);
  const [loadingRows, setLoadingRows] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [{ data, error: batchError }, teamResult] = await Promise.all([
      supabase
        .from('batch_uploads')
        .select('id, user_id, file_name, status, total_candidates, created_at')
        .eq('status', 'completed')
        .order('created_at', { ascending: false })
        .limit(50),
      fetchOrgTeam(),
    ]);
    if (batchError) {
      setError(t.loadFailed);
      setLoading(false);
      return;
    }
    setBatches((data ?? []) as BatchRow[]);
    setTeam(teamResult.errorCode ? [] : teamResult.team);
    setLoading(false);
  }, [t.loadFailed]);

  useEffect(() => {
    void load();
  }, [load]);

  const names = useMemo(() => new Map(team.map((m) => [m.user_id, m.full_name || m.email || ''])), [team]);

  const openBatch = async (id: string) => {
    if (openId === id) {
      setOpenId(null);
      return;
    }
    setOpenId(id);
    setLoadingRows(true);
    const { data, error: rowError } = await supabase
      .from('batch_evaluations')
      .select('id, overall_score, rank_position, recommendation, why_this_candidate, key_strengths, missing_skills, batch_candidates(full_name, title)')
      .eq('batch_id', id)
      .order('rank_position', { ascending: true });
    setRows(rowError ? [] : ((data ?? []) as unknown as EvaluationRow[]));
    setLoadingRows(false);
  };

  if (loading) {
    return (
      <div className="flex justify-center p-8">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="shared-batch-results">
      <div>
        <h3 className="flex items-center gap-2 text-base font-semibold text-slate-200">
          <Users className="h-4 w-4 text-violet-400" /> {t.title}
        </h3>
        <p className="mt-1 text-xs text-slate-500">{t.note}</p>
      </div>

      {error && <p className="text-sm text-red-400">{error || orgMessage('unknown', lang)}</p>}
      {!error && batches.length === 0 && <p className="text-sm text-slate-500">{t.empty}</p>}

      <ul className="space-y-2">
        {batches.map((b) => {
          const mine = b.user_id === user?.id;
          const who = mine ? t.you : names.get(b.user_id ?? '') || t.colleague;
          return (
            <li key={b.id} className="rounded-xl border border-slate-800 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-200">{b.file_name}</p>
                  <p className="text-xs text-slate-500">
                    {who} · {b.total_candidates ?? 0} {t.candidates}
                    {b.created_at ? ` · ${new Date(b.created_at).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-US')}` : ''}
                  </p>
                </div>
                <button type="button" onClick={() => void openBatch(b.id)} className="text-xs text-violet-400 hover:underline">
                  {openId === b.id ? t.close : t.open}
                </button>
              </div>
              {openId === b.id && (
                <div className="mt-3 space-y-2 border-t border-slate-800 pt-3">
                  {loadingRows ? (
                    <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  ) : rows.length === 0 ? (
                    <p className="text-xs text-slate-500">{t.noResults}</p>
                  ) : (
                    rows.map((r) => (
                      <div key={r.id} className="rounded-lg bg-slate-800/40 p-2 text-xs text-slate-300">
                        <div className="flex justify-between gap-2">
                          <span className="font-medium">
                            #{r.rank_position} {r.batch_candidates?.full_name ?? '—'}
                            {r.batch_candidates?.title ? ` · ${r.batch_candidates.title}` : ''}
                          </span>
                          <span>
                            {t.score}: {r.overall_score ?? '—'} {r.recommendation ? `· ${r.recommendation}` : ''}
                          </span>
                        </div>
                        {r.why_this_candidate && <p className="mt-1 text-slate-400">{r.why_this_candidate}</p>}
                      </div>
                    ))
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default SharedBatchResults;

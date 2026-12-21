import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useSession } from '@/contexts/SessionContext';
import { useLanguage } from '@/i18n/LanguageContext';
import { fetchOrgTeam, orgMessage, type OrgLanguage, type OrgTeamMember } from '@/lib/organization';
import { readStoredReport } from '@/lib/b2b/evidenceReport';
import EvidenceReportView from '@/components/b2b/EvidenceReportView';

/**
 * Batch document reports shared inside one organization.
 *
 * Ownership model (see section 10 of the organization migration): a batch belongs to its uploader (user_id) and,
 * when the uploader was a member at upload time, to the organization (organization_id, set by the database).
 * Row-level security lets every member of that organization READ the batch and its documents; only the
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

interface DocumentRow {
  id: string;
  full_name: string;
  title: string | null;
  raw_data: Record<string, unknown> | null;
}

const COPY = {
  tr: {
    title: 'Ekip toplu belge raporları',
    note: 'Kuruluşa katıldıktan sonra yüklenen toplu belge raporları tüm üyeler tarafından görüntülenebilir. Yalnızca yükleyen kişi değiştirebilir veya silebilir.',
    empty: 'Henüz paylaşılan bir toplu belge raporu yok.',
    you: 'Siz',
    colleague: 'Ekip arkadaşı',
    candidates: 'belge',
    open: 'Raporları göster',
    close: 'Kapat',
    legacy: 'Bu belge, belge raporlarından önce işlendi; gösterilecek rapor yok.',
    loadFailed: 'Toplu belge raporları yüklenemedi.',
    noResults: 'Bu toplu işlemde belge yok.',
  },
  en: {
    title: 'Team batch document reports',
    note: 'Batch document reports uploaded after joining the organization are visible to every member. Only the uploader can change or delete them.',
    empty: 'No shared batch document reports yet.',
    you: 'You',
    colleague: 'Teammate',
    candidates: 'documents',
    open: 'Show reports',
    close: 'Close',
    legacy: 'This document was processed before document reports existed; there is no report to show.',
    loadFailed: 'Batch document reports could not be loaded.',
    noResults: 'This batch has no documents.',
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
  const [rows, setRows] = useState<DocumentRow[]>([]);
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
      .from('batch_candidates')
      .select('id, full_name, title, raw_data')
      .eq('batch_id', id);
    setRows(rowError ? [] : ((data ?? []) as unknown as DocumentRow[]));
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
                    rows.map((r) => {
                      const report = readStoredReport(r.raw_data);
                      return (
                        <div key={r.id} className="rounded-lg bg-slate-800/40 p-2 text-xs text-slate-300">
                          <p className="font-medium">
                            {r.full_name}
                            {r.title ? ` · ${r.title}` : ''}
                          </p>
                          <div className="mt-2">
                            {report ? <EvidenceReportView report={report} /> : <p className="text-slate-400">{t.legacy}</p>}
                          </div>
                        </div>
                      );
                    })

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

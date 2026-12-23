import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useSession } from '@/contexts/SessionContext';
import { useLanguage } from '@/i18n/LanguageContext';
import { fetchOrgTeam, orgMessage, type OrgLanguage, type OrgTeamMember } from '@/lib/organization';
import { readStoredReport } from '@/lib/b2b/evidenceReport';
import EvidenceReportView from '@/components/b2b/EvidenceReportView';
import { deleteBatchUpload } from '@/services/b2bEvaluationEngine';
import { DocumentDeletionError } from '@/services/b2b/documentDeletion';
import { logComplianceEvent } from '@/lib/complianceAudit';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from 'sonner';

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
    del: 'Toplu işlemi sil',
    delTitle: 'Bu toplu işlem ve raporları silinsin mi?',
    delBody: 'Yüklediğiniz bu toplu işlemdeki tüm belgeler, raporlar ve bu işleme bağlı paylaşım bağlantıları kalıcı olarak silinir. Bu geri alınamaz.',
    delConfirm: 'Kalıcı olarak sil',
    delCancel: 'Vazgeç',
    deleted: 'Toplu işlem silindi.',
    gone: 'Bu toplu işlem zaten silinmiş veya size ait değil.',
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
    del: 'Delete batch',
    delTitle: 'Delete this batch and its reports?',
    delBody: 'Every document in this batch you uploaded, its reports and any share links to it are permanently deleted. This cannot be undone.',
    delConfirm: 'Delete permanently',
    delCancel: 'Cancel',
    deleted: 'Batch deleted.',
    gone: 'This batch was already deleted or is not yours.',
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
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const confirmDelete = async () => {
    if (!deleteId) return;
    setDeleting(true);
    try {
      const outcome = await deleteBatchUpload(deleteId);
      void logComplianceEvent({ action: 'delete_batch', resource_type: 'batch_upload', resource_id: deleteId, metadata: { outcome: outcome.status } });
      toast[outcome.status === 'deleted' ? 'success' : 'info'](outcome.status === 'deleted' ? t.deleted : t.gone);
      setDeleteId(null);
      setOpenId(null);
      await load();
    } catch (err) {
      void logComplianceEvent({ action: 'delete_batch_failed', resource_type: 'batch_upload', resource_id: deleteId, metadata: { error_code: err instanceof DocumentDeletionError ? err.code : 'unknown' } });
      toast.error(err instanceof DocumentDeletionError ? err.message : t.loadFailed);
    } finally {
      setDeleting(false);
    }
  };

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
                <div className="flex items-center gap-3">
                  {mine && (
                    <button type="button" onClick={() => setDeleteId(b.id)} className="text-xs text-red-400 hover:underline">
                      {t.del}
                    </button>
                  )}
                  <button type="button" onClick={() => void openBatch(b.id)} className="text-xs text-violet-400 hover:underline">
                    {openId === b.id ? t.close : t.open}
                  </button>
                </div>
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

      <AlertDialog open={deleteId !== null} onOpenChange={(open) => { if (!open && !deleting) setDeleteId(null); }}>
        <AlertDialogContent className="border-slate-700 bg-slate-900 text-slate-200">
          <AlertDialogHeader>
            <AlertDialogTitle>{t.delTitle}</AlertDialogTitle>
            <AlertDialogDescription className="text-slate-400">{t.delBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting} className="border-slate-700 bg-slate-800 text-slate-300">{t.delCancel}</AlertDialogCancel>
            <AlertDialogAction disabled={deleting} onClick={(e) => { e.preventDefault(); void confirmDelete(); }} className="bg-red-600 text-white hover:bg-red-500">
              {t.delConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default SharedBatchResults;

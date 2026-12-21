import { useState } from 'react';
import { Database, Search, Shield, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { fetchDocumentLibrary, searchDocuments, type DocumentSearchHit } from '@/services/b2b/documentSearch';
import { logComplianceEvent, downloadComplianceExport, fetchComplianceLogs } from '@/lib/complianceAudit';
import { exportReportRowsCsv, exportReportRowsExcel } from '@/lib/export-utils';
import { buildReportExportRows } from '@/utils/b2bExport';
import { toast } from 'sonner';
import { FeatureGuard } from '@/components/auth/FeatureGuard';

/**
 * Document library search: a literal text search over the organization's document reports.
 * Results are in upload order with the text that matched. No score, no rank, no category.
 */
export function TalentPoolPanel() {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<DocumentSearchHit[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);

  const search = async () => {
    const q = query.trim();
    if (q.length < 2) return;
    setBusy(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const { data: profile } = user
        ? await supabase.from('profiles').select('org_id').or(`user_id.eq.${user.id},id.eq.${user.id}`).maybeSingle()
        : { data: null };
      const orgId = (profile as { org_id?: string | null } | null)?.org_id;
      if (!orgId) {
        // Documents belong to an organization. Without one there is nothing to search, and saying so beats an empty table.
        setHits([]);
        setSearched(false);
        toast.error('Connect your account to an organization first (Organization page) to search its documents.');
        return;
      }
      const library = await fetchDocumentLibrary(orgId);
      setHits(searchDocuments(library, q));
      setSearched(true);
      void logComplianceEvent({ action: 'document_library_search', resource_type: 'document_library', metadata: { query: q } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setBusy(false);
    }
  };

  const exportRows = buildReportExportRows(hits.map((h) => h.record));

  return (
    <FeatureGuard feature="talent_pool">
      <div className="p-6 max-w-6xl mx-auto space-y-5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="text-xs uppercase tracking-widest text-yellow-400 font-semibold">Enterprise</p>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Database className="w-6 h-6 text-yellow-400" /> Document Library
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Text search across your document reports. Results are listed by upload date, with the matching text. They are not ranked or scored.
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" disabled={exportRows.length === 0} onClick={() => exportReportRowsCsv(exportRows)}>
              <Download className="w-4 h-4 mr-2" /> CSV
            </Button>
            <Button variant="outline" disabled={exportRows.length === 0} onClick={() => void exportReportRowsExcel(exportRows)}>
              <Download className="w-4 h-4 mr-2" /> Excel
            </Button>
            <Button variant="outline" onClick={async () => downloadComplianceExport(await fetchComplianceLogs())}>
              <Shield className="w-4 h-4 mr-2" /> GDPR / KVKK
            </Button>
          </div>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder='e.g. "Supabase" or "AWS certified"'
            aria-label="Search document reports"
            onKeyDown={(e) => e.key === 'Enter' && void search()}
          />
          <Button type="button" onClick={() => void search()} disabled={busy || query.trim().length < 2}>
            <Search className="w-4 h-4 mr-2" /> Search
          </Button>
        </div>
        <div className="rounded-2xl border border-border overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground border-b border-border">
                <th className="p-3">Document</th>
                <th className="p-3">Matching text from the document</th>
                <th className="p-3">Uploaded</th>
              </tr>
            </thead>
            <tbody>
              {hits.length === 0 ? (
                <tr>
                  <td colSpan={3} className="p-10 text-center text-muted-foreground">
                    {searched ? 'No document report contains this text.' : 'Enter a word or phrase to search the document reports.'}
                  </td>
                </tr>
              ) : hits.map(({ record, excerpts }) => (
                <tr key={record.id} className="border-t border-border/60 align-top">
                  <td className="p-3 font-medium">{record.candidate_name}</td>
                  <td className="p-3 text-muted-foreground">
                    {excerpts.map((x, i) => <p key={i} className="italic">“{x}”</p>)}
                  </td>
                  <td className="p-3 whitespace-nowrap">{new Date(record.created_at).toLocaleDateString('en-GB')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </FeatureGuard>
  );
}

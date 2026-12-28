/**
 * DocumentGrid.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Grid of analyzed documents in the order they were found in the uploaded file. The customer can search the
 * documents and order them by name or by position in the file. There is no ordering by suitability, no filter by
 * category and no export of per-person totals.
 */

import { useState, useMemo } from 'react';
import { FileText, Download, Search, SlidersHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DocumentCard } from './DocumentCard';
import { DocumentDrawer } from './DocumentDrawer';
import type { AnalyzedDocument } from '@/lib/schemas/candidate';
import { searchReport, reportToRows } from '@/lib/b2b/evidenceReport';
import { csvQuotedCell } from '@/lib/spreadsheetSafe';

interface DocumentGridProps {
  documents: AnalyzedDocument[];
  batchName?: string;
  className?: string;
}

type OrderKey = 'file' | 'name';

/** Long-format CSV: one row per finding. No per-person totals. */
export function documentsToCsv(documents: AnalyzedDocument[]): string {
  const esc = (v: string) => csvQuotedCell(v);
  const lines = [['Document', 'Section', 'Item', 'Finding', 'Excerpt from document'].map(esc).join(',')];
  for (const d of documents) {
    for (const r of reportToRows(d.report)) {
      lines.push([d.report.documentLabel || d.fullName, r.section, r.item, r.status, r.excerpt].map(esc).join(','));
    }
  }
  return lines.join('\n');
}

function downloadCsv(documents: AnalyzedDocument[], batchName: string) {
  const blob = new Blob(['\uFEFF' + documentsToCsv(documents)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `document-analysis-${batchName.replace(/[^a-z0-9]/gi, '-')}-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function DocumentGrid({ documents, batchName = 'batch', className }: DocumentGridProps) {
  const [selected, setSelected] = useState<AnalyzedDocument | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [order, setOrder] = useState<OrderKey>('file');

  const visible = useMemo(() => {
    let result = [...documents];
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      result = result.filter(d =>
        d.fullName.toLowerCase().includes(q) ||
        (d.title ?? '').toLowerCase().includes(q) ||
        (d.location ?? '').toLowerCase().includes(q) ||
        (d.skills ?? []).some(s => s.toLowerCase().includes(q)) ||
        searchReport(d.report, q).length > 0,
      );
    }
    if (order === 'name') result.sort((a, b) => a.fullName.localeCompare(b.fullName));
    return result;
  }, [documents, searchQuery, order]);

  if (documents.length === 0) return null;

  return (
    <div className={cn('space-y-5', className)}>
      <div className="rounded-xl border border-border bg-card p-4 flex flex-wrap gap-4 items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-primary/15 flex items-center justify-center">
            <FileText className="w-4 h-4 text-primary" />
          </div>
          <div>
            <p className="text-sm font-semibold text-foreground">{documents.length} documents analyzed</p>
            <p className="text-xs text-muted-foreground">Each report lists what the document states. Reports do not assess or rank people.</p>
          </div>
        </div>
        <Button size="sm" variant="outline" className="gap-1.5 text-xs" onClick={() => downloadCsv(documents, batchName)}>
          <Download className="w-3.5 h-3.5" /> Export reports (CSV)
        </Button>
      </div>

      <div className="flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search name, skill or report text…"
            aria-label="Search documents"
            className="pl-8 h-9 text-sm"
          />
        </div>
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span className="mr-1">Order:</span>
          {([['file', 'Order in file'], ['name', 'Name A–Z']] as Array<[OrderKey, string]>).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setOrder(k)}
              className={cn('px-2.5 py-1 rounded-lg transition-colors', order === k ? 'bg-primary/15 text-primary font-medium' : 'hover:bg-accent')}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground text-sm">No documents match your search.</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {visible.map(doc => (
            <DocumentCard
              key={doc.id}
              document={doc}
              onOpenReport={(d) => { setSelected(d); setDrawerOpen(true); }}
            />
          ))}
        </div>
      )}

      <DocumentDrawer document={selected} open={drawerOpen} onClose={() => setDrawerOpen(false)} />
    </div>
  );
}

export default DocumentGrid;

/**
 * DocumentDrawer.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Slide-over panel with the document report of one analyzed CV.
 */

import { X, MapPin, Briefcase, Mail } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { AnalyzedDocument } from '@/lib/schemas/candidate';
import EvidenceReportView from '@/components/b2b/EvidenceReportView';
import { DocumentAvatar } from './DocumentCard';

interface DocumentDrawerProps {
  document: AnalyzedDocument | null;
  open: boolean;
  onClose: () => void;
}

export function DocumentDrawer({ document, open, onClose }: DocumentDrawerProps) {
  if (!document) return null;
  const { fullName, title, email, location, experienceYears, photoUrl, summary, education, report } = document;

  return (
    <>
      {open && <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm" onClick={onClose} />}

      <div className={cn(
        'fixed right-0 top-0 bottom-0 z-50 w-full max-w-lg bg-card border-l border-border shadow-2xl flex flex-col transition-transform duration-300',
        open ? 'translate-x-0' : 'translate-x-full',
      )}>
        <div className="flex items-start justify-between p-5 border-b border-border shrink-0">
          <div className="flex items-center gap-3">
            <DocumentAvatar name={fullName} photoUrl={photoUrl} />
            <div>
              <p className="font-bold text-foreground">{fullName}</p>
              <p className="text-sm text-muted-foreground">{title || 'Title not stated'}</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-accent transition-colors">
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>

        <ScrollArea className="flex-1">
          <div className="p-5 space-y-6">
            <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
              {location && <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{location}</span>}
              {experienceYears > 0 && <span className="flex items-center gap-1"><Briefcase className="w-3 h-3" />{experienceYears} years stated</span>}
              {email && <span className="flex items-center gap-1"><Mail className="w-3 h-3" />{email}</span>}
            </div>

            {summary && (
              <div>
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-1.5">Summary as stated</p>
                <p className="text-sm text-foreground/80 leading-relaxed">{summary}</p>
              </div>
            )}
            {education && (
              <div>
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-1.5">Education as stated</p>
                <p className="text-sm text-foreground/80">{education}</p>
              </div>
            )}

            <EvidenceReportView report={report} />
          </div>
        </ScrollArea>
      </div>
    </>
  );
}

export default DocumentDrawer;

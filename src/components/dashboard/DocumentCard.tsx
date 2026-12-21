/**
 * DocumentCard.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Card for one analyzed CV document. It shows what the document states about itself (name, title, stated skills)
 * and opens the document report. No score, no position number, no category, no approve / reject action.
 */

import { useState } from 'react';
import { MapPin, Briefcase, Mail, FileSearch } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface DocumentLike {
  fullName: string;
  title?: string;
  location?: string;
  experienceYears?: number;
  photoUrl?: string;
  email?: string;
  skills?: string[];
  analysisSource?: 'ai' | 'text_match';
}

// ─── Avatar ───────────────────────────────────────────────────────────────────

export function DocumentAvatar({ name, photoUrl, size = 'md' }: { name: string; photoUrl?: string; size?: 'sm' | 'md' }) {
  const [failed, setFailed] = useState(false);
  const initials = name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const s = size === 'md' ? 'w-12 h-12 text-base' : 'w-9 h-9 text-sm';
  const safeSrc = String(photoUrl ?? '').trim();
  const canLoad = Boolean(safeSrc) && /^(https?:|data:|blob:|\/)/i.test(safeSrc) && !failed;
  if (canLoad) {
    return (
      <img
        src={safeSrc}
        alt={name}
        className={cn('rounded-full object-cover shrink-0 border border-zinc-800 bg-zinc-950', s)}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div className={cn('rounded-full border border-zinc-800 bg-zinc-950 text-zinc-100 font-bold flex items-center justify-center shrink-0', s)}>
      {initials || '?'}
    </div>
  );
}

// ─── Component ────────────────────────────────────────────────────────────────

export function DocumentCard<T extends DocumentLike>({
  document,
  onOpenReport,
}: {
  document: T;
  onOpenReport?: (document: T) => void;
}) {
  const { fullName, title, location, experienceYears, photoUrl, email, skills, analysisSource } = document;

  return (
    <div className="relative flex flex-col rounded-2xl border border-border bg-card overflow-hidden">
      <div className="flex items-center gap-3 p-4 pb-3 min-w-0">
        <DocumentAvatar name={fullName} photoUrl={photoUrl} />
        <div className="min-w-0">
          <p className="font-semibold text-foreground truncate text-sm leading-tight">{fullName}</p>
          <p className="text-xs text-muted-foreground truncate mt-0.5">{title || 'Title not stated'}</p>
        </div>
      </div>

      <div className="px-4 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {location && (
          <span className="flex items-center gap-1"><MapPin className="w-3 h-3 shrink-0" /> {location}</span>
        )}
        {!!experienceYears && experienceYears > 0 && (
          <span className="flex items-center gap-1"><Briefcase className="w-3 h-3 shrink-0" /> {experienceYears}y stated</span>
        )}
        {email && (
          <span className="flex items-center gap-1 truncate max-w-[140px]"><Mail className="w-3 h-3 shrink-0" /> {email}</span>
        )}
      </div>

      {skills && skills.length > 0 && (
        <div className="px-4 mt-3">
          <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-1.5">Skills stated</p>
          <div className="flex flex-wrap gap-1">
            {skills.slice(0, 6).map((skill, i) => (
              <Badge key={i} variant="secondary" className="text-[10px] px-1.5 py-0 h-5">{skill}</Badge>
            ))}
            {skills.length > 6 && (
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-5 text-muted-foreground">+{skills.length - 6}</Badge>
            )}
          </div>
        </div>
      )}

      {analysisSource === 'text_match' && (
        <p className="px-4 mt-3 text-[10px] text-muted-foreground" title="AI extraction was not available for this document. Its report was built by searching the document text.">
          Text search only
        </p>
      )}

      <div className="mt-auto p-4 pt-3 flex flex-wrap gap-2 border-t border-border/60 mt-4">
        {onOpenReport && (
          <Button size="sm" variant="outline" className="flex-1 min-w-0 h-8 text-xs gap-1" onClick={() => onOpenReport(document)}>
            <FileSearch className="w-3 h-3" /> Document report
          </Button>
        )}
      </div>
    </div>
  );
}

export default DocumentCard;

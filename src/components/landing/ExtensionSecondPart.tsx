import { useCallback, useRef, useState } from 'react';
import { FileUp, Gauge, CheckCircle2 } from 'lucide-react';
import { DocumentDropzone } from '@/components/upload/DocumentDropzone';
import { toast } from 'sonner';
import { useSession } from '@/contexts/SessionContext';
import { supabase } from '@/integrations/supabase/client';
import { profileByAuthId } from '@/lib/profileQuery';

type ImportStatus =
  | 'Ready'
  | 'Importing...'
  | 'Successfully imported.'
  | 'Error: Invalid file format.';

const IMPORT_STORAGE_KEY = 'sovereign_imported_workspace';

function parseCsv(text: string): Record<string, string>[] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const split = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
        continue;
      }
      if (ch === ',' && !inQuotes) {
        cells.push(current.trim());
        current = '';
        continue;
      }
      current += ch;
    }
    cells.push(current.trim());
    return cells;
  };

  const headers = split(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
  if (!headers.length || headers.every((h) => !h)) return [];

  return lines.slice(1).map((line) => {
    const values = split(line);
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      if (header) row[header] = values[index] ?? '';
    });
    return row;
  });
}

function normalizePayload(raw: unknown): {
  records: Record<string, unknown>[];
  profile?: Record<string, unknown>;
} {
  if (Array.isArray(raw)) {
    return { records: raw.filter((item) => item && typeof item === 'object') as Record<string, unknown>[] };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.records)) {
      return {
        records: obj.records.filter((item) => item && typeof item === 'object') as Record<string, unknown>[],
        profile: obj.profile && typeof obj.profile === 'object'
          ? (obj.profile as Record<string, unknown>)
          : obj,
      };
    }
    if (Array.isArray(obj.data)) {
      return {
        records: obj.data.filter((item) => item && typeof item === 'object') as Record<string, unknown>[],
        profile: obj.profile && typeof obj.profile === 'object'
          ? (obj.profile as Record<string, unknown>)
          : undefined,
      };
    }
    return { records: [obj], profile: obj };
  }
  throw new Error('invalid');
}

function toSkillsArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  const text = String(value ?? '').trim();
  if (!text) return [];
  return text.split(/[,;|]/).map((part) => part.trim()).filter(Boolean);
}

async function applyImportedProfile(
  profile: Record<string, unknown> | undefined,
  userId: string | null | undefined,
) {
  if (!profile || typeof window === 'undefined') return;

  const skillsRaw = profile.skills ?? profile.primary_skills ?? '';
  const skillsList = toSkillsArray(skillsRaw);
  const skillsText = skillsList.join(', ');
  const email = String(profile.email ?? profile.account_email ?? '').trim();
  const summary = String(
    profile.summary ?? profile.experience ?? profile.bio ?? profile.cv ?? profile.resume ?? '',
  ).trim();
  const fullName = String(profile.full_name ?? profile.name ?? profile.fullName ?? '').trim();
  const hourlyRaw = profile.hourly_rate ?? profile.hourlyRate ?? '';
  const hourlyNum = Number.parseFloat(String(hourlyRaw).replace(/[^0-9.]/g, ''));
  const hourly = Number.isFinite(hourlyNum) ? hourlyNum : null;

  try {
    if (skillsText) localStorage.setItem('sovereign_profile_skills', skillsText);
    if (email) localStorage.setItem('sovereign_profile_email', email);
    if (summary) localStorage.setItem('sovereign_default_cv_text', summary);
    if (hourly != null) localStorage.setItem('sovereign_profile_hourly_rate', String(hourly));
  } catch {
    /* private mode */
  }

  if (userId) {
    const updates: Record<string, unknown> = {};
    if (skillsList.length) updates.skills = skillsList;
    if (summary) {
      updates.experience = summary;
      updates.bio = summary;
    }
    if (fullName) updates.full_name = fullName;
    if (hourly != null) updates.hourly_rate = hourly;

    if (Object.keys(updates).length) {
      try {
        await profileByAuthId(supabase.from('profiles').update(updates), userId);
      } catch {
        /* keep local import even if remote sync fails */
      }
    }
  }

  try {
    window.dispatchEvent(
      new CustomEvent('sovereign:workspace-imported', {
        detail: { profile, at: Date.now() },
      }),
    );
    window.dispatchEvent(new CustomEvent('sovereign:profile-updated'));
  } catch {
    /* ignore */
  }
}

export function ExtensionSecondPart() {
  const { user } = useSession();
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<ImportStatus>('Ready');
  const [recordCount, setRecordCount] = useState(0);

  const handleFile = useCallback((file: File | null | undefined) => {
    if (!file) return;
    const name = file.name.toLowerCase();
    const isJson = name.endsWith('.json') || file.type.includes('json');
    const isCsv = name.endsWith('.csv') || file.type.includes('csv');
    if (!isJson && !isCsv) {
      setStatus('Error: Invalid file format.');
      return;
    }

    setStatus('Importing...');
    const reader = new FileReader();
    reader.onerror = () => setStatus('Error: Invalid file format.');
    reader.onload = () => {
      void (async () => {
        try {
          const text = String(reader.result ?? '');
          if (!text.trim()) {
            setStatus('Error: Invalid file format.');
            return;
          }

          let payload: { records: Record<string, unknown>[]; profile?: Record<string, unknown> };
          if (isCsv) {
            const rows = parseCsv(text);
            if (!rows.length) {
              setStatus('Error: Invalid file format.');
              return;
            }
            payload = { records: rows, profile: rows[0] };
          } else {
            payload = normalizePayload(JSON.parse(text));
            if (!payload.records.length && !payload.profile) {
              setStatus('Error: Invalid file format.');
              return;
            }
          }

          const envelope = {
            importedAt: new Date().toISOString(),
            source: file.name,
            recordCount: payload.records.length,
            records: payload.records,
            profile: payload.profile ?? null,
          };

          try {
            localStorage.setItem(IMPORT_STORAGE_KEY, JSON.stringify(envelope));
          } catch {
            /* private mode */
          }

          await applyImportedProfile(payload.profile, user?.id);
          setRecordCount(payload.records.length);
          setStatus('Successfully imported.');
        } catch {
          setStatus('Error: Invalid file format.');
        }
      })();
    };
    reader.readAsText(file);
  }, [user?.id]);

  const statusClass =
    status === 'Successfully imported.'
      ? 'text-emerald-400'
      : status.startsWith('Error')
        ? 'text-red-400'
        : status === 'Importing...'
          ? 'text-amber-400'
          : 'text-zinc-400';

  return (
    <div className="mt-10 border-t border-zinc-800 pt-10">
      <div className="mb-6">
        <p className="font-mono text-[11px] tracking-[0.18em] text-amber-400">EXT.DATA // 02</p>
        <h3 className="mt-2 text-xl font-semibold tracking-tight text-zinc-50 md:text-2xl">
          External data import
        </h3>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-500">
          Upload previously exported system records or profile data directly into the workspace.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-5 md:col-span-2">
          <DocumentDropzone
            label="Drop a CV or job file"
            hint="PDF, DOCX, or TXT. This is the main way to bring a document into the workspace."
            onText={(text, file) => {
              if (!text) return;
              try {
                localStorage.setItem(IMPORT_STORAGE_KEY, JSON.stringify({
                  importedAt: new Date().toISOString(),
                  source: file.name,
                  recordCount: 1,
                  records: [{ cv: text, file_name: file.name }],
                  profile: { summary: text.slice(0, 4000), resume: text },
                }));
              } catch { /* private mode */ }
              setRecordCount(1);
              setStatus('Successfully imported.');
              toast.success('Document read. Review it before you run an analysis.');
            }}
            onError={(message) => {
              setStatus('Error: Invalid file format.');
              toast.error(message);
            }}
          />
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-5">
          <div className="mb-4 flex items-center gap-2 text-zinc-200">
            <FileUp className="h-4 w-4 text-amber-400" />
            <span className="text-sm font-semibold">Import JSON or CSV</span>
          </div>
          <p className="mb-4 text-xs leading-relaxed text-zinc-500">
            Accepted formats: .json and .csv. Records merge into the active workspace profile.
          </p>
          <input
            ref={inputRef}
            type="file"
            accept=".json,.csv,application/json,text/csv"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              handleFile(file);
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-100 transition-colors hover:border-amber-500/40 hover:bg-zinc-900/80"
          >
            Choose file
          </button>
          <p className={`mt-3 text-xs font-medium ${statusClass}`} aria-live="polite">
            {status}
            {status === 'Successfully imported.' && recordCount > 0
              ? ` ${recordCount} record${recordCount === 1 ? '' : 's'}.`
              : ''}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
            <div className="mb-2 flex items-center gap-1.5 text-zinc-500">
              <Gauge className="h-3.5 w-3.5" />
              <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Processing Speed</span>
            </div>
            <p className="text-2xl font-semibold tabular-nums text-zinc-50">&lt; 0.2s</p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
            <div className="mb-2 flex items-center gap-1.5 text-zinc-500">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Data Accuracy</span>
            </div>
            <p className="text-2xl font-semibold tabular-nums text-zinc-50">PDF</p>
          </div>
        </div>
      </div>
    </div>
  );
}

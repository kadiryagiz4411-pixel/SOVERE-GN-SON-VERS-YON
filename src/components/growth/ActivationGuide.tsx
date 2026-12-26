import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, FileText, Sparkles, Target, X } from 'lucide-react';
import { fetchGrowthStatus } from '@/lib/growth/flags';
import { useLanguage } from '@/i18n/LanguageContext';

const KEY = 'sovereign_activation_guide_dismissed';

export function ActivationGuide() {
  const { language } = useLanguage();
  const isTr = language === 'tr';
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
  });
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    void fetchGrowthStatus().then((status) => setEnabled(status.flags.onboardingGuide !== false));
  }, []);

  if (hidden || !enabled) return null;

  const steps = isTr
    ? [
        {
          step: '01',
          title: 'İlanı analiz et & teklif taslağı oluştur',
          desc: 'Bir iş ilanını aşağıya yapıştır; gereksinimleri çıkar ve profiline özel ilk taslağı üret.',
          href: '#workspace',
          anchor: true,
          icon: Target,
        },
        {
          step: '02',
          title: 'CV’ni ilana göre optimize et',
          desc: 'PDF veya DOCX CV yükle, eksikleri gör ve ATS uyumlu temiz çıktı al.',
          href: '/cv-builder',
          anchor: false,
          icon: FileText,
        },
        {
          step: '03',
          title: 'Başvurmadan önce uyumunu kontrol et',
          desc: 'İlan ile taslağını karşılaştırıp eksik anahtar kelimeleri ücretsiz gör.',
          href: '/fit-score',
          anchor: false,
          icon: Sparkles,
        },
      ]
    : [
        {
          step: '01',
          title: 'Analyze a job opportunity',
          desc: 'Paste an Upwork or remote job post below to inspect requirements and draft a tailored proposal.',
          href: '#workspace',
          anchor: true,
          icon: Target,
        },
        {
          step: '02',
          title: 'Tailor or build your CV',
          desc: 'Upload a PDF/DOCX CV or start from a form to produce a clean, ATS-ready document.',
          href: '/cv-builder',
          anchor: false,
          icon: FileText,
        },
        {
          step: '03',
          title: 'Check document match first',
          desc: 'Compare your draft against the job brief for free before you spend credits or apply.',
          href: '/fit-score',
          anchor: false,
          icon: Sparkles,
        },
      ];

  return (
    <section className="max-w-6xl mx-auto rounded-2xl border border-amber-500/20 bg-zinc-950/80 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-amber-400">
            {isTr ? 'Hızlı Başlangıç' : 'Quick Start'}
          </p>
          <h2 className="mt-1 text-lg font-semibold text-white">
            {isTr ? 'Sadece başvurma. Stratejik başvur.' : "Don't just apply. Apply strategically."}
          </h2>
          <p className="mt-1 text-sm text-zinc-400">
            {isTr
              ? 'İş fırsatlarını analiz et, gereksinimleri netleştir ve başvurunu AI ile güçlendir.'
              : 'Analyze freelance opportunities, understand job requirements, and improve your applications with AI.'}
          </p>
        </div>
        <button
          type="button"
          aria-label={isTr ? 'Rehberi gizle' : 'Dismiss guide'}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
          onClick={() => {
            try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ }
            setHidden(true);
          }}
        >
          <span>{isTr ? 'Gizle' : 'Dismiss'}</span>
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <ol className="mt-4 grid gap-3 sm:grid-cols-3">
        {steps.map(({ step, title, desc, href, anchor, icon: Icon }) => {
          const content = (
            <div className="group flex h-full flex-col justify-between rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 transition-colors hover:border-amber-500/40 hover:bg-zinc-900">
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] tracking-widest text-amber-400">{step}</span>
                  <Icon className="h-4 w-4 text-zinc-400 group-hover:text-amber-400 transition-colors" />
                </div>
                <p className="mt-2.5 text-sm font-semibold text-zinc-100">{title}</p>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">{desc}</p>
              </div>
              <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-amber-400">
                {isTr ? 'Başla' : 'Open'}
                <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          );

          return (
            <li key={step}>
              {anchor ? <a href={href} className="block h-full">{content}</a> : <Link to={href} className="block h-full">{content}</Link>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

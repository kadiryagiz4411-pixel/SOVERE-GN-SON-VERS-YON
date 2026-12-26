import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/i18n/LanguageContext';
import { ArrowRight, Sparkles, Shield, Target, Download, FileText, Briefcase, Building2 } from 'lucide-react';
import { trackEvent } from '@/lib/analytics';
import { motion } from 'framer-motion';
import { SafeIcon } from '@/lib/safeIcon';
import { formatUsd, SINGLE_PASS_USD } from '@/config/money';

const PASS = formatUsd(SINGLE_PASS_USD);

const translations = {
  en: {
    badge: 'AI tools for freelancers and job seekers.',
    headline1: "Don't just apply.",
    headline2: 'Apply strategically.',
    headline3: '',
    subtitle: 'Analyze freelance opportunities, understand job requirements, and improve your applications with AI. Sovereign is software for individuals preparing applications and organizations reviewing documents with structured evidence reports.',
    speed: 'Paste the listing. Send something that sounds like you, not a template.',
    ctaApplication: 'Analyze & write proposal',
    ctaCV: 'Optimize my CV',
    downloadApp: 'Download App',
    microtext: `2 free generations. No card. Or a one-time ${PASS} Single Pass to try it once. Results depend on your profile and the role.`,
    platformLabel: 'Works with',
    signals: [
      'Proposal assistance in your own voice',
      'Upwork, remote, and corporate workflows',
      'ATS-focused CV optimization',
      'Job requirement & fit insights before you apply',
    ],
  },
  tr: {
    badge: 'Freelancer\'lar ve iş arayanlar için yapay zekâ araçları.',
    headline1: 'Sadece başvurma.',
    headline2: 'Stratejik başvur.',
    headline3: '',
    subtitle: 'Freelance fırsatları analiz et, iş gereksinimlerini anla ve başvurularını yapay zekâ ile güçlendir. Sovereign, bireylerin başvuru hazırlamasına ve kuruluşların belgeleri kanıt raporlarıyla incelemesine yardımcı olan bir yazılımdır.',
    speed: 'İlanı yapıştır. Şablon gibi değil, sen gibi duran bir başvuru gönder.',
    ctaApplication: 'İlanı analiz et & teklif yaz',
    ctaCV: 'CV\'mi optimize et',
    downloadApp: 'Uygulamayı İndir',
    microtext: `2 ücretsiz üretim · Kart yok · Bir kez denemek için tek seferlik ${PASS} Single Pass · Sonuçlar profilinize ve role göre değişir`,
    platformLabel: 'Uyumlu platformlar',
    signals: [
      'Upwork & Fiverr uyumlu',
      'Arayüz: İngilizce, Türkçe, Almanca, Fransızca',
      'Kurumsal ATS uyumlu CV\'ler',
      'Uyum ve ATS analizi',
    ],
  },
  de: {
    badge: 'KI-Tools für Freelancer und Jobsuchende.',
    headline1: 'Bewirb dich nicht einfach.',
    headline2: 'Bewirb dich strategisch.',
    headline3: '',
    subtitle: 'Analysiere Freelance-Aufträge, verstehe Anforderungen und verbessere deine Bewerbungen mit KI. Sovereign ist Software für Einzelpersonen und Organisationen, die Dokumente mit strukturierten Nachweisberichten prüfen.',
    speed: 'Anzeige einfügen. Etwas schicken, das nach dir klingt, nicht nach einem Template.',
    ctaApplication: 'Angebotsentwurf erstellen',
    ctaCV: 'ATS CV optimieren',
    downloadApp: 'App herunterladen',
    microtext: `2 kostenlose Generierungen · Keine Karte · ${PASS} Single Pass als Einmalkauf · Ergebnisse hängen von Profil und Stelle ab`,
    platformLabel: 'Kompatibel mit',
    signals: [
      'Upwork & Fiverr optimiert',
      'Oberfläche: Englisch, Türkisch, Deutsch, Französisch',
      'Unternehmens-ATS-CVs',
      'Fit- und ATS-Analyse',
    ],
  },
  fr: {
    badge: 'Outils IA pour freelances et candidats.',
    headline1: 'Ne postulez pas au hasard.',
    headline2: 'Postulez stratégiquement.',
    headline3: '',
    subtitle: 'Analysez les missions freelance, comprenez les exigences et améliorez vos candidatures avec l’IA. Sovereign est un logiciel destiné aux particuliers et aux organisations examinant des documents avec des rapports de preuves structurés.',
    speed: 'Collez l\'annonce. Envoyez quelque chose qui sonne comme vous, pas comme un modèle.',
    ctaApplication: 'Rédiger une proposition',
    ctaCV: 'Optimiser mon CV',
    downloadApp: 'Télécharger l\'app',
    microtext: `2 générations gratuites · Sans carte · Single Pass ${PASS} en achat unique · Les résultats dépendent de votre profil et du poste`,
    platformLabel: 'Compatible avec',
    signals: [
      'Optimisé Upwork & Fiverr',
      'Interface : anglais, turc, allemand, français',
      'CVs ATS corporate',
      'Analyse d\'adéquation et ATS',
    ],
  },
};

const platforms = [
  { name: 'Upwork', color: 'from-green-500/20 to-green-600/20 border-green-500/30' },
  { name: 'Fiverr', color: 'from-emerald-500/20 to-emerald-600/20 border-emerald-500/30' },
  { name: 'Freelancer', color: 'from-blue-500/20 to-blue-600/20 border-blue-500/30' },
  { name: 'LinkedIn', color: 'from-sky-500/20 to-sky-600/20 border-sky-500/30' },
  { name: 'Direct B2B', color: 'from-violet-500/20 to-violet-600/20 border-violet-500/30' },
];

const signalIcons = [Briefcase, Building2, Shield, Target];

export const HeroSection = () => {
  const { language } = useLanguage();
  const t = translations[language] || translations.en;

  const handleCTAClick = () => {
    trackEvent('cta_click', { label: 'hero_primary', source: 'landing' });
  };

  return (
    <section className="relative flex items-start md:items-center justify-center overflow-x-hidden overflow-y-visible md:overflow-hidden bg-[#09090b] pt-36 md:min-h-screen md:pt-44 pb-10 md:pb-16">
      <div
        className="absolute inset-0 opacity-[0.35]"
        style={{
          backgroundImage: `linear-gradient(rgba(255,255,255,0.04) 1px, transparent 1px),
                           linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px)`,
          backgroundSize: '72px 72px',
        }}
      />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-zinc-800" />

      <div className="container mx-auto px-4 relative z-10">
        <div className="max-w-4xl mx-auto text-center">
          {/* Badge */}
          <motion.div 
            initial={{ opacity: 1, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="inline-flex max-w-full items-center gap-2 border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-amber-400 mb-5 md:mb-8"
          >
            <span className="shrink-0 font-mono text-[10px] tracking-[0.22em]">SYS.01</span>
            <span className="h-3 w-px shrink-0 bg-zinc-700" />
            <span className="min-w-0 text-xs font-medium tracking-wide text-zinc-200 break-words">{t.badge}</span>
          </motion.div>

          {/* Headline */}
          <motion.h1 
            initial={{ opacity: 1, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.1 }}
            className="text-[1.75rem] leading-[1.2] sm:text-4xl sm:leading-[1.15] md:text-6xl md:leading-[1.02] lg:text-7xl font-semibold mb-4 md:mb-6 tracking-tight break-words"
          >
            <span className="block text-foreground">{t.headline1}</span>
            <span className="mt-1 block text-gradient-gold md:mt-0">{t.headline2}</span>
            {t.headline3 && <><br /><span className="text-foreground">{t.headline3}</span></>}
          </motion.h1>

          {/* Subheadline */}
          <motion.p 
            initial={{ opacity: 1, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.25 }}
            className="text-base sm:text-xl md:text-2xl text-muted-foreground max-w-3xl mx-auto mb-3 leading-relaxed break-words"
          >
            {t.subtitle}
          </motion.p>
          <motion.p
            initial={{ opacity: 1, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.28 }}
            className="text-sm sm:text-lg text-amber-200/80 max-w-2xl mx-auto mb-6 md:mb-8 break-words"
          >
            {t.speed}
          </motion.p>

          {/* Platform Badges */}
          <motion.div
            initial={{ opacity: 1, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.3 }}
            className="flex flex-wrap items-center justify-center gap-2 mb-6 md:mb-10"
          >
            <span className="font-mono text-[10px] tracking-[0.18em] text-zinc-500 mr-1">{t.platformLabel.toUpperCase()}</span>
            {platforms.map((p, i) => (
              <motion.span
                key={p.name}
                initial={{ opacity: 1, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, delay: 0.35 + i * 0.05 }}
                className="inline-flex items-center border border-zinc-800 bg-zinc-900/50 px-2.5 py-1 font-mono text-[11px] tracking-wide text-zinc-300"
              >
                {p.name}
              </motion.span>
            ))}
          </motion.div>

          {/* Primary CTA */}
          <motion.div 
            initial={{ opacity: 1, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5, delay: 0.4 }}
            className="flex flex-col items-center gap-3 mb-5 md:gap-4 md:mb-6"
          >
            <div className="flex w-full flex-col items-stretch gap-3 sm:w-auto sm:flex-row sm:items-center">
              <Link to="/dashboard" onClick={handleCTAClick} className="w-full sm:w-auto">
                <Button variant="hero" size="lg" className="group h-auto w-full px-4 py-4 text-base sm:w-auto sm:px-10 sm:py-6 sm:text-lg">
                  <Sparkles className="w-5 h-5 mr-2 shrink-0" />
                  <span className="truncate">{t.ctaApplication}</span>
                  <ArrowRight className="w-5 h-5 ml-2 shrink-0 transition-transform group-hover:translate-x-1" />
                </Button>
              </Link>
              <Link to="/cv-builder" onClick={() => trackEvent('cta_click', { label: 'hero_cv', source: 'landing' })} className="w-full sm:w-auto">
                <Button variant="outline" size="lg" className="group h-auto w-full px-4 py-4 text-base sm:w-auto sm:px-8 sm:py-5 border-primary/30 hover:border-primary">
                  <FileText className="w-4 h-4 mr-2 shrink-0 text-primary" />
                  <span className="truncate">{t.ctaCV}</span>
                </Button>
              </Link>
              <Link to="/demo" onClick={() => trackEvent('cta_click', { label: 'hero_demo', source: 'landing' })} className="w-full sm:w-auto">
                <Button variant="outline" size="lg" className="h-auto w-full px-4 py-4 text-base sm:w-auto sm:px-8 sm:py-5 border-amber-400/40 text-amber-100 hover:border-amber-300">
                  Live Demo
                </Button>
              </Link>
            </div>
            <Link to="/install">
              <Button variant="ghost" size="sm" className="h-9 px-4 gap-2 text-xs text-muted-foreground">
                <Download className="w-3.5 h-3.5" />
                {t.downloadApp}
              </Button>
            </Link>
          </motion.div>
          <p className="px-1 text-sm text-muted-foreground break-words">
            {t.microtext}
          </p>

          {/* Trust Signals */}
          <motion.div 
            initial={{ opacity: 1 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.6, delay: 0.6 }}
            className="mt-8 grid grid-cols-1 gap-px border border-zinc-800 bg-zinc-800 sm:grid-cols-2 md:mt-12 md:grid-cols-4"
          >
            {t.signals.map((text, i) => {
              return (
                <motion.div 
                  key={i} 
                  initial={{ opacity: 1, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.4, delay: 0.7 + i * 0.1 }}
                  className="flex items-center gap-2 bg-[#09090b] px-4 py-3 text-left text-xs text-zinc-400"
                >
                  <SafeIcon icon={signalIcons[i]} fallback={Sparkles} className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="min-w-0 break-words">{text}</span>
                </motion.div>
              );
            })}
          </motion.div>
        </div>
      </div>

      {/* Scroll Indicator */}
      <motion.div 
        initial={{ opacity: 1 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 1.2 }}
        className="absolute bottom-8 left-1/2 hidden -translate-x-1/2 md:block"
      >
        <div className="flex h-10 w-6 items-start justify-center border border-zinc-700 p-1.5">
          <div className="h-3 w-px bg-amber-400 animate-bounce" />
        </div>
      </motion.div>
    </section>
  );
};

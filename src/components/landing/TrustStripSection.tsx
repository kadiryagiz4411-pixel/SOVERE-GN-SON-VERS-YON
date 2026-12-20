import { motion } from 'framer-motion';
import { Shield, CheckCircle2 } from 'lucide-react';
import { SAFE_VIEWPORT } from '@/lib/motionViewport';
import { useLanguage } from '@/i18n/LanguageContext';

const platforms = ['Upwork', 'Fiverr', 'Freelancer', 'LinkedIn'];

const translations = {
  en: {
    worksOn: 'Optimized for',
    privacy: 'Privacy-focused',
    ats: 'ATS-focused CV tools',
    gdpr: 'GDPR & KVKK data rights',
  },
  tr: {
    worksOn: 'Optimize edilmiş',
    privacy: 'Gizlilik odaklı',
    ats: 'ATS odaklı CV araçları',
    gdpr: 'GDPR ve KVKK veri hakları',
  },
  de: {
    worksOn: 'Optimiert für',
    privacy: 'Datenschutzorientiert',
    ats: 'ATS-orientierte CV-Tools',
    gdpr: 'DSGVO- & KVKK-Rechte',
  },
  fr: {
    worksOn: 'Optimisé pour',
    privacy: 'Axé sur la confidentialité',
    ats: 'Outils CV orientés ATS',
    gdpr: 'Droits RGPD et KVKK',
  },
};

export const TrustStripSection = () => {
  const { language } = useLanguage();
  const t = translations[language] || translations.en;

  return (
    <section className="py-12 md:py-16 bg-card/30 border-y border-border">
      <div className="container mx-auto px-4">
        <motion.div
          initial={{ opacity: 1 }}
          whileInView={{ opacity: 1 }}
          viewport={SAFE_VIEWPORT}
          className="text-center"
        >
          {/* Platform strip */}
          <div className="flex flex-wrap items-center justify-center gap-3 mb-8">
            <span className="text-xs uppercase tracking-widest text-muted-foreground mr-2">{t.worksOn}:</span>
            {platforms.map((name) => (
              <span
                key={name}
                className="px-3 py-1 rounded-full border border-primary/20 bg-primary/5 text-xs font-medium text-primary"
              >
                {name}
              </span>
            ))}
          </div>

          <div className="flex items-center justify-center gap-6 mt-8">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Shield className="w-3.5 h-3.5 text-primary" />
              <span>{t.privacy}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CheckCircle2 className="w-3.5 h-3.5 text-primary" />
              <span>{t.ats}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Shield className="w-3.5 h-3.5 text-primary" />
              <span>{t.gdpr}</span>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
};

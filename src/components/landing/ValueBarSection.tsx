import { Link } from 'react-router-dom';
import { useLanguage } from '@/i18n/LanguageContext';
import { FileText, Target, Briefcase, Download, Zap } from 'lucide-react';
import { motion } from 'framer-motion';
import { asIcon } from '@/lib/safeIcon';
import { SAFE_VIEWPORT } from '@/lib/motionViewport';

const translations = {
  en: {
    items: [
      { icon: FileText, value: 'AI', label: 'CV analysis & optimization' },
      { icon: Target, value: 'ATS', label: 'Compatibility insights' },
      { icon: Briefcase, value: 'JD', label: 'Job description matching' },
      { icon: Download, value: 'Browser', label: 'Extension available' },
    ],
  },
  tr: {
    items: [
      { icon: FileText, value: 'AI', label: 'CV analizi ve optimizasyonu' },
      { icon: Target, value: 'ATS', label: 'Uyumluluk analizi' },
      { icon: Briefcase, value: 'İlan', label: 'İş ilanı eşleştirme' },
      { icon: Download, value: 'Tarayıcı', label: 'Eklenti mevcut' },
    ],
  },
  de: {
    items: [
      { icon: FileText, value: 'KI', label: 'CV-Analyse & Optimierung' },
      { icon: Target, value: 'ATS', label: 'Kompatibilitäts-Analyse' },
      { icon: Briefcase, value: 'Job', label: 'Stellenanzeigen-Abgleich' },
      { icon: Download, value: 'Browser', label: 'Erweiterung verfügbar' },
    ],
  },
  fr: {
    items: [
      { icon: FileText, value: 'IA', label: 'Analyse et optimisation de CV' },
      { icon: Target, value: 'ATS', label: 'Analyse de compatibilité' },
      { icon: Briefcase, value: 'Offre', label: "Correspondance avec l'offre" },
      { icon: Download, value: 'Navigateur', label: 'Extension disponible' },
    ],
  },
};

export const ValueBarSection = () => {
  const { language } = useLanguage();
  const t = translations[language] || translations.en;

  return (
    <section className="border-y border-zinc-800 bg-[#09090b]">
      <div className="container mx-auto px-4">
        <div className="grid grid-cols-2 gap-px bg-zinc-800 md:grid-cols-4">
          {t.items.map((item, i) => {
            const Icon = asIcon(item.icon, Zap);
            return (
              <motion.div
                key={i}
                initial={{ opacity: 1, y: 8 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={SAFE_VIEWPORT}
                transition={{ delay: i * 0.06 }}
                className="flex items-center gap-3 bg-[#09090b] px-4 py-5"
              >
                <div className="flex h-9 w-9 items-center justify-center border border-amber-500/40 bg-amber-500/10">
                  <Icon className="h-4 w-4 text-amber-400" />
                </div>
                <div className="text-left">
                  <div className="font-mono text-lg font-medium tracking-tight text-zinc-50">{item.value}</div>
                  <div className="text-[11px] uppercase tracking-wide text-zinc-500">{item.label}</div>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

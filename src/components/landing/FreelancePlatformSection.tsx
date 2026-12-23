import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ArrowRight, Briefcase, Star, TrendingUp, Search, Zap } from 'lucide-react';
import { useLanguage } from '@/i18n/LanguageContext';
import { motion } from 'framer-motion';
import { SAFE_VIEWPORT } from '@/lib/motionViewport';
import { asIcon } from '@/lib/safeIcon';

const translations = {
  en: {
    badge: 'Freelancer? We Built This For You',
    title: 'Draft proposals for Upwork, Fiverr and Freelancer',
    subtitle: 'Sovereign helps you draft a proposal for a listing you choose. You review and send it yourself. No job or reply is guaranteed.',
    cta: 'Start a free proposal draft',
    jobDiscoveryTitle: 'Application tools',
    jobDiscoveryItems: [
      { icon: Search, text: 'An apply queue can list opportunities your account is allowed to scan' },
      { icon: Zap, text: 'Proposal drafts for a listing you choose' },
      { icon: TrendingUp, text: 'Advisory fit estimate before you apply' },
    ],
    platforms: [
      {
        name: 'Upwork',
        icon: '💼',
        stats: 'Structured proposals built around how Upwork clients review bids',
        features: ['Cover letter optimization', 'Client pain-point targeting', 'Bid strategy alignment'],
        link: '/upwork-proposal/web-developer',
        color: 'from-green-500/10 to-emerald-500/10 border-green-500/20',
      },
      {
        name: 'Fiverr',
        icon: '🎯',
        stats: 'Draft a short gig response you can edit before sending',
        features: ['Gig response drafts', 'Value-first positioning', 'You review every message'],
        link: '/fiverr-proposal/graphic-designer',
        color: 'from-emerald-500/10 to-teal-500/10 border-emerald-500/20',
      },
      {
        name: 'Freelancer',
        icon: '🚀',
        stats: 'Draft a proposal you can review before you send it',
        features: ['Proposal drafts for contests', 'Comparison with the bid text', 'Portfolio-linked pitches'],
        link: '/best-proposal/web-developer',
        color: 'from-sky-500/10 to-blue-500/10 border-sky-500/20',
      },
      {
        name: 'Direct Clients',
        icon: '🤝',
        stats: 'Clear, relevant outreach for direct clients',
        features: ['Persuasive cold pitches', 'ROI-focused messaging', 'Portfolio integration'],
        link: '/best-proposal/copywriter',
        color: 'from-blue-500/10 to-indigo-500/10 border-blue-500/20',
      },
    ],
    proofStats: [
      { value: '4', label: 'Interface languages' },
      { value: '4', label: 'Platforms covered' },
      { value: 'ATS', label: 'Compatibility insights' },
      { value: '20', label: 'Credits per generation' },
    ],
  },
  tr: {
    badge: 'Freelancer mısın? Tam Sana Göre',
    title: 'Upwork, Fiverr ve Freelancer için teklif taslağı',
    subtitle: 'Sovereign seçtiğiniz ilan için bir teklif taslağı hazırlamanıza yardım eder. Taslağı siz inceler ve gönderirsiniz. İş veya yanıt garanti edilmez.',
    cta: 'Ücretsiz teklif taslağı başlat',
    jobDiscoveryTitle: 'Akıllı İş Keşfi',
    jobDiscoveryItems: [
      { icon: Search, text: 'Hesabınızın tarayabildiği fırsatlar başvuru kuyruğunda listelenebilir' },
      { icon: Zap, text: 'Seçtiğiniz ilan için teklif taslağı' },
      { icon: TrendingUp, text: 'Başvurmadan önce tavsiye uyum tahmini' },
    ],
    platforms: [
      {
        name: 'Upwork',
        icon: '💼',
        stats: 'Upwork alıcılarının teklifleri nasıl incelediğine göre yapılandırılmış teklifler',
        features: ['Kapak mektubu optimizasyonu', 'Müşteri sorun noktası hedefleme', 'Teklif stratejisi uyumu'],
        link: '/upwork-proposal/web-developer',
        color: 'from-green-500/10 to-emerald-500/10 border-green-500/20',
      },
      {
        name: 'Fiverr',
        icon: '🎯',
        stats: 'Gig yanıtınızın ilk satırlarında değerle başlayın',
        features: ['Gig yanıt optimizasyonu', 'Değer odaklı konumlandırma', 'Anlık güven sinyalleri'],
        link: '/fiverr-proposal/graphic-designer',
        color: 'from-emerald-500/10 to-teal-500/10 border-emerald-500/20',
      },
      {
        name: 'Freelancer',
        icon: '🚀',
        stats: 'Göndermeden önce inceleyebileceğiniz bir teklif taslağı',
        features: ['Yarışma teklif taslakları', 'Teklif metniyle karşılaştırma', 'Portföy bağlantılı sunumlar'],
        link: '/best-proposal/web-developer',
        color: 'from-sky-500/10 to-blue-500/10 border-sky-500/20',
      },
      {
        name: 'Doğrudan Müşteri',
        icon: '🤝',
        stats: 'Doğrudan müşteriler için net ve ilgili iletişim',
        features: ['İkna edici soğuk teklifler', 'ROI odaklı mesajlar', 'Portföy entegrasyonu'],
        link: '/best-proposal/copywriter',
        color: 'from-blue-500/10 to-indigo-500/10 border-blue-500/20',
      },
    ],
    proofStats: [
      { value: '4', label: 'Arayüz dili' },
      { value: '4', label: 'Desteklenen platform' },
      { value: 'ATS', label: 'Uyumluluk analizi' },
      { value: '20', label: 'Üretim başına kredi' },
    ],
  },
  de: {
    badge: 'Freelancer? Genau für dich gebaut',
    title: 'Angebotsentwürfe für Upwork, Fiverr und Freelancer',
    subtitle: 'Sovereign hilft Ihnen, einen Entwurf für ein Inserat zu schreiben, das Sie wählen. Sie prüfen und senden ihn selbst. Ein Auftrag oder eine Antwort ist nicht garantiert.',
    cta: 'Kostenlosen Angebotsentwurf starten',
    jobDiscoveryTitle: 'Smarte Job-Suche',
    jobDiscoveryItems: [
      { icon: Search, text: 'Eine Bewerbungsliste kann Chancen zeigen, die Ihr Konto scannen darf' },
      { icon: Zap, text: 'Ein-Klick-Angebotserstellung für jedes Inserat' },
      { icon: TrendingUp, text: 'Hinweisende Fit-Schätzung vor der Bewerbung' },
    ],
    platforms: [
      {
        name: 'Upwork',
        icon: '💼',
        stats: 'Strukturierte Angebote passend zur Bewertung auf Upwork',
        features: ['Anschreiben-Optimierung', 'Kundenproblem-Targeting', 'Gebotsstrategie'],
        link: '/upwork-proposal/web-developer',
        color: 'from-green-500/10 to-emerald-500/10 border-green-500/20',
      },
      {
        name: 'Fiverr',
        icon: '🎯',
        stats: 'Beginne mit dem Nutzen in den ersten Zeilen',
        features: ['Gig-Antwort-Optimierung', 'Wertorientierte Positionierung', 'Sofortige Vertrauenssignale'],
        link: '/fiverr-proposal/graphic-designer',
        color: 'from-emerald-500/10 to-teal-500/10 border-emerald-500/20',
      },
      {
        name: 'Freelancer',
        icon: '🚀',
        stats: 'Ein Angebotsentwurf, den Sie vor dem Senden prüfen können',
        features: ['Entwürfe für Wettbewerbe', 'Vergleich mit dem Ausschreibungstext', 'Portfolio-verlinkte Pitches'],
        link: '/best-proposal/web-developer',
        color: 'from-sky-500/10 to-blue-500/10 border-sky-500/20',
      },
      {
        name: 'Direktkunden',
        icon: '🤝',
        stats: 'Klare, relevante Ansprache für Direktkunden',
        features: ['Überzeugende Kaltakquise', 'ROI-fokussierte Nachrichten', 'Portfolio-Integration'],
        link: '/best-proposal/copywriter',
        color: 'from-blue-500/10 to-indigo-500/10 border-blue-500/20',
      },
    ],
    proofStats: [
      { value: '4', label: 'Oberflächensprachen' },
      { value: '4', label: 'Plattformen abgedeckt' },
      { value: 'ATS', label: 'Kompatibilitäts-Analyse' },
      { value: '20', label: 'Credits pro Generierung' },
    ],
  },
  fr: {
    badge: 'Freelance ? Conçu pour vous',
    title: 'Brouillons de proposition pour Upwork, Fiverr et Freelancer',
    subtitle: 'Sovereign vous aide à rédiger une proposition pour une annonce que vous choisissez. Vous la relisez et l\'envoyez vous-même. Aucune mission ni réponse n\'est garantie.',
    cta: 'Commencer un brouillon gratuit',
    jobDiscoveryTitle: 'Recherche d\'emploi intelligente',
    jobDiscoveryItems: [
      { icon: Search, text: 'Une file de candidatures peut lister les offres que votre compte est autorisé à analyser' },
      { icon: Zap, text: 'Brouillon de proposition pour une annonce que vous choisissez' },
      { icon: TrendingUp, text: 'Estimation indicative d\'adéquation avant de postuler' },
    ],
    platforms: [
      {
        name: 'Upwork',
        icon: '💼',
        stats: 'Des propositions structurées selon la façon dont les clients Upwork évaluent',
        features: ['Optimisation de la lettre', 'Ciblage des besoins client', 'Stratégie d\'enchères'],
        link: '/upwork-proposal/web-developer',
        color: 'from-green-500/10 to-emerald-500/10 border-green-500/20',
      },
      {
        name: 'Fiverr',
        icon: '🎯',
        stats: 'Mettez la valeur en avant dès les premières lignes',
        features: ['Optimisation des réponses', 'Positionnement valeur', 'Signaux de confiance'],
        link: '/fiverr-proposal/graphic-designer',
        color: 'from-emerald-500/10 to-teal-500/10 border-emerald-500/20',
      },
      {
        name: 'Freelancer',
        icon: '🚀',
        stats: 'Un brouillon de proposition que vous pouvez relire avant l\'envoi',
        features: ['Brouillons pour les concours', 'Comparaison avec le texte de l\'offre', 'Pitchs liés au portfolio'],
        link: '/best-proposal/web-developer',
        color: 'from-sky-500/10 to-blue-500/10 border-sky-500/20',
      },
      {
        name: 'Clients Directs',
        icon: '🤝',
        stats: 'Une prospection claire et pertinente pour les clients directs',
        features: ['Pitchs de prospection', 'Messages axés ROI', 'Intégration portfolio'],
        link: '/best-proposal/copywriter',
        color: 'from-blue-500/10 to-indigo-500/10 border-blue-500/20',
      },
    ],
    proofStats: [
      { value: '4', label: 'Langues de l\'interface' },
      { value: '4', label: 'Plateformes couvertes' },
      { value: 'ATS', label: 'Analyse de compatibilité' },
      { value: '20', label: 'Crédits par génération' },
    ],
  },
};

export const FreelancePlatformSection = () => {
  const { language } = useLanguage();
  const t = translations[language] || translations.en;

  return (
    <section className="py-20 md:py-28 bg-gradient-to-b from-background to-card relative overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-primary/5 via-transparent to-transparent" />

      <div className="container mx-auto px-4 relative z-10">
        {/* Header */}
        <div className="text-center mb-14">
          <motion.div
            initial={{ opacity: 1, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={SAFE_VIEWPORT}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 border border-primary/20 mb-6"
          >
            <Briefcase className="w-4 h-4 text-primary" />
            <span className="text-sm font-medium text-primary">{t.badge}</span>
          </motion.div>
          <motion.h2
            initial={{ opacity: 1, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={SAFE_VIEWPORT}
            transition={{ delay: 0.1 }}
            className="text-3xl md:text-5xl font-bold text-foreground mb-4"
          >
            {t.title}
          </motion.h2>
          <motion.p
            initial={{ opacity: 1, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={SAFE_VIEWPORT}
            transition={{ delay: 0.2 }}
            className="text-lg text-muted-foreground max-w-2xl mx-auto"
          >
            {t.subtitle}
          </motion.p>
        </div>

        {/* Job Discovery Feature */}
        <motion.div
          initial={{ opacity: 1, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={SAFE_VIEWPORT}
          className="max-w-3xl mx-auto mb-14 rounded-2xl border border-primary/20 bg-primary/5 p-6 md:p-8"
        >
          <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
            <Search className="w-5 h-5 text-primary" />
            {t.jobDiscoveryTitle}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {t.jobDiscoveryItems.map((item, i) => {
              const Icon = asIcon(item.icon, Search);
              return (
                <div key={i} className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center flex-shrink-0 mt-0.5">
                    <Icon className="w-4 h-4 text-primary" />
                  </div>
                  <p className="text-sm text-foreground">{item.text}</p>
                </div>
              );
            })}
          </div>
        </motion.div>

        {/* Platform Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 max-w-6xl mx-auto mb-14">
          {t.platforms.map((platform, i) => (
            <motion.div
              key={platform.name}
              initial={{ opacity: 1, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={SAFE_VIEWPORT}
              transition={{ delay: i * 0.1 }}
            >
              <Link to={platform.link} className="block group">
                <div className={`rounded-2xl border bg-gradient-to-br ${platform.color} p-6 h-full transition-all duration-300 hover:shadow-lg hover:scale-[1.02]`}>
                  <div className="text-3xl mb-3">{platform.icon}</div>
                  <h3 className="text-xl font-bold text-foreground mb-2 group-hover:text-primary transition-colors">
                    {platform.name}
                  </h3>
                  <p className="text-sm text-muted-foreground mb-4">{platform.stats}</p>
                  <ul className="space-y-2">
                    {platform.features.map((f, j) => (
                      <li key={j} className="flex items-center gap-2 text-sm text-foreground">
                        <Star className="w-3.5 h-3.5 text-primary flex-shrink-0" />
                        {f}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4 flex items-center gap-1 text-sm font-medium text-primary opacity-0 group-hover:opacity-100 transition-opacity">
                    <ArrowRight className="w-4 h-4" />
                  </div>
                </div>
              </Link>
            </motion.div>
          ))}
        </div>

        {/* Proof Stats */}
        <motion.div
          initial={{ opacity: 1, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={SAFE_VIEWPORT}
          className="grid grid-cols-2 md:grid-cols-4 gap-4 max-w-3xl mx-auto mb-10"
        >
          {t.proofStats.map((stat, i) => (
            <div key={i} className="text-center p-4">
              <div className="text-2xl md:text-3xl font-bold text-primary mb-1">{stat.value}</div>
              <div className="text-xs text-muted-foreground">{stat.label}</div>
            </div>
          ))}
        </motion.div>

        {/* CTA */}
        <motion.div
          initial={{ opacity: 1, scale: 0.95 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={SAFE_VIEWPORT}
          className="text-center"
        >
          <Link to="/dashboard" className="inline-flex w-full max-w-full justify-center sm:w-auto">
            <Button variant="hero" size="lg" className="group h-auto w-full max-w-full whitespace-normal px-5 py-5 text-base sm:w-auto sm:px-10 sm:py-7">
              <span className="text-center">{t.cta}</span>
              <ArrowRight className="w-5 h-5 shrink-0 transition-transform group-hover:translate-x-1" />
            </Button>
          </Link>
        </motion.div>
      </div>
    </section>
  );
};

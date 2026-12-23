import { useLanguage } from '@/i18n/LanguageContext';
import { motion } from 'framer-motion';
import { SAFE_VIEWPORT } from '@/lib/motionViewport';
import { Crown, Sparkles, Wand2, BarChart3, Target, MessageCircle, UserSearch, Zap, TrendingUp, Check, ArrowRight } from 'lucide-react';
import { getCheckoutUrl, PLAN_PRICES } from '@/lib/plans';
import { CheckoutButton } from '@/components/checkout/CheckoutButton';
import { asIcon } from '@/lib/safeIcon';

/** Both showcase cards advertise the annual price, so they must check out annually.
 *  'yearly' is the app-wide canonical annual cycle (the server also accepts 'annual'). */
const SHOWCASE_BILLING_CYCLE = 'yearly';

const translations = {
  en: {
    badge: 'See What You Get',
    title: 'Pro & Elite. Inside the App',
    subtitle: 'Illustrative mockups of plan tools. They are examples, not live customer results.',
    pro: {
      label: 'Pro Plan',
      price: `$${PLAN_PRICES.pro.annual}/yr`,
      tagline: 'More credits and an advisory fit estimate',
      cta: 'Get Pro',
      features: [
        { icon: 'wand', label: 'Auto-Fill Job Description', desc: 'Reads the listing and fills your fields' },
        { icon: 'bar', label: 'Advisory fit estimate', desc: 'See which parts of your text affect the estimate. It is not an employer decision.' },
        { icon: 'tone', label: 'Tone Optimization', desc: 'Adjust formality, confidence, and persuasion levels' },
        { icon: 'check', label: 'Credit-based proposals', desc: 'Generate proposals using your monthly credit allowance' },
      ],
    },
    elite: {
      label: 'Elite Plan',
      price: `$${PLAN_PRICES.elite.annual}/yr`,
      tagline: 'Multi-job proposals, outreach drafts and interview practice',
      cta: 'Go Elite',
      features: [
        { icon: 'zap', label: 'Full Generate', desc: 'Paste a job link and generate a proposal you review yourself' },
        { icon: 'user', label: 'Suggested contact roles', desc: 'Estimates likely reviewer roles from the job text. It does not identify a named person.' },
        { icon: 'msg', label: 'Outreach Messages', desc: 'Drafts for LinkedIn and email outreach that you send yourself' },
        { icon: 'target', label: 'Fit estimate comparison', desc: 'Compare the advisory estimate before and after you revise the text' },
      ],
    },
  },
  tr: {
    badge: 'Neler Alacağınızı Görün',
    title: 'Pro & Elite. Uygulama İçinden',
    subtitle: 'Plan araçlarının örnek maketleri. Bunlar canlı müşteri sonuçları değildir.',
    pro: {
      label: 'Pro Plan',
      price: `$${PLAN_PRICES.pro.annual}/yıl`,
      tagline: 'Daha akıllı teklifler ve daha derin analiz',
      cta: 'Pro\'yu Al',
      features: [
        { icon: 'wand', label: 'İş Tanımını Otomatik Doldur', desc: 'Yapay zeka ilanı okur ve alanlarınızı anında doldurur' },
        { icon: 'bar', label: 'Tavsiye uyum tahmini', desc: 'Metnin hangi kısımlarının tahmini etkilediğini görün. Bu bir işveren kararı değildir.' },
        { icon: 'tone', label: 'Ton Optimizasyonu', desc: 'Resmiyet, güven ve ikna seviyelerini ayarlayın' },
        { icon: 'check', label: 'Kredi tabanlı teklifler', desc: 'Aylık kredi hakkınızla teklif oluşturun' },
      ],
    },
    elite: {
      label: 'Elite Plan',
      price: `$${PLAN_PRICES.elite.annual}/yıl`,
      tagline: 'Çoklu iş teklifleri, iletişim taslakları ve mülakat pratiği',
      cta: 'Elite\'e Geç',
      features: [
        { icon: 'zap', label: 'Tek geçişte oluştur', desc: 'İş bağlantısı yapıştır → hazır teklif tek seferde gelir' },
        { icon: 'user', label: 'Önerilen iletişim rolleri', desc: 'İş metninden olası inceleme rollerini tahmin eder. İsimli bir kişiyi tespit etmez.' },
        { icon: 'msg', label: 'Erişim Mesajları', desc: 'LinkedIn ve e-posta iletişimi için taslaklar' },
        { icon: 'target', label: 'Skor Simülasyonu', desc: 'Mevcut vs optimize edilmiş potansiyel skorunuzu görün' },
      ],
    },
  },
  de: {
    badge: 'Sehen Sie, was Sie bekommen',
    title: 'Pro & Elite. In der App',
    subtitle: 'Beispielhafte Mockups der Plan-Tools. Das sind keine echten Kundenergebnisse.',
    pro: {
      label: 'Pro Plan',
      price: `$${PLAN_PRICES.pro.annual}/Jahr`,
      tagline: 'Klügere Angebote und tiefere Analyse',
      cta: 'Pro holen',
      features: [
        { icon: 'wand', label: 'Auto-Fill Stellenbeschreibung', desc: 'Liest die Anzeige und füllt Ihre Felder sofort' },
        { icon: 'bar', label: 'Fit-Schätzung im Detail', desc: 'Sehen Sie, welche Teile des Textes die Schätzung beeinflussen' },
        { icon: 'tone', label: 'Ton-Optimierung', desc: 'Formalität, Vertrauen und Überzeugungskraft anpassen' },
        { icon: 'check', label: 'Credit-basierte Angebote', desc: 'Angebote mit Ihrem monatlichen Credit-Kontingent erstellen' },
      ],
    },
    elite: {
      label: 'Elite Plan',
      price: `$${PLAN_PRICES.elite.annual}/Jahr`,
      tagline: 'Mehrfach-Angebote, Outreach-Entwürfe und Interviewübung',
      cta: 'Elite werden',
      features: [
        { icon: 'zap', label: 'Vollständige Generierung', desc: 'Job-Link einfügen → fertiges Angebot in einem Durchgang' },
        { icon: 'user', label: 'Vorgeschlagene Kontaktrollen', desc: 'Schätzt wahrscheinliche Prüferrollen aus dem Stellentext. Eine benannte Person wird nicht identifiziert.' },
        { icon: 'msg', label: 'Outreach-Nachrichten', desc: 'Entwürfe für LinkedIn- und E-Mail-Ansprache' },
        { icon: 'target', label: 'Score-Simulation', desc: 'Aktueller vs. Optimierter potenzieller Score' },
      ],
    },
  },
  fr: {
    badge: 'Voyez ce que vous obtenez',
    title: 'Pro & Elite. Dans l\'Application',
    subtitle: 'Maquettes illustratives des outils du plan. Ce ne sont pas des résultats clients réels.',
    pro: {
      label: 'Plan Pro',
      price: `$${PLAN_PRICES.pro.annual}/an`,
      tagline: 'Des propositions plus intelligentes et une analyse plus poussée',
      cta: 'Obtenir Pro',
      features: [
        { icon: 'wand', label: 'Auto-remplissage de description', desc: 'Lit l\'annonce et remplit vos champs instantanément' },
        { icon: 'bar', label: 'Estimation indicative d\'adéquation', desc: 'Voyez quelles parties du texte influencent l\'estimation. Ce n\'est pas une décision d\'employeur.' },
        { icon: 'tone', label: 'Optimisation du ton', desc: 'Ajustez la formalité, la confiance et la persuasion' },
        { icon: 'check', label: 'Propositions par crédits', desc: 'Générez des propositions avec votre quota mensuel de crédits' },
      ],
    },
    elite: {
      label: 'Plan Elite',
      price: `$${PLAN_PRICES.elite.annual}/an`,
      tagline: 'Propositions multi-offres, brouillons de contact et entraînement d\'entretien',
      cta: 'Passer à Elite',
      features: [
        { icon: 'zap', label: 'Génération en une passe', desc: 'Collez un lien → proposition finie en un passage' },
        { icon: 'user', label: 'Rôles de contact suggérés', desc: 'Estime les rôles susceptibles d\'examiner l\'offre. N\'identifie pas une personne nommée.' },
        { icon: 'msg', label: 'Messages de prospection', desc: 'Brouillons pour la prospection LinkedIn et e-mail' },
        { icon: 'target', label: 'Simulation de score', desc: 'Score actuel vs potentiel optimisé' },
      ],
    },
  },
};

const iconMap: Record<string, React.ElementType> = {
  wand: Wand2,
  bar: BarChart3,
  tone: TrendingUp,
  check: Check,
  zap: Zap,
  user: UserSearch,
  msg: MessageCircle,
  target: Target,
};

// Fake app mockup components
const ProMockup = () => (
  <div className="rounded-xl border border-border bg-background p-4 space-y-3 text-xs">
    {/* Header bar */}
    <div className="flex items-center justify-between pb-2 border-b border-border">
      <div className="flex items-center gap-2">
        <div className="w-6 h-6 rounded-md bg-primary/20 flex items-center justify-center">
          <Sparkles className="w-3 h-3 text-primary" />
        </div>
        <span className="font-semibold text-foreground text-[11px]">Sovereign Pro</span>
      </div>
      <span className="text-[10px] px-2 py-0.5 rounded-full bg-primary/10 text-primary font-medium">Pro</span>
    </div>
    {/* Auto-fill mockup */}
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Wand2 className="w-3.5 h-3.5 text-primary" />
        <span className="text-muted-foreground">Auto-Fill Active</span>
      </div>
      <div className="rounded-lg bg-muted/50 p-3 space-y-1.5">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Segment</span>
          <span className="text-foreground font-medium">Web Development</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Platform</span>
          <span className="text-foreground font-medium">Upwork</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Tone</span>
          <span className="text-foreground font-medium">Professional</span>
        </div>
      </div>
    </div>
    {/* Score breakdown mockup */}
    <div className="space-y-2 pt-1">
      <div className="flex items-center justify-between">
        <span className="text-muted-foreground flex items-center gap-1.5">
          <BarChart3 className="w-3.5 h-3.5 text-primary" /> Illustrative fit estimate
        </span>
        <span className="text-lg font-bold text-green-500">78%</span>
      </div>
      <div className="space-y-1.5">
        {[
          { label: 'Keyword Match', value: 85 },
          { label: 'Hook Strength', value: 72 },
          { label: 'Specificity', value: 80 },
          { label: 'Tone Fit', value: 74 },
        ].map(f => (
          <div key={f.label}>
            <div className="flex justify-between mb-0.5">
              <span className="text-muted-foreground text-[10px]">{f.label}</span>
              <span className="text-foreground text-[10px] font-medium">{f.value}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
              <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${f.value}%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  </div>
);

const EliteMockup = () => (
  <div className="rounded-xl border border-amber-500/30 bg-background p-4 space-y-3 text-xs">
    {/* Header bar */}
    <div className="flex items-center justify-between pb-2 border-b border-amber-500/20">
      <div className="flex items-center gap-2">
        <div className="w-6 h-6 rounded-md bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center">
          <Crown className="w-3 h-3 text-white" />
        </div>
        <span className="font-semibold text-foreground text-[11px]">Sovereign Elite</span>
      </div>
      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-500 font-medium">Elite</span>
    </div>
    {/* Score simulation */}
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Target className="w-3.5 h-3.5 text-amber-500" />
        <span className="text-muted-foreground">Illustrative fit estimate</span>
      </div>
      <div className="flex items-center gap-4">
        <div className="flex-1 text-center p-2 rounded-lg bg-muted/50">
          <div className="text-[10px] text-muted-foreground mb-1">Current</div>
          <div className="text-xl font-bold text-amber-500">64%</div>
        </div>
        <ArrowRight className="w-4 h-4 text-muted-foreground shrink-0" />
        <div className="flex-1 text-center p-2 rounded-lg bg-green-500/10 border border-green-500/20">
          <div className="text-[10px] text-green-500 mb-1">Optimized</div>
          <div className="text-xl font-bold text-green-500">89%</div>
        </div>
      </div>
    </div>
    {/* Decision maker mockup */}
    <div className="space-y-2 pt-1">
      <div className="flex items-center gap-2">
        <UserSearch className="w-3.5 h-3.5 text-amber-500" />
        <span className="text-muted-foreground">Suggested contact role</span>
      </div>
      <div className="rounded-lg bg-muted/50 p-3 space-y-1.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-full bg-amber-500/20 flex items-center justify-center text-amber-500 font-bold text-[10px]">EX</div>
          <div>
            <div className="text-foreground font-medium text-[11px]">Example role from the job text</div>
            <div className="text-muted-foreground text-[10px]">Illustration only. Not a real person or employer.</div>
          </div>
        </div>
      </div>
    </div>
    {/* Outreach message */}
    <div className="space-y-2 pt-1">
      <div className="flex items-center gap-2">
        <MessageCircle className="w-3.5 h-3.5 text-amber-500" />
        <span className="text-muted-foreground">Outreach Ready</span>
      </div>
      <div className="rounded-lg bg-amber-500/5 border border-amber-500/10 p-2.5 text-[10px] text-muted-foreground leading-relaxed italic">
        "Hi John, I noticed your team is scaling the frontend. I recently led a similar migration at..."
      </div>
    </div>
  </div>
);

export const PlanShowcaseSection = () => {
  const { language } = useLanguage();
  const t = translations[language] || translations.en;

  const plans = [
    {
      ...t.pro,
      isPro: true,
      mockup: <ProMockup />,
      // The card displays the annual price, so checkout must be the annual cycle.
      planId: 'pro' as const,
      billingCycle: SHOWCASE_BILLING_CYCLE,
      link: getCheckoutUrl('pro', true),
      gradient: 'from-primary/10 to-primary/5',
      borderColor: 'border-primary/30',
      accentColor: 'text-primary',
      badgeBg: 'bg-primary/10',
    },
    {
      ...t.elite,
      isPro: false,
      mockup: <EliteMockup />,
      planId: 'elite' as const,
      billingCycle: SHOWCASE_BILLING_CYCLE,
      link: getCheckoutUrl('elite', true),
      gradient: 'from-amber-500/10 to-orange-500/5',
      borderColor: 'border-amber-500/30',
      accentColor: 'text-amber-500',
      badgeBg: 'bg-amber-500/10',
    },
  ];

  return (
    <section className="py-24 bg-background relative overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-primary/5 via-transparent to-transparent" />

      <div className="container mx-auto px-4 relative z-10">
        {/* Header */}
        <div className="text-center mb-16">
          <motion.div
            initial={{ opacity: 1, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={SAFE_VIEWPORT}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 border border-primary/20 mb-6"
          >
            <Sparkles className="w-4 h-4 text-primary" />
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

        {/* Plans */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 max-w-6xl mx-auto">
          {plans.map((plan, idx) => (
            <motion.div
              key={idx}
              initial={{ opacity: 1, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={SAFE_VIEWPORT}
              transition={{ delay: idx * 0.15 }}
              className={`rounded-2xl border ${plan.borderColor} bg-gradient-to-b ${plan.gradient} p-8 flex flex-col`}
            >
              {/* Plan header */}
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  {plan.isPro ? (
                    <Sparkles className={`w-5 h-5 ${plan.accentColor}`} />
                  ) : (
                    <Crown className={`w-5 h-5 ${plan.accentColor}`} />
                  )}
                  <h3 className="text-xl font-bold text-foreground">{plan.label}</h3>
                </div>
                <span className={`text-sm font-semibold ${plan.accentColor} ${plan.badgeBg} px-3 py-1 rounded-full`}>
                  {plan.price}
                </span>
              </div>
              <p className="text-muted-foreground text-sm mb-6">{plan.tagline}</p>

              {/* App mockup */}
              <div className="mb-6">
                {plan.mockup}
              </div>

              {/* Feature list */}
              <ul className="space-y-3 mb-6 flex-1">
                {plan.features.map((feat, i) => {
                  const Icon = asIcon(iconMap[feat.icon], Check);
                  return (
                    <li key={i} className="flex items-start gap-3">
                      <div className={`w-8 h-8 rounded-lg ${plan.badgeBg} flex items-center justify-center shrink-0`}>
                        <Icon className={`w-4 h-4 ${plan.accentColor}`} />
                      </div>
                      <div>
                        <div className="text-sm font-medium text-foreground">{feat.label}</div>
                        <div className="text-xs text-muted-foreground">{feat.desc}</div>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {/* CTA */}
              <CheckoutButton
                href={plan.link}
                planId={plan.planId}
                billingCycle={plan.billingCycle}
                variant={plan.isPro ? 'gold' : 'outline'}
                size="lg"
                className={`w-full ${!plan.isPro ? 'bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white border-0' : ''}`}
              >
                {plan.cta} · {plan.price}
                <ArrowRight className="w-4 h-4 ml-2" />
              </CheckoutButton>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
};

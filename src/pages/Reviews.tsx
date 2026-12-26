import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/seo/SEOHead';
import { useLanguage } from '@/i18n/LanguageContext';
import { Star, Quote, ShieldCheck, Flag } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { REVIEW_MODERATION_POLICY_SUMMARY } from '@/lib/reviews/moderation';
import { SELLER_PROFILE } from '@/config/legal';

interface Review {
  id: string;
  name: string;
  role: string | null;
  company: string | null;
  rating: number;
  content: string;
  avatar_url: string | null;
}

// Only genuine, approved reviews from the database are ever shown. No placeholder testimonials.

const translations = {
  en: {
    title: 'All Reviews',
    subtitle: 'Honest feedback from freelancers and professionals using Sovereign.',
    avgRating: 'Average Rating',
    totalReviews: 'Total Reviews',
    reportViolation: 'Report policy violation',
  },
  tr: {
    title: 'Tüm Yorumlar',
    subtitle: 'Sovereign kullanan freelancerlar ve profesyonellerden dürüst geri bildirimler.',
    avgRating: 'Ortalama Puan',
    totalReviews: 'Toplam Yorum',
    reportViolation: 'Politika ihlali bildir',
  },
  de: {
    title: 'Alle Bewertungen',
    subtitle: 'Ehrliches Feedback von Freelancern und Fachleuten, die Sovereign nutzen.',
    avgRating: 'Durchschnittliche Bewertung',
    totalReviews: 'Gesamtbewertungen',
    reportViolation: 'Richtlinienverstoß melden',
  },
  fr: {
    title: 'Tous les avis',
    subtitle: 'Retours honnêtes de freelances et professionnels utilisant Sovereign.',
    avgRating: 'Note moyenne',
    totalReviews: 'Total des avis',
    reportViolation: 'Signaler un abus',
  },
};

const Reviews = () => {
  const { language } = useLanguage();
  const t = translations[language] || translations.en;

  const { data: dbReviews = [] } = useQuery({
    queryKey: ['reviews-all'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('reviews')
        .select('*')
        .eq('is_approved', true)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return data as Review[];
    },
  });

  const reviews = dbReviews;
  const avgRating = reviews.length > 0 ? (reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1) : '-';

  return (
    <div className="min-h-screen bg-background">
      <SEOHead
        title="Customer Reviews | Sovereign"
        description="Read verified customer reviews and our transparent, fair moderation policy on Sovereign."
        canonical="https://sovereignapp.pro/reviews"
      />
      <Header />
      <main className="pt-40 pb-16">
        <div className="container mx-auto px-4">
          <div className="text-center mb-12">
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary/10 border border-primary/20 mb-4">
              <Star className="w-4 h-4 text-primary fill-primary" />
            </div>
            <h1 className="text-3xl md:text-5xl font-bold text-foreground mb-4">{t.title}</h1>
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto mb-8">{t.subtitle}</p>

            <div className="flex items-center justify-center gap-8">
              <div className="text-center">
                <div className="flex items-center gap-1 justify-center mb-1">
                  <Star className="w-5 h-5 text-amber-500 fill-amber-500" />
                  <span className="text-2xl font-bold text-foreground">{avgRating}</span>
                </div>
                <span className="text-sm text-muted-foreground">{t.avgRating}</span>
              </div>
              <div className="w-px h-10 bg-border" />
              <div className="text-center">
                <span className="text-2xl font-bold text-foreground">{reviews.length}</span>
                <p className="text-sm text-muted-foreground">{t.totalReviews}</p>
              </div>
            </div>

            <div className="mt-8 max-w-2xl mx-auto rounded-xl border border-border bg-card/60 px-4 py-3 text-xs text-muted-foreground flex items-start gap-2.5 text-left">
              <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <p>{REVIEW_MODERATION_POLICY_SUMMARY}</p>
            </div>
          </div>

          {reviews.length === 0 && (
            <p className="text-center text-muted-foreground" data-testid="no-reviews">No customer reviews have been published yet.</p>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 max-w-6xl mx-auto">
            {reviews.map((review) => (
              <div
                key={review.id}
                className="group p-6 rounded-2xl border border-border bg-card hover:border-primary/30 transition-all duration-300 relative flex flex-col justify-between"
              >
                <div>
                  <Quote className="absolute top-4 right-4 w-8 h-8 text-primary/10" />

                  <div className="flex gap-0.5 mb-4">
                    {[...Array(5)].map((_, i) => {
                      if (i < Math.floor(review.rating)) {
                        return <Star key={i} className="w-4 h-4 text-amber-500 fill-amber-500" />;
                      }
                      if (i === Math.floor(review.rating) && review.rating % 1 >= 0.5) {
                        return (
                          <div key={i} className="relative w-4 h-4">
                            <Star className="w-4 h-4 text-muted-foreground/30 absolute" />
                            <div className="overflow-hidden w-[50%] absolute">
                              <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
                            </div>
                          </div>
                        );
                      }
                      return <Star key={i} className="w-4 h-4 text-muted-foreground/30" />;
                    })}
                  </div>

                  <p className="text-muted-foreground mb-6 leading-relaxed">
                    "{review.content}"
                  </p>
                </div>

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-border/50">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-primary font-semibold shrink-0">
                      {review.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="font-medium text-foreground truncate">{review.name}</p>
                      {(review.role || review.company) && (
                        <p className="text-sm text-muted-foreground truncate">
                          {review.role}{review.role && review.company && ' · '}{review.company}
                        </p>
                      )}
                    </div>
                  </div>
                  <a
                    href={`mailto:${SELLER_PROFILE.supportEmail}?subject=${encodeURIComponent(`Review policy report (${review.id})`)}&body=${encodeURIComponent(`Please review submission ${review.id} for spam, PII exposure, or abuse.`)}`}
                    className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 shrink-0"
                    title={t.reportViolation}
                  >
                    <Flag className="w-3 h-3" />
                    <span className="sr-only sm:not-sr-only">{t.reportViolation}</span>
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Reviews;

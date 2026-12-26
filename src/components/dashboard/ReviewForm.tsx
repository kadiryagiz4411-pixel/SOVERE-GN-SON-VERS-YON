import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Star, Send, Loader2, Clock, ChevronDown, ChevronUp, ShieldCheck, LifeBuoy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/i18n/LanguageContext';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { assessReviewSubmission, REVIEW_MODERATION_POLICY_SUMMARY } from '@/lib/reviews/moderation';

const reviewSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  role: z.string().trim().max(100).optional(),
  company: z.string().trim().max(100).optional(),
  rating: z.number().min(1).max(5),
  content: z.string().trim().min(10, 'Review must be at least 10 characters').max(1000),
  publicConsent: z.boolean().refine((v) => v === true, {
    message: 'Please confirm that you consent to publishing this review on Sovereign’s public Reviews page.',
  }),
});

type ReviewFormData = z.infer<typeof reviewSchema>;

interface ExistingReview {
  id: string;
  name: string;
  role: string | null;
  company: string | null;
  rating: number;
  content: string;
  is_approved: boolean;
}

interface ReviewFormProps {
  userId: string;
  userName?: string | null;
}

export const ReviewForm = ({ userId, userName }: ReviewFormProps) => {
  const { t, language } = useLanguage();
  const isTr = language === 'tr';
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [existingReview, setExistingReview] = useState<ExistingReview | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [hoveredStar, setHoveredStar] = useState(0);

  const form = useForm<ReviewFormData>({
    resolver: zodResolver(reviewSchema),
    defaultValues: {
      name: userName || '',
      role: '',
      company: '',
      rating: 5,
      content: '',
      publicConsent: false,
    },
  });

  useEffect(() => {
    const fetchExistingReview = async () => {
      const { data } = await supabase
        .from('reviews')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      if (data) {
        setExistingReview(data);
        form.reset({
          name: data.name,
          role: data.role || '',
          company: data.company || '',
          rating: data.rating,
          content: data.content,
          publicConsent: true,
        });
      }
    };

    void fetchExistingReview();
  }, [userId, form]);

  const onSubmit = async (data: ReviewFormData) => {
    // Fair policy check: legitimate 1-5 star criticism is always accepted;
    // only concrete violations (PII exposure, spam links, threats, gibberish) are blocked with guidance.
    const assessment = assessReviewSubmission({
      rating: data.rating,
      content: data.content,
      name: data.name,
    });
    if (assessment.requiresHold) {
      toast.error(
        isTr
          ? `Yorum güvenlik kontrolünden geçemedi (${assessment.flags.join(', ')}). Lütfen kişisel iletişim bilgisi veya spam bağlantı eklemeden deneyin.`
          : `Please edit before submitting (${assessment.flags.join(', ')}). Remove personal contact details, spam links, or abusive language — honest criticism is always welcome.`,
      );
      return;
    }

    setIsSubmitting(true);

    try {
      if (existingReview) {
        const { error } = await supabase
          .from('reviews')
          .update({
            name: data.name,
            role: data.role || null,
            company: data.company || null,
            rating: data.rating,
            content: data.content,
            is_approved: false,
          })
          .eq('id', existingReview.id);

        if (error) throw error;

        setExistingReview({
          ...existingReview,
          name: data.name,
          role: data.role || null,
          company: data.company || null,
          rating: data.rating,
          content: data.content,
          is_approved: false,
        });

        toast.success(t.reviewForm?.updated || 'Review updated and queued for policy review.');
      } else {
        const { data: newReview, error } = await supabase
          .from('reviews')
          .insert({
            user_id: userId,
            name: data.name,
            role: data.role || null,
            company: data.company || null,
            rating: data.rating,
            content: data.content,
            is_approved: false,
          })
          .select()
          .single();

        if (error) throw error;

        setExistingReview(newReview);
        toast.success(t.reviewForm?.success || 'Review submitted and queued for policy review.');
      }

      setIsExpanded(false);
    } catch (error: unknown) {
      console.error('Review submission error:', error);
      toast.error(t.reviewForm?.error || 'Failed to submit review');
    } finally {
      setIsSubmitting(false);
    }
  };

  const currentRating = form.watch('rating');

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      <button
        type="button"
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full p-4 flex items-center justify-between hover:bg-muted/50 transition-colors"
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-primary/20 to-amber-500/20 flex items-center justify-center">
            <Star className="w-5 h-5 text-primary" />
          </div>
          <div className="text-left">
            <h3 className="font-semibold text-foreground">
              {t.reviewForm?.title || 'Share Your Experience'}
            </h3>
            {existingReview && !existingReview.is_approved && (
              <p className="text-xs text-amber-500 flex items-center gap-1">
                <Clock className="w-3 h-3" />
                {t.reviewForm?.pending || 'Queued for spam & safety review'}
              </p>
            )}
            {existingReview && existingReview.is_approved && (
              <p className="text-xs text-green-500">
                {t.reviewForm?.approved || 'Your review is live!'}
              </p>
            )}
            {!existingReview && (
              <p className="text-xs text-muted-foreground">
                {isTr ? 'Her puan (1–5 yıldız) dürüstçe değerlendirilir' : 'Honest feedback (1–5 stars) is always welcome'}
              </p>
            )}
          </div>
        </div>
        {isExpanded ? (
          <ChevronUp className="w-5 h-5 text-muted-foreground" />
        ) : (
          <ChevronDown className="w-5 h-5 text-muted-foreground" />
        )}
      </button>

      {isExpanded && (
        <div className="p-4 pt-3 border-t border-border space-y-4">
          <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p>{REVIEW_MODERATION_POLICY_SUMMARY}</p>
              <p>
                {isTr ? 'Özel destek veya fatura sorunu için ' : 'For private feedback, billing, or support issues, '}
                <Link to="/contact" className="text-primary underline hover:opacity-80 inline-flex items-center gap-1">
                  <LifeBuoy className="w-3 h-3" />
                  {isTr ? 'Destek ile iletişime geçin' : 'contact support directly'}
                </Link>
                .
              </p>
            </div>
          </div>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="rating"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t.reviewForm?.rating || 'Rating'}</FormLabel>
                    <FormControl>
                      <div className="flex gap-1">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            aria-label={`${star} star${star > 1 ? 's' : ''}`}
                            onClick={() => field.onChange(star)}
                            onMouseEnter={() => setHoveredStar(star)}
                            onMouseLeave={() => setHoveredStar(0)}
                            className="p-1 transition-transform hover:scale-110"
                          >
                            <Star
                              className={cn(
                                'w-6 h-6 transition-colors',
                                (hoveredStar || currentRating) >= star
                                  ? 'fill-amber-400 text-amber-400'
                                  : 'text-muted-foreground',
                              )}
                            />
                          </button>
                        ))}
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t.reviewForm?.name || 'Your Name'}</FormLabel>
                    <FormControl>
                      <Input placeholder="Alex M." {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="role"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t.reviewForm?.role || 'Your Role'}</FormLabel>
                      <FormControl>
                        <Input placeholder="Freelancer" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="company"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t.reviewForm?.company || 'Company (optional)'}</FormLabel>
                      <FormControl>
                        <Input placeholder="Independent" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="content"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t.reviewForm?.content || 'Your Review'}</FormLabel>
                    <FormControl>
                      <Textarea
                        placeholder={t.reviewForm?.contentPlaceholder || 'Share what worked well and what could be improved...'}
                        className="min-h-[100px] resize-none"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="publicConsent"
                render={({ field }) => (
                  <FormItem className="flex flex-row items-start space-x-2.5 space-y-0 rounded-lg border border-border/70 p-3">
                    <FormControl>
                      <Checkbox
                        checked={field.value}
                        onCheckedChange={(checked) => field.onChange(checked === true)}
                      />
                    </FormControl>
                    <div className="space-y-1 leading-none">
                      <FormLabel className="text-xs font-normal text-muted-foreground cursor-pointer">
                        {isTr
                          ? 'Bu yorumun ve görünen adımın Sovereign’ın herkese açık Yorumlar sayfasında yayınlanmasına izin veriyorum.'
                          : 'I consent to publishing this review and display name on Sovereign’s public Reviews page.'}
                      </FormLabel>
                      <FormMessage />
                    </div>
                  </FormItem>
                )}
              />

              <Button type="submit" variant="gold" className="w-full" disabled={isSubmitting}>
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    {t.common?.loading || 'Loading...'}
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4 mr-2" />
                    {existingReview
                      ? (t.reviewForm?.update || 'Update Review')
                      : (t.reviewForm?.submit || 'Submit Public Review')}
                  </>
                )}
              </Button>
            </form>
          </Form>
        </div>
      )}
    </div>
  );
};

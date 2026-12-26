import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CheckCircle2, Copy, Loader2, ShieldAlert, ShieldCheck, Star, PauseCircle } from 'lucide-react';
import { toast } from 'sonner';
import {
  assessReviewSubmission,
  REVIEW_MODERATION_POLICY_SUMMARY,
  SUPPORT_RESPONSE_TEMPLATES,
  type ModerationReasonCode,
} from '@/lib/reviews/moderation';

interface AdminReviewRow {
  id: string;
  user_id: string;
  name: string;
  role: string | null;
  company: string | null;
  rating: number;
  content: string;
  is_approved: boolean;
  created_at: string;
}

const HOLD_REASONS: Array<{ value: ModerationReasonCode; label: string }> = [
  { value: 'spam_links', label: 'Spam or malicious links' },
  { value: 'pii_exposure', label: 'Personal information exposure (PII)' },
  { value: 'harassment_or_threat', label: 'Threats, harassment, or hate speech' },
  { value: 'duplicate_or_gibberish', label: 'Automated bot / gibberish / duplicate' },
  { value: 'impersonation_or_fraud', label: 'Impersonation or provable fraud' },
];

export function AdminReviewModeration() {
  const [reviews, setReviews] = useState<AdminReviewRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [holdReasons, setHoldReasons] = useState<Record<string, ModerationReasonCode>>({});
  const [showTemplates, setShowTemplates] = useState(false);

  const loadReviews = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('reviews')
        .select('id, user_id, name, role, company, rating, content, is_approved, created_at')
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) throw error;
      setReviews((data || []) as AdminReviewRow[]);
    } catch (err) {
      console.error('[AdminReviewModeration] load failed:', err);
      toast.error('Failed to load reviews');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReviews();
  }, [loadReviews]);

  const handleApprove = async (review: AdminReviewRow) => {
    setBusyId(review.id);
    try {
      const { error } = await supabase
        .from('reviews')
        .update({ is_approved: true })
        .eq('id', review.id);
      if (error) throw error;
      setReviews((prev) => prev.map((r) => (r.id === review.id ? { ...r, is_approved: true } : r)));
      toast.success(`Approved ${review.rating}★ review by ${review.name}`);
    } catch (err) {
      console.error('[AdminReviewModeration] approve failed:', err);
      toast.error('Could not approve review');
    } finally {
      setBusyId(null);
    }
  };

  const handleHold = async (review: AdminReviewRow) => {
    const reason = holdReasons[review.id];
    if (!reason) {
      toast.error('Select a concrete policy violation reason before holding a review. Low ratings alone cannot be held.');
      return;
    }
    setBusyId(review.id);
    try {
      const { error } = await supabase
        .from('reviews')
        .update({ is_approved: false })
        .eq('id', review.id);
      if (error) throw error;
      setReviews((prev) => prev.map((r) => (r.id === review.id ? { ...r, is_approved: false } : r)));
      toast.success(`Held review (${reason}). Record kept for audit/appeal.`);
    } catch (err) {
      console.error('[AdminReviewModeration] hold failed:', err);
      toast.error('Could not hold review');
    } finally {
      setBusyId(null);
    }
  };

  const copyTemplate = async (title: string, body: string) => {
    try {
      await navigator.clipboard.writeText(body);
      toast.success(`Copied "${title}" template`);
    } catch {
      toast.error('Copy failed');
    }
  };

  return (
    <div className="space-y-6 mt-8">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" />
            Fair Review Moderation
          </CardTitle>
          <CardDescription>{REVIEW_MODERATION_POLICY_SUMMARY}</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin mr-2" />
              Loading reviews...
            </div>
          ) : reviews.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">No submitted reviews yet.</p>
          ) : (
            <div className="space-y-4">
              {reviews.map((review) => {
                const check = assessReviewSubmission({
                  rating: review.rating,
                  content: review.content,
                  name: review.name,
                });
                const isBusy = busyId === review.id;
                return (
                  <div key={review.id} className="rounded-xl border border-border p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm">{review.name}</span>
                        <span className="inline-flex items-center gap-0.5 text-amber-500 text-xs font-medium">
                          <Star className="h-3.5 w-3.5 fill-amber-500" />
                          {review.rating}/5
                        </span>
                        <Badge variant={review.is_approved ? 'default' : 'secondary'}>
                          {review.is_approved ? 'Published' : 'Pending / Held'}
                        </Badge>
                        {check.requiresHold ? (
                          <Badge variant="destructive" className="gap-1">
                            <ShieldAlert className="h-3 w-3" />
                            Policy flag: {check.flags.join(', ')}
                          </Badge>
                        ) : check.category === 'legitimate_criticism' ? (
                          <Badge variant="outline" className="border-amber-500/40 text-amber-500">
                            Legitimate criticism — publishable
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="border-emerald-500/40 text-emerald-500">
                            Clean
                          </Badge>
                        )}
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {new Date(review.created_at).toLocaleDateString()}
                      </span>
                    </div>

                    <p className="text-sm text-muted-foreground whitespace-pre-wrap">"{review.content}"</p>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/60">
                      <Button
                        size="sm"
                        variant={review.is_approved ? 'outline' : 'default'}
                        disabled={isBusy || review.is_approved}
                        onClick={() => void handleApprove(review)}
                      >
                        <CheckCircle2 className="h-4 w-4 mr-1.5" />
                        Approve & Publish
                      </Button>

                      <Select
                        value={holdReasons[review.id] || ''}
                        onValueChange={(v) => setHoldReasons((prev) => ({ ...prev, [review.id]: v as ModerationReasonCode }))}
                      >
                        <SelectTrigger className="w-[240px] h-9 text-xs">
                          <SelectValue placeholder="Policy violation reason (required to hold)" />
                        </SelectTrigger>
                        <SelectContent>
                          {HOLD_REASONS.map((r) => (
                            <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void handleHold(review)}
                      >
                        <PauseCircle className="h-4 w-4 mr-1.5" />
                        Hold / Unpublish
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">Support Response Templates</CardTitle>
            <CardDescription>
              Policy-accurate templates for acknowledging, investigating, and resolving customer issues.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => setShowTemplates((v) => !v)}>
            {showTemplates ? 'Hide templates' : `Show templates (${SUPPORT_RESPONSE_TEMPLATES.length})`}
          </Button>
        </CardHeader>
        {showTemplates && (
          <CardContent className="grid gap-3 md:grid-cols-2">
            {SUPPORT_RESPONSE_TEMPLATES.map((tpl) => (
              <div key={tpl.id} className="rounded-xl border border-border p-4 flex flex-col justify-between gap-3">
                <div>
                  <p className="font-semibold text-sm">{tpl.title}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Subject: {tpl.subject}</p>
                  <pre className="mt-2 whitespace-pre-wrap font-sans text-xs text-muted-foreground bg-muted/40 rounded-lg p-2.5">
                    {tpl.body}
                  </pre>
                </div>
                <Button size="sm" variant="outline" onClick={() => void copyTemplate(tpl.title, tpl.body)}>
                  <Copy className="h-3.5 w-3.5 mr-1.5" />
                  Copy template
                </Button>
              </div>
            ))}
          </CardContent>
        )}
      </Card>
    </div>
  );
}

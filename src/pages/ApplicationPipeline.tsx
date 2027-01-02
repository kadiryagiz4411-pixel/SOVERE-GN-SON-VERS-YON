import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { STARTUP_TIMEOUT_MS, withTimeout } from '@/lib/withTimeout';
import { useLanguage } from '@/i18n/LanguageContext';
import { MobileBottomNav, SwipeablePageWrapper } from '@/components/MobileBottomNav';
import {
  Crown, ArrowLeft, Plus, Loader2, GripVertical, ExternalLink,
  Trash2, ChevronDown, ChevronUp, Send, Eye, MessageCircle, Trophy, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { User } from '@supabase/supabase-js';
import {
  PIPELINE_STATUSES,
  PIPELINE_STATUS_LABELS,
  interviewPrepFromEvidence,
  learningObservations,
  normalizePipelineStatus,
  pipelineStats,
  userReportedOutcomeMetrics,
  followUpFromRecord,
  pipelineWritePayload,
  readPipelineMeta,
  rejectionReviewObservations,
  type PipelineStatus,
} from '@/lib/applicationPipeline';
import { decideApplicationWrite, findExistingApplication, isUniqueViolation } from '@/lib/applicationIdentity';
import { trackEvent } from '@/lib/analytics';
import { Input as DateInput } from '@/components/ui/input';
import { DEFAULT_ALERT_PREFERENCES, readAlertPreferencesFromRoadmap } from '@/lib/careerProfile';

interface Application {
  id: string;
  user_id: string;
  job_title: string;
  company: string;
  job_url: string;
  job_description: string;
  generated_proposal: string;
  status: string;
  acceptance_score: number | null;
  notes: string;
  created_at: string;
  updated_at: string;
  follow_up_at?: string | null;
  follow_up_done?: boolean | null;
}

const COLUMN_COLORS: Record<PipelineStatus, string> = {
  saved: 'border-slate-500/30 bg-slate-500/5',
  preparing: 'border-cyan-500/30 bg-cyan-500/5',
  ready_to_apply: 'border-indigo-500/30 bg-indigo-500/5',
  applied: 'border-blue-500/30 bg-blue-500/5',
  waiting: 'border-amber-500/30 bg-amber-500/5',
  interview: 'border-purple-500/30 bg-purple-500/5',
  offer: 'border-green-500/30 bg-green-500/5',
  rejected: 'border-destructive/30 bg-destructive/5',
  withdrawn: 'border-muted bg-muted/20',
  closed: 'border-muted bg-muted/10',
};

const translations = {
  en: {
    title: 'Application Pipeline',
    subtitle: 'Track your applications from submission to success',
    addNew: 'Add Application',
    empty: 'No applications yet',
    emptyHint: 'Generate a proposal, then save it here',
    jobTitle: 'Job Title',
    company: 'Company',
    jobUrl: 'Job URL',
    notes: 'Notes',
    save: 'Save',
    cancel: 'Cancel',
    viewProposal: 'View Proposal',
    moveToApplied: 'Applied',
    moveToAwaiting: 'Awaiting',
    moveToInterview: 'Interview',
    moveToWon: 'Won',
    moveToLost: 'Lost',
  },
  tr: {
    title: 'Başvuru Pipeline',
    subtitle: 'Başvurularınızı gönderimden başarıya kadar takip edin',
    addNew: 'Başvuru Ekle',
    empty: 'Henüz başvuru yok',
    emptyHint: 'Bir teklif oluşturun, sonra buraya kaydedin',
    jobTitle: 'İş Başlığı',
    company: 'Şirket',
    jobUrl: 'İş URL',
    notes: 'Notlar',
    save: 'Kaydet',
    cancel: 'İptal',
    viewProposal: 'Teklifi Gör',
    moveToApplied: 'Başvuruldu',
    moveToAwaiting: 'Beklemede',
    moveToInterview: 'Mülakat',
    moveToWon: 'Kazanıldı',
    moveToLost: 'Kaybedildi',
  },
  de: {
    title: 'Bewerbungs-Pipeline',
    subtitle: 'Verfolgen Sie Ihre Bewerbungen von der Einreichung bis zum Erfolg',
    addNew: 'Bewerbung hinzufügen',
    empty: 'Noch keine Bewerbungen',
    emptyHint: 'Erstellen Sie einen Vorschlag und speichern Sie ihn hier',
    jobTitle: 'Stellenbezeichnung',
    company: 'Unternehmen',
    jobUrl: 'Stellen-URL',
    notes: 'Notizen',
    save: 'Speichern',
    cancel: 'Abbrechen',
    viewProposal: 'Vorschlag ansehen',
    moveToApplied: 'Beworben',
    moveToAwaiting: 'Wartend',
    moveToInterview: 'Interview',
    moveToWon: 'Gewonnen',
    moveToLost: 'Verloren',
  },
  fr: {
    title: 'Pipeline de candidatures',
    subtitle: 'Suivez vos candidatures de la soumission au succès',
    addNew: 'Ajouter une candidature',
    empty: 'Aucune candidature encore',
    emptyHint: 'Générez une proposition, puis enregistrez-la ici',
    jobTitle: 'Titre du poste',
    company: 'Entreprise',
    jobUrl: 'URL du poste',
    notes: 'Notes',
    save: 'Enregistrer',
    cancel: 'Annuler',
    viewProposal: 'Voir la proposition',
    moveToApplied: 'Candidaté',
    moveToAwaiting: 'En attente',
    moveToInterview: 'Entretien',
    moveToWon: 'Gagné',
    moveToLost: 'Perdu',
  },
};

const ApplicationPipeline = () => {
  const { language } = useLanguage();
  const navigate = useNavigate();
  const t = translations[language] || translations.en;
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [applications, setApplications] = useState<Application[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [expandedCard, setExpandedCard] = useState<string | null>(null);
  const [newApp, setNewApp] = useState({ job_title: '', company: '', job_url: '', notes: '' });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cvEvidence, setCvEvidence] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [followUpReminders, setFollowUpReminders] = useState(DEFAULT_ALERT_PREFERENCES.followUpReminders);

  useEffect(() => {
    let cancelled = false;
    const watchdog = window.setTimeout(() => {
      if (!cancelled) setLoading(false);
    }, STARTUP_TIMEOUT_MS);

    const init = async () => {
      try {
        const result = await withTimeout(
          supabase.auth.getSession().then((r) => ({ timedOut: false as const, ...r })),
          STARTUP_TIMEOUT_MS,
          { timedOut: true as const, data: { session: null }, error: null },
        );
        if (cancelled) return;
        if (result.timedOut) {
          setLoadError('Your session took too long to load. Reload this page to see your applications.');
          return;
        }
        if (!result.data.session) { navigate('/auth'); return; }
        setUser(result.data.session.user);
        await fetchApplications(result.data.session.user.id);
        const { data: profileRow } = await supabase
          .from('profiles')
          .select('experience, portfolio_projects, career_roadmap')
          .eq('user_id', result.data.session.user.id)
          .maybeSingle();
        let cvText = String((profileRow as { experience?: string } | null)?.experience || '');
        try { cvText = localStorage.getItem('sovereign_last_cv') || cvText; } catch { /* storage unavailable */ }
        if (!cancelled) {
          setCvEvidence(cvText);
          const projects = Array.isArray((profileRow as { portfolio_projects?: Array<{ url?: string }> } | null)?.portfolio_projects)
            ? (profileRow as { portfolio_projects: Array<{ url?: string }> }).portfolio_projects
            : [];
          setPortfolioUrl(String(projects.find((project) => project?.url)?.url || ''));
          setFollowUpReminders(readAlertPreferencesFromRoadmap((profileRow as { career_roadmap?: unknown } | null)?.career_roadmap).followUpReminders);
        }
      } catch (err) {
        console.error('[Sovereign Load Error]:', 'ApplicationPipeline session', err);
        if (!cancelled) setLoadError('Applications could not be loaded. Reload this page and try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void init();
    return () => {
      cancelled = true;
      window.clearTimeout(watchdog);
    };
  }, [navigate]);

  const fetchApplications = async (userId: string) => {
    try {
      const result = await withTimeout(
        supabase
          .from('applications')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .then((response) => ({ timedOut: false as const, ...response })),
        STARTUP_TIMEOUT_MS,
        { timedOut: true as const, data: null, error: null },
      );
      if (result.timedOut) {
        setLoadError('Applications took too long to load. Reload this page and try again.');
        return;
      }
      if (result.error) {
        setLoadError('Applications could not be loaded. Reload this page and try again.');
        return;
      }
      setLoadError(null);
      setApplications((result.data || []) as Application[]);
    } catch (err) {
      console.error('[Sovereign Load Error]:', 'ApplicationPipeline fetch', err);
      setLoadError('Applications could not be loaded. Reload this page and try again.');
    }
  };

  const handleAdd = async () => {
    if (!user || !newApp.job_title.trim()) return;
    if (newApp.job_url.trim()) {
      const existing = findExistingApplication(applications, { jobUrl: newApp.job_url });
      const decision = decideApplicationWrite({ intent: 'save', jobUrl: newApp.job_url, existing });
      if (decision.action === 'duplicate' || decision.action === 'invalid') {
        toast.message(decision.message);
        return;
      }
    }
    const { error } = await supabase.from('applications').insert({
      user_id: user.id,
      job_title: newApp.job_title,
      company: newApp.company,
      job_url: newApp.job_url,
      notes: newApp.notes,
      status: 'saved',
    });
    if (error && isUniqueViolation(error)) {
      toast.message('This listing is already in your pipeline. The existing application was left unchanged.');
      return;
    }
    if (error) { toast.error('Failed to add'); return; }
    trackEvent('application_created', { status: 'saved' });
    toast.success('Saved. Mark it applied only after you submit it yourself.');
    setNewApp({ job_title: '', company: '', job_url: '', notes: '' });
    setShowAddForm(false);
    await fetchApplications(user.id);
  };

  const handleStatusChange = async (appId: string, newStatus: string) => {
    const { error } = await supabase
      .from('applications')
      .update({ status: newStatus })
      .eq('id', appId);
    if (error) { toast.error('Failed to update'); return; }
    setApplications(prev => prev.map(a => a.id === appId ? { ...a, status: newStatus } : a));
    trackEvent('application_status_updated', { status: newStatus });
    if (newStatus === 'interview') trackEvent('application_interview_marked');
    if (newStatus === 'offer' || newStatus === 'rejected') trackEvent('application_outcome_reported', { outcome: newStatus });
    toast.success(`Moved to ${newStatus}`);
  };

  const handleDelete = async (appId: string) => {
    const { error } = await supabase.from('applications').delete().eq('id', appId);
    if (error) { toast.error('Failed to delete'); return; }
    setApplications(prev => prev.filter(a => a.id !== appId));
    toast.success('Deleted');
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (loadError && !applications.length) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-6">
        <p className="text-sm text-muted-foreground text-center">{loadError}</p>
      </div>
    );
  }

  const getColumnApps = (status: string) => applications.filter(a => normalizePipelineStatus(a.status) === status);
  const stats = pipelineStats(applications);
  const outcomes = userReportedOutcomeMetrics(applications);
  const observations = learningObservations(applications, { portfolioUrl });

  return (
    <SwipeablePageWrapper>
      <div className="min-h-screen bg-background">
        {/* Header */}
        <header className="sticky top-0 z-40 bg-background/95 backdrop-blur-sm border-b border-border">
          <div className="container mx-auto px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Link to="/dashboard">
                <Button variant="ghost" size="icon"><ArrowLeft className="w-5 h-5" /></Button>
              </Link>
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary to-amber-600 flex items-center justify-center">
                  <Crown className="w-4 h-4 text-primary-foreground" />
                </div>
                <span className="text-lg font-bold text-foreground">{t.title}</span>
              </div>
            </div>
            <Button variant="gold" size="sm" onClick={() => setShowAddForm(true)} className="gap-1">
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">{t.addNew}</span>
            </Button>
          </div>
        </header>

        <main className="container mx-auto px-4 py-6 pb-24 lg:pb-8">
          <p className="text-sm text-muted-foreground text-center mb-6">{t.subtitle}</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6" data-testid="pipeline-stats">
            {[
              ['Saved', stats.saved],
              ['Prepared', stats.prepared],
              ['Submitted', stats.submitted],
              ['Waiting', stats.waiting],
              ['Interviews', stats.interviews],
              ['Offers', stats.offers],
              ['Rejected', stats.rejections],
              ['Follow-ups due', stats.followUpsDue],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl border border-border bg-card p-3">
                <p className="text-[11px] text-muted-foreground">{label}</p>
                <p className="text-xl font-semibold text-foreground">{value}</p>
              </div>
            ))}
          </div>
          {followUpReminders && stats.followUpsDue > 0 ? (
            <p className="text-sm text-foreground text-center mb-4">
              {stats.followUpsDue} follow-up {stats.followUpsDue === 1 ? 'date is' : 'dates are'} due. These reminders stay in the app and are not emailed.
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground text-center mb-4">{outcomes.message}</p>
          {outcomes.ready ? (
            <p className="text-xs text-muted-foreground text-center mb-4">
              User-recorded interviews or offers: {outcomes.interviews}. Offers: {outcomes.offers}. Rejections: {outcomes.rejections}.
            </p>
          ) : null}
          {stats.total === 0 && (
            <p className="text-sm text-muted-foreground text-center mb-4">No applications yet. Save an opportunity from Apply Queue, then confirm when you have applied.</p>
          )}
          {observations.length > 0 && (
            <div className="rounded-xl border border-border bg-card p-4 mb-6">
              <p className="text-xs font-semibold uppercase text-muted-foreground mb-2">From your application history</p>
              <ul className="space-y-1">
                {observations.map((item) => <li key={item} className="text-sm text-foreground/80">{item}</li>)}
              </ul>
            </div>
          )}

          {/* Add Form Modal */}
          {showAddForm && (
            <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm flex items-center justify-center p-4">
              <div className="bg-card border border-border rounded-xl p-6 w-full max-w-md shadow-xl">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-semibold text-foreground">{t.addNew}</h3>
                  <Button variant="ghost" size="icon" onClick={() => setShowAddForm(false)}>
                    <X className="w-4 h-4" />
                  </Button>
                </div>
                <div className="space-y-3">
                  <Input placeholder={t.jobTitle} value={newApp.job_title} onChange={(e) => setNewApp({ ...newApp, job_title: e.target.value })} />
                  <Input placeholder={t.company} value={newApp.company} onChange={(e) => setNewApp({ ...newApp, company: e.target.value })} />
                  <Input placeholder={t.jobUrl} value={newApp.job_url} onChange={(e) => setNewApp({ ...newApp, job_url: e.target.value })} />
                  <Input placeholder={t.notes} value={newApp.notes} onChange={(e) => setNewApp({ ...newApp, notes: e.target.value })} />
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setShowAddForm(false)} className="flex-1">{t.cancel}</Button>
                    <Button variant="gold" onClick={handleAdd} className="flex-1">{t.save}</Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Kanban Board - horizontal scroll on mobile */}
          <div className="flex gap-4 overflow-x-auto pb-4 snap-x snap-mandatory">
            {PIPELINE_STATUSES.map((status) => {
              const col = { id: status, label: PIPELINE_STATUS_LABELS[status][language === 'tr' ? 'tr' : 'en'], color: COLUMN_COLORS[status] };
              const colApps = getColumnApps(col.id);
              return (
                <div key={col.id} className={`min-w-[260px] sm:min-w-[220px] flex-1 rounded-xl border ${col.color} p-3 snap-start`}>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-sm font-semibold text-foreground">{col.label}</span>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-muted text-muted-foreground">{colApps.length}</span>
                  </div>

                  {colApps.length === 0 ? (
                    <p className="text-xs text-muted-foreground italic text-center py-4">{t.empty}</p>
                  ) : (
                    <div className="space-y-2">
                      {colApps.map((app) => (
                        <div key={app.id} className="rounded-lg border border-border bg-card p-3 shadow-sm">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-foreground truncate">{app.job_title}</p>
                              {app.company && <p className="text-xs text-muted-foreground truncate">{app.company}</p>}
                            </div>
                            <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive shrink-0" onClick={() => handleDelete(app.id)}>
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          </div>

                          {/* Expanded content */}
                          {expandedCard === app.id && (
                            <div className="mt-2 pt-2 border-t border-border space-y-2">
                              {app.generated_proposal && (
                                <div className="text-xs text-foreground bg-muted/50 p-2 rounded max-h-24 overflow-y-auto whitespace-pre-wrap">
                                  {app.generated_proposal.slice(0, 300)}...
                                </div>
                              )}
                              {app.job_url && (
                                <a href={app.job_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs text-primary hover:underline">
                                  <ExternalLink className="w-3 h-3" /> {language === 'tr' ? 'İlanı aç' : 'Open job'}
                                </a>
                              )}
                              {readPipelineMeta(app.notes).userNotes && <p className="text-xs text-muted-foreground">{readPipelineMeta(app.notes).userNotes}</p>}
                              <label className="block text-[10px] text-muted-foreground">
                                Follow-up date
                                <DateInput
                                  type="date"
                                  className="mt-1 h-8 text-xs"
                                  value={followUpFromRecord(app).followUpDate || ''}
                                  onChange={async (event) => {
                                    const payload = pipelineWritePayload({
                                      notes: app.notes,
                                      followUpDate: event.target.value,
                                      followUpDone: false,
                                      sourceUrl: app.job_url || undefined,
                                      proposalSnapshot: app.generated_proposal || undefined,
                                    });
                                    let { error } = await supabase.from('applications').update(payload as never).eq('id', app.id);
                                    if (error) {
                                      const fallback = await supabase.from('applications').update({ notes: payload.notes }).eq('id', app.id);
                                      error = fallback.error;
                                    }
                                    if (error) { toast.error('Could not save follow-up'); return; }
                                    trackEvent('application_followup_scheduled');
                                    setApplications((prev) => prev.map((row) => row.id === app.id ? {
                                      ...row,
                                      notes: payload.notes,
                                      follow_up_at: payload.follow_up_at,
                                      follow_up_done: payload.follow_up_done,
                                    } : row));
                                  }}
                                />
                              </label>
                              {followUpFromRecord(app).followUpDate && (
                                <label className="flex items-center gap-2 text-[10px] text-muted-foreground">
                                  <input
                                    type="checkbox"
                                    checked={followUpFromRecord(app).followUpDone}
                                    onChange={async (event) => {
                                      const payload = pipelineWritePayload({
                                        notes: app.notes,
                                        followUpDate: followUpFromRecord(app).followUpDate,
                                        followUpDone: event.target.checked,
                                      });
                                      let { error } = await supabase.from('applications').update(payload as never).eq('id', app.id);
                                      if (error) {
                                        const fallback = await supabase.from('applications').update({ notes: payload.notes }).eq('id', app.id);
                                        error = fallback.error;
                                      }
                                      if (error) { toast.error('Could not save follow-up'); return; }
                                      setApplications((prev) => prev.map((row) => row.id === app.id ? {
                                        ...row,
                                        notes: payload.notes,
                                        follow_up_at: payload.follow_up_at,
                                        follow_up_done: payload.follow_up_done,
                                      } : row));
                                    }}
                                  />
                                  Follow-up done
                                </label>
                              )}
                              {normalizePipelineStatus(app.status) === 'interview' && (
                                <div className="text-xs space-y-1">
                                  <p className="font-medium">Interview preparation from the saved listing and CV evidence</p>
                                  {interviewPrepFromEvidence({ jobText: app.job_description || app.job_title, cvText: cvEvidence }).questions.map((question) => (
                                    <p key={question}>{question}</p>
                                  ))}
                                </div>
                              )}
                              {normalizePipelineStatus(app.status) === 'rejected' && (
                                <div className="text-xs space-y-1">
                                  <p className="font-medium">Optional document review. These are not employer rejection reasons.</p>
                                  {rejectionReviewObservations({
                                    jobText: app.job_description || '',
                                    cvText: cvEvidence,
                                    proposalText: app.generated_proposal || '',
                                  }).map((item) => <p key={item}>{item}</p>)}
                                </div>
                              )}
                              {normalizePipelineStatus(app.status) === 'offer' && (
                                <p className="text-xs text-foreground">You recorded an offer. That outcome belongs to you and the employer; Sovereign does not claim to have caused it.</p>
                              )}
                            </div>
                          )}

                          {/* Actions */}
                          <div className="mt-2 flex items-center justify-between">
                            <button
                              onClick={() => setExpandedCard(expandedCard === app.id ? null : app.id)}
                              className="text-[10px] text-primary hover:underline"
                            >
                              {expandedCard === app.id ? (language === 'tr' ? 'Kapat' : 'Close') : (language === 'tr' ? 'Detay' : 'Details')}
                            </button>
                            <select
                              className="text-[10px] bg-muted text-foreground rounded px-1 py-0.5"
                              value={normalizePipelineStatus(app.status)}
                              onChange={(event) => handleStatusChange(app.id, event.target.value)}
                              aria-label="Application status"
                            >
                              {PIPELINE_STATUSES.map((id) => (
                                <option key={id} value={id}>{PIPELINE_STATUS_LABELS[id][language === 'tr' ? 'tr' : 'en']}</option>
                              ))}
                            </select>
                          </div>

                          <p className="text-[10px] text-muted-foreground mt-1">
                            {new Date(app.created_at).toLocaleDateString()}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </main>
        <MobileBottomNav />
      </div>
    </SwipeablePageWrapper>
  );
};

export default ApplicationPipeline;

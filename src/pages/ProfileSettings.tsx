import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { STARTUP_TIMEOUT_MS, withTimeout } from '@/lib/withTimeout';
import { useProfile } from '@/hooks/useProfile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { AvatarUpload } from '@/components/profile/AvatarUpload';
import { UserStatsCard } from '@/components/profile/UserStatsCard';
import { PortfolioManager, type PortfolioProject } from '@/components/dashboard/PortfolioManager';
import { VOICE_MODE_LABELS, defaultVoiceProfile, deriveVoiceDimensions, type VoiceMode, type VoiceProfile } from '@/lib/writingIntelligence';
import { hydrateVoiceProfile, saveAccountVoiceProfile, writeDeviceVoiceProfile } from '@/lib/writingProfileStore';
import {
  buildCareerProfile,
  DEFAULT_ALERT_PREFERENCES,
  mergeAlertPreferencesIntoRoadmap,
  mergeCareerPreferencesIntoRoadmap,
  readAlertPreferencesFromRoadmap,
  resolveCareerPreferences,
  writeLocalCareerPreferences,
  type AlertPreferences,
  type LocalCareerPreferences,
} from '@/lib/careerProfile';
import { MobileBottomNav, SwipeablePageWrapper } from '@/components/MobileBottomNav';
import { useLanguage } from '@/i18n/LanguageContext';
import { resolveDisplayTier } from '@/lib/displayTier';
import { User } from '@supabase/supabase-js';
import {
  Crown,
  ArrowLeft,
  Save,
  Loader2,
  User as UserIcon,
  Briefcase,
  DollarSign,
  Code,
  History,
  Target,
  TrendingUp,
  Clock,
  BarChart3,
  Building2,
  Key,
  CheckCircle,
  PauseCircle,
  FileText,
  Eye,
  EyeOff,
  Zap,
  Trash2,
} from 'lucide-react';
import { BYOK_STORAGE_KEY, hasByokKey } from '@/services/aiService';
import { toast } from 'sonner';
import { clearGuestDraft } from '@/lib/guestMode';
import { useSubscription } from '@/hooks/useSubscription';
import { PauseAccountModal } from '@/components/subscription/PauseAccountModal';
import { SubscriptionPausedBanner } from '@/components/subscription/SubscriptionPausedBanner';
import { AccountEnginePanel } from '@/components/settings/AccountEnginePanel';
import { InvoiceRequestModal } from '@/components/InvoiceRequestModal';

const ProfileSettings = () => {
  const { t, language } = useLanguage();
  const navigate = useNavigate();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [orgKey, setOrgKey] = useState('');
  const [orgKeyLoading, setOrgKeyLoading] = useState(false);
  const [orgRedeemed, setOrgRedeemed] = useState(false);

  // ── BYOK state ──────────────────────────────────────────────────────────────
  const [byokKey, setByokKey] = useState<string>(() => {
    try { return localStorage.getItem(BYOK_STORAGE_KEY) ?? ''; } catch { return ''; }
  });
  const [byokVisible, setByokVisible] = useState(false);
  const [byokActive, setByokActive] = useState<boolean>(() => hasByokKey());

  const { profile, loading: profileLoading, updateProfile, refreshProfile } = useProfile(user);
  const subscription = useSubscription();
  const [showPauseModal, setShowPauseModal] = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [voiceProfile, setVoiceProfile] = useState<VoiceProfile>(() => defaultVoiceProfile());
  const [voicePersistence, setVoicePersistence] = useState<'account' | 'device'>('device');

  const saveVoiceProfile = (next: VoiceProfile) => {
    setVoiceProfile(next);
    writeDeviceVoiceProfile(user?.id, next);
    if (user?.id) {
      void saveAccountVoiceProfile(user.id, next).then((result) => {
        setVoicePersistence(result.saved ? 'account' : 'device');
      });
    }
  };

  const handleSaveByok = () => {
    const trimmed = byokKey.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith('sk-')) {
      toast.error('Invalid key. OpenAI keys start with "sk-"');
      return;
    }
    try {
      localStorage.setItem(BYOK_STORAGE_KEY, trimmed);
      setByokActive(true);
      toast.success('✅ BYOK key saved. AI requests will now use your own OpenAI key.');
    } catch {
      toast.error('Could not save key to storage. Check browser permissions.');
    }
  };

  const handleRemoveByok = () => {
    try {
      localStorage.removeItem(BYOK_STORAGE_KEY);
      setByokKey('');
      setByokActive(false);
      toast.info('BYOK key removed. Requests will use the shared service again.');
    } catch {
      toast.error('Could not remove key from storage.');
    }
  };

  const handleRedeemOrgKey = async () => {
    if (!orgKey.trim() || !user) return;
    setOrgKeyLoading(true);
    try {
      const { data, error } = await supabase.rpc('redeem_org_license', {
        _user_id: user.id,
        _key: orgKey.trim().toUpperCase(),
      });
      if (error) throw error;
      if (data === 'ok') {
        toast.success('Organization license activated! You now have B2B Enterprise access.');
        setOrgRedeemed(true);
        refreshProfile();
      } else if (data === 'invalid_key') {
        toast.error('Invalid license key. Please check the key and try again.');
      } else if (data === 'expired') {
        toast.error('This license key has expired. Contact your organization admin.');
      } else if (data === 'no_seats') {
        toast.error('No available seats on this license. Contact your organization admin.');
      } else if (data === 'already_member') {
        toast.info('You are already a member of an organization.');
      } else {
        toast.error('Something went wrong. Please try again.');
      }
    } catch {
      toast.error('Failed to redeem license key.');
    } finally {
      setOrgKeyLoading(false);
    }
  };

  const isTr = language === 'tr';

  const labels = {
    headerTitle: isTr ? 'Profil Ayarları' : 'Profile Settings',
    personalizeTitle: isTr ? 'Profilini Kişiselleştir' : 'Personalize Your Profile',
    personalizeSubtitle: isTr ? 'AI tekliflerini kişiselleştirmek için beceri ve deneyimlerini ekle' : 'Add your skills and experience to generate more personalized proposals',
    fullName: isTr ? 'Ad Soyad' : 'Full Name',
    skills: isTr ? 'Beceriler' : 'Skills',
    skillsHint: isTr ? 'Becerileri virgülle ayırın' : 'Separate skills with commas',
    experience: isTr ? 'Deneyim Özeti' : 'Experience Summary',
    hourlyRate: isTr ? 'Saatlik Ücret (USD)' : 'Hourly Rate (USD)',
    bio: isTr ? 'Kısa Biyografi' : 'Short Bio',
    bioPlaceholder: isTr ? 'Tekliflerde kullanılacak kısa bir tanıtım...' : 'A brief introduction about yourself that will be used in proposals...',
    careerGoals: isTr ? 'Kariyer Hedefleri' : 'Career Goals',
    careerGoalsSubtitle: isTr ? 'Yol haritanızı ve tekliflerinizi kişiselleştirmemize yardım edin.' : 'Help us personalize your roadmap and proposals.',
    workType: isTr ? 'Ne tür bir iş arıyorsunuz?' : 'What type of work are you looking for?',
    expLevel: isTr ? 'Deneyim seviyeniz?' : 'Experience level?',
    challenge: isTr ? 'En büyük zorluğunuz?' : 'Biggest challenge?',
    volume: isTr ? 'Haftalık başvuru hacmi?' : 'Weekly application volume?',
    saving: isTr ? 'Kaydediliyor...' : 'Saving...',
    save: isTr ? 'Profili Kaydet' : 'Save Profile',
    viewHistory: isTr ? 'Geçmişi Görüntüle' : 'View History',
    saved: isTr ? 'Profil başarıyla kaydedildi!' : 'Profile saved successfully!',
    saveFailed: isTr ? 'Profil kaydedilemedi' : 'Failed to save profile',
    memberBadge: isTr ? 'Üye' : 'Member',
    tips: isTr ? '💡 Profil İpuçları' : '💡 Profile Tips',
    tip1: isTr ? 'Güven oluşturmak için profesyonel bir fotoğraf ekleyin' : 'Add a professional photo to increase trust',
    tip2: isTr ? 'Hedef işlerinizle eşleşen spesifik beceriler ekleyin' : 'Add specific skills that match your target jobs',
    tip3: isTr ? 'Yıllarca deneyim ve önemli projeleri ekleyin' : 'Include years of experience and notable projects',
    tip4: isTr ? 'Saatlik ücretiniz AI\'nın uygun fiyatlandırma önermesine yardımcı olur' : 'Your hourly rate helps AI suggest appropriate pricing',
    workOptions: isTr
      ? ['Serbest / Sözleşmeli', 'Tam Zamanlı İstihdam', 'Yarı Zamanlı / Uzaktan', 'Danışmanlık']
      : ['Freelance / Contract', 'Full-time Employment', 'Part-time / Remote', 'Consulting'],
    expOptions: isTr
      ? ['0-2 yıl', '3-5 yıl', '5-10 yıl', '10+ yıl']
      : ['0-2 years', '3-5 years', '5-10 years', '10+ years'],
    challengeOptions: isTr
      ? ['Yanıt almak', 'Öne çıkmak', 'Teklif yazmak', 'Fırsat bulmak']
      : ['Getting responses', 'Standing out', 'Writing proposals', 'Finding opportunities'],
    volumeOptions: ['1-5', '5-15', '15-30', '30+'],
  };

  const [formData, setFormData] = useState({
    full_name: '',
    profession: '',
    skills: '',
    experience: '',
    hourly_rate: '',
    bio: '',
    work_mode: '',
    primary_goal: '',
  });
  const [localPrefs, setLocalPrefs] = useState<LocalCareerPreferences>(() => resolveCareerPreferences(null, null).preferences);
  const [prefsPersistence, setPrefsPersistence] = useState<'profile' | 'device'>('device');
  const [alertPrefs, setAlertPrefs] = useState<AlertPreferences>({ ...DEFAULT_ALERT_PREFERENCES });

  const [portfolioProjects, setPortfolioProjects] = useState<PortfolioProject[]>([]);

  const [onboardingData, setOnboardingData] = useState({
    onboarding_role: '',
    onboarding_experience: '',
    onboarding_goal: '',
    onboarding_volume: '',
  });

  useEffect(() => {
    let cancelled = false;
    const watchdog = window.setTimeout(() => {
      if (!cancelled) setLoading(false);
    }, STARTUP_TIMEOUT_MS);

    const checkAuth = async () => {
      try {
        const result = await withTimeout(
          supabase.auth.getSession().then((r) => ({ timedOut: false as const, ...r })),
          STARTUP_TIMEOUT_MS,
          { timedOut: true as const, data: { session: null }, error: null },
        );
        if (cancelled) return;
        if (result.timedOut) {
          setLoading(false);
          return;
        }
        if (!result.data.session) {
          navigate('/auth');
          return;
        }
        setUser(result.data.session.user);
      } catch (err) {
        console.error('[Sovereign Load Error]:', 'ProfileSettings session', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void checkAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!session) {
        navigate('/auth');
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(watchdog);
      subscription.unsubscribe();
    };
  }, [navigate]);

  useEffect(() => {
    let cancelled = false;
    void hydrateVoiceProfile(user?.id).then((result) => {
      if (cancelled) return;
      setVoiceProfile(result.profile);
      setVoicePersistence(result.persistence);
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  useEffect(() => {
    if (profile) {
      setFormData({
        full_name: profile.full_name || '',
        profession: String((profile as { profession?: string | null }).profession || ''),
        skills: Array.isArray(profile.skills) ? profile.skills.join(', ') : '',
        experience: profile.experience || '',
        hourly_rate: profile.hourly_rate?.toString() || '',
        bio: profile.bio || '',
        work_mode: String((profile as { work_mode?: string | null }).work_mode || ''),
        primary_goal: String((profile as { primary_goal?: string | null }).primary_goal || ''),
      });
      const resolved = resolveCareerPreferences(profile as { career_roadmap?: unknown }, user?.id);
      setLocalPrefs(resolved.preferences);
      setPrefsPersistence(resolved.persistence);
      setAlertPrefs(readAlertPreferencesFromRoadmap((profile as { career_roadmap?: unknown }).career_roadmap));
      setOnboardingData({
        onboarding_role: (profile as any).onboarding_role || '',
        onboarding_experience: (profile as any).onboarding_experience || '',
        onboarding_goal: (profile as any).onboarding_goal || '',
        onboarding_volume: (profile as any).onboarding_volume || '',
      });
      // Load portfolio
      try {
        const portfolioData = (profile as any).portfolio_projects;
        if (Array.isArray(portfolioData)) {
          setPortfolioProjects(portfolioData);
        }
      } catch { /* ignore */ }
    }
  }, [profile]);

  const handleAvatarUpdate = (_url: string) => {
    refreshProfile();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    const skillsArray = formData.skills
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const { error } = await updateProfile({
      full_name: formData.full_name || null,
      profession: formData.profession || null,
      skills: skillsArray.length > 0 ? skillsArray : null,
      experience: formData.experience || null,
      hourly_rate: formData.hourly_rate ? parseFloat(formData.hourly_rate) : null,
      bio: formData.bio || null,
      work_mode: formData.work_mode || null,
      primary_goal: formData.primary_goal || null,
      portfolio_projects: portfolioProjects,
      career_roadmap: mergeAlertPreferencesIntoRoadmap(
        mergeCareerPreferencesIntoRoadmap((profile as { career_roadmap?: unknown } | null)?.career_roadmap, localPrefs),
        alertPrefs,
      ),
      onboarding_role: onboardingData.onboarding_role || null,
      onboarding_experience: onboardingData.onboarding_experience || null,
      onboarding_goal: onboardingData.onboarding_goal || null,
      onboarding_volume: onboardingData.onboarding_volume || null,
      ...(onboardingData.onboarding_role && onboardingData.onboarding_goal
        ? { onboarding_completed: true }
        : {}),
    } as any);

    setSaving(false);

    const localSaved = writeLocalCareerPreferences(user?.id, localPrefs);
    if (error) {
      toast.error(labels.saveFailed);
    } else {
      setPrefsPersistence('profile');
      toast.success(localSaved ? labels.saved : 'Profile saved to your account. This browser could not keep a local copy.');
    }
  };


  if (loading || profileLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-6">
        <p className="text-sm text-muted-foreground text-center">Your session took too long to load. Reload this page to open Profile Settings.</p>
      </div>
    );
  }

  return (
    <SwipeablePageWrapper>
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-background/80 backdrop-blur-xl border-b border-border">
        <div className="container mx-auto px-4 lg:px-8 py-4 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link to="/dashboard">
              <Button variant="ghost" size="icon">
                <ArrowLeft className="w-5 h-5" />
              </Button>
            </Link>
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary to-amber-600 flex items-center justify-center shadow-gold">
                <Crown className="w-4 h-4 text-primary-foreground" />
              </div>
              <span className="text-lg font-bold text-foreground">{labels.headerTitle}</span>
            </div>
          </div>
          <Link to="/proposals">
            <Button variant="outline" size="sm" className="gap-2">
              <History className="w-4 h-4" />
              <span className="hidden sm:inline">{labels.viewHistory}</span>
            </Button>
          </Link>
        </div>
      </header>

      {/* Content */}
      <main className="container mx-auto px-4 lg:px-8 py-8 max-w-2xl">
        {subscription.isPaused && (
          <div className="mb-6">
            <SubscriptionPausedBanner
              remainingCredits={subscription.remainingCredits}
              includesDocumentAnalysis={subscription.audience === 'b2b'}
              busy={subscription.busy}
              onUnpause={async () => {
                const result = await subscription.unpause();
                if (result.error) toast.error(result.error);
                else toast.success('Account resumed.');
              }}
            />
          </div>
        )}
        <div className="rounded-xl border border-border bg-card p-6">
          {/* Avatar Section */}
          <div className="flex flex-col items-center mb-8 pb-6 border-b border-border">
            {user && (
              <AvatarUpload
                userId={user.id}
                currentAvatarUrl={profile?.avatar_url || null}
                fullName={profile?.full_name || null}
                onAvatarUpdate={handleAvatarUpdate}
              />
            )}
            {(() => {
              const planBadge = resolveDisplayTier({
                subscriptionPlan: profile?.subscription_plan,
                subscriptionTier: profile?.subscription_tier,
                planType: profile?.plan_type,
              });
              if (!planBadge.isPaid) return null;
              return (
                <div className="mt-4 inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20">
                  <Crown className="w-4 h-4 text-primary" />
                  <span className="text-sm font-medium text-primary">
                    {planBadge.label}
                  </span>
                </div>
              );
            })()}
          </div>

          <div className="mb-6">
            <h1 className="text-xl font-semibold text-foreground">{labels.personalizeTitle}</h1>
            <p className="text-sm text-muted-foreground mt-1">{labels.personalizeSubtitle}</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Full Name */}
            <div className="space-y-2">
              <Label htmlFor="full_name" className="flex items-center gap-2">
                <UserIcon className="w-4 h-4 text-muted-foreground" />
                {labels.fullName}
              </Label>
              <Input
                id="full_name"
                placeholder="John Doe"
                value={formData.full_name}
                onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
              />
            </div>

            <div className="rounded-xl border border-border bg-muted/30 p-4 space-y-2">
              <p className="text-sm font-medium text-foreground">Career Profile</p>
              <p className="text-xs text-muted-foreground">
                {buildCareerProfile({
                  ...formData,
                  skills: formData.skills.split(',').map((item) => item.trim()).filter(Boolean),
                  hourly_rate: formData.hourly_rate ? Number(formData.hourly_rate) : null,
                  portfolio_projects: portfolioProjects,
                }, localPrefs).completeness.label}
              </p>
              <p className="text-xs text-muted-foreground">
                Incomplete profiles remain usable. Saved CV files in this browser are not replaced by profile edits.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="profession">Professional headline</Label>
              <Input
                id="profession"
                placeholder="Product designer, freelance writer, career changer"
                value={formData.profession}
                onChange={(e) => setFormData({ ...formData, profession: e.target.value })}
              />
            </div>

            {/* Skills */}
            <div className="space-y-2">
              <Label htmlFor="skills" className="flex items-center gap-2">
                <Code className="w-4 h-4 text-muted-foreground" />
                {labels.skills}
              </Label>
              <Input
                id="skills"
                placeholder="React, Node.js, Python, UI/UX Design"
                value={formData.skills}
                onChange={(e) => setFormData({ ...formData, skills: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">{labels.skillsHint}</p>
            </div>

            {/* Experience */}
            <div className="space-y-2">
              <Label htmlFor="experience" className="flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-muted-foreground" />
                {labels.experience}
              </Label>
              <Textarea
                id="experience"
                placeholder={isTr ? '5+ yıllık Full Stack Geliştirici deneyimi...' : '5+ years as a Full Stack Developer...'}
                value={formData.experience}
                onChange={(e) => setFormData({ ...formData, experience: e.target.value })}
                className="min-h-[100px]"
              />
            </div>

            {/* Hourly Rate */}
            <div className="space-y-2">
              <Label htmlFor="hourly_rate" className="flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-muted-foreground" />
                {labels.hourlyRate}
              </Label>
              <Input
                id="hourly_rate"
                type="number"
                placeholder="75"
                value={formData.hourly_rate}
                onChange={(e) => setFormData({ ...formData, hourly_rate: e.target.value })}
              />
            </div>

            {/* Bio */}
            <div className="space-y-2">
              <Label htmlFor="bio">{labels.bio}</Label>
              <Textarea
                id="bio"
                placeholder={labels.bioPlaceholder}
                value={formData.bio}
                onChange={(e) => setFormData({ ...formData, bio: e.target.value })}
                className="min-h-[80px]"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="work_mode">Work mode</Label>
              <Input
                id="work_mode"
                placeholder="remote, hybrid, or onsite"
                value={formData.work_mode}
                onChange={(e) => setFormData({ ...formData, work_mode: e.target.value })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="primary_goal">Career goal</Label>
              <Input
                id="primary_goal"
                placeholder="Find freelance projects, change careers, or target a role"
                value={formData.primary_goal}
                onChange={(e) => setFormData({ ...formData, primary_goal: e.target.value })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="target_titles">Target titles</Label>
              <Input
                id="target_titles"
                placeholder="Product designer, frontend engineer"
                value={localPrefs.targetTitles.join(', ')}
                onChange={(e) => setLocalPrefs({
                  ...localPrefs,
                  targetTitles: e.target.value.split(',').map((item) => item.trim()).filter(Boolean),
                })}
              />
              <p className="text-xs text-muted-foreground">
                {prefsPersistence === 'profile'
                  ? 'These preferences are saved with your account profile and are available after you sign in on another device.'
                  : 'These preferences are not on your account yet. Save the profile to store them with your account. Until then they stay on this device.'}
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="skills_to_develop">Skills to develop</Label>
              <Input
                id="skills_to_develop"
                placeholder="Figma, stakeholder interviews"
                value={localPrefs.skillsToDevelop.join(', ')}
                onChange={(e) => setLocalPrefs({
                  ...localPrefs,
                  skillsToDevelop: e.target.value.split(',').map((item) => item.trim()).filter(Boolean),
                })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="preferred_industries">Preferred industries</Label>
              <Input
                id="preferred_industries"
                placeholder="Healthcare, fintech"
                value={localPrefs.preferredIndustries.join(', ')}
                onChange={(e) => setLocalPrefs({
                  ...localPrefs,
                  preferredIndustries: e.target.value.split(',').map((item) => item.trim()).filter(Boolean),
                })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="employment_types">Employment types</Label>
              <Input
                id="employment_types"
                placeholder="full-time, contract, freelance"
                value={localPrefs.employmentTypes.join(', ')}
                onChange={(e) => setLocalPrefs({
                  ...localPrefs,
                  employmentTypes: e.target.value.split(',').map((item) => item.trim()).filter(Boolean),
                })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="location_preference">Location preference</Label>
              <Input
                id="location_preference"
                placeholder="Remote, Berlin, or a country you can work from"
                value={localPrefs.locationPreference}
                onChange={(e) => setLocalPrefs({ ...localPrefs, locationPreference: e.target.value })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="salary_expectation">Salary or rate expectation</Label>
              <Input
                id="salary_expectation"
                placeholder="Only if you want matching to consider it"
                value={localPrefs.salaryExpectation}
                onChange={(e) => setLocalPrefs({ ...localPrefs, salaryExpectation: e.target.value })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="freelance_specialties">Freelance specialties</Label>
              <Input
                id="freelance_specialties"
                placeholder="Landing pages, brand systems"
                value={localPrefs.freelanceSpecialties.join(', ')}
                onChange={(e) => setLocalPrefs({
                  ...localPrefs,
                  freelanceSpecialties: e.target.value.split(',').map((item) => item.trim()).filter(Boolean),
                })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="career_direction">Career-change direction</Label>
              <Input
                id="career_direction"
                placeholder="From teaching toward instructional design"
                value={localPrefs.careerDirection}
                onChange={(e) => setLocalPrefs({ ...localPrefs, careerDirection: e.target.value })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="education">Education</Label>
              <Input
                id="education"
                placeholder="Degree, school, or training you want matching to consider"
                value={localPrefs.education}
                onChange={(e) => setLocalPrefs({ ...localPrefs, education: e.target.value })}
              />
            </div>

            <div className="space-y-2">
              <Label>In-app alerts</Label>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={alertPrefs.followUpReminders}
                  onChange={(e) => setAlertPrefs({ ...alertPrefs, followUpReminders: e.target.checked })}
                />
                Show follow-up reminders in Pipeline
              </label>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={alertPrefs.savedListingUpdates}
                  onChange={(e) => setAlertPrefs({ ...alertPrefs, savedListingUpdates: e.target.checked })}
                />
                Keep saved-listing status notices in the app
              </label>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  checked={alertPrefs.relevantOpportunities}
                  onChange={(e) => setAlertPrefs({ ...alertPrefs, relevantOpportunities: e.target.checked })}
                />
                Allow in-app notices for newly found relevant opportunities
              </label>
              <p className="text-xs text-muted-foreground">
                These alerts stay in the app. Sovereign does not send bulk opportunity emails from this setting.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="languages">Languages</Label>
              <Input
                id="languages"
                placeholder="English, Turkish"
                value={localPrefs.languages.join(', ')}
                onChange={(e) => setLocalPrefs({
                  ...localPrefs,
                  languages: e.target.value.split(',').map((item) => item.trim()).filter(Boolean),
                })}
              />
            </div>

            {/* Portfolio / Projects */}
            <PortfolioManager
              projects={portfolioProjects}
              onChange={setPortfolioProjects}
            />

            {/* Onboarding / Career Goals */}
            <div className="pt-6 border-t border-border">
              <h2 className="text-lg font-semibold text-foreground mb-1 flex items-center gap-2">
                <Target className="w-5 h-5 text-primary" />
                {labels.careerGoals}
              </h2>
              <p className="text-sm text-muted-foreground mb-4">{labels.careerGoalsSubtitle}</p>

              <div className="space-y-4">
                <div className="space-y-2">
                  <Label className="flex items-center gap-2">
                    <Briefcase className="w-4 h-4 text-muted-foreground" />
                    {labels.workType}
                  </Label>
                  <div className="grid grid-cols-2 gap-2">
                    {labels.workOptions.map((opt, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setOnboardingData(d => ({ ...d, onboarding_role: opt }))}
                        className={`px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                          onboardingData.onboarding_role === opt
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted/50 text-muted-foreground hover:bg-muted'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-muted-foreground" />
                    {labels.expLevel}
                  </Label>
                  <div className="grid grid-cols-4 gap-2">
                    {labels.expOptions.map((opt, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setOnboardingData(d => ({ ...d, onboarding_experience: opt }))}
                        className={`px-3 py-2 rounded-lg text-xs font-medium transition-all ${
                          onboardingData.onboarding_experience === opt
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted/50 text-muted-foreground hover:bg-muted'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-muted-foreground" />
                    {labels.challenge}
                  </Label>
                  <div className="grid grid-cols-2 gap-2">
                    {labels.challengeOptions.map((opt, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setOnboardingData(d => ({ ...d, onboarding_goal: opt }))}
                        className={`px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                          onboardingData.onboarding_goal === opt
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted/50 text-muted-foreground hover:bg-muted'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-muted-foreground" />
                    {labels.volume}
                  </Label>
                  <div className="grid grid-cols-4 gap-2">
                    {labels.volumeOptions.map((opt, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setOnboardingData(d => ({ ...d, onboarding_volume: opt }))}
                        className={`px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                          onboardingData.onboarding_volume === opt
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted/50 text-muted-foreground hover:bg-muted'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Your Voice, Your Experience</Label>
              <p className="text-xs text-muted-foreground">
                This writing preference changes tone only. It never overrides facts from your CV or profile. You do not need to upload private writing samples.
              </p>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={voiceProfile.enabled}
                  onChange={(event) => saveVoiceProfile({ ...voiceProfile, enabled: event.target.checked })}
                />
                Use my writing profile
              </label>
              <select
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                value={voiceProfile.mode}
                disabled={!voiceProfile.enabled}
                onChange={(event) => {
                  const mode = event.target.value as VoiceMode;
                  saveVoiceProfile({
                    ...voiceProfile,
                    mode,
                    dimensions: deriveVoiceDimensions(voiceProfile.sampleText, mode),
                  });
                }}
              >
                {(Object.keys(VOICE_MODE_LABELS) as VoiceMode[]).map((mode) => (
                  <option key={mode} value={mode}>{VOICE_MODE_LABELS[mode]}</option>
                ))}
              </select>
              <Textarea
                value={voiceProfile.sampleText}
                disabled={!voiceProfile.enabled}
                onChange={(event) => {
                  const sampleText = event.target.value;
                  saveVoiceProfile({
                    ...voiceProfile,
                    sampleText,
                    dimensions: deriveVoiceDimensions(sampleText, voiceProfile.mode),
                  });
                }}
                placeholder="Optional: paste a short writing sample you approve. It stays on this device until account storage is available, then it is saved only to your account."
                className="min-h-[80px] text-sm"
              />
              <dl className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                {Object.entries(voiceProfile.dimensions).map(([key, value]) => (
                  <div key={key}><dt className="capitalize">{key}</dt><dd className="text-foreground">{String(value)}</dd></div>
                ))}
              </dl>
              <p className="text-[11px] text-muted-foreground">
                {voicePersistence === 'account'
                  ? 'This writing profile is saved to your account. Other users cannot read it.'
                  : 'This writing profile is stored on this device for the signed-in account. Account storage is used after the reviewed database change is applied.'}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => saveVoiceProfile(defaultVoiceProfile())}
              >
                Reset writing profile
              </Button>
            </div>

            {/* Submit */}
            <Button type="submit" variant="gold" className="w-full" disabled={saving}>
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  {labels.saving}
                </>
              ) : (
                <>
                  <Save className="w-4 h-4 mr-2" />
                  {labels.save}
                </>
              )}
            </Button>
          </form>
        </div>

        <div className="mt-6 rounded-xl border border-border bg-card p-6 space-y-3">
          <h2 className="text-lg font-semibold text-foreground">Browser drafts</h2>
          <p className="text-sm text-muted-foreground">
            Clear the recent CV draft, proposal draft, guest draft, CRM notes and upload file name stored in this browser. This does not delete your account or records stored on the server.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              try {
                localStorage.removeItem('sovereign_last_cv');
                localStorage.removeItem('sovereign_last_proposal');
                localStorage.removeItem('sovereign_crm_proposals');
                sessionStorage.removeItem('sovereign_pending_upload_name');
                clearGuestDraft();
                toast.success('Browser drafts cleared.');
              } catch {
                toast.error('This browser did not allow the drafts to be cleared.');
              }
            }}
          >
            Clear browser drafts
          </Button>
        </div>

        {user && (
          <AccountEnginePanel userId={user.id} />
        )}

        {subscription.isPaid && (
          <div className="mt-6 rounded-xl border border-border bg-card p-6 space-y-3">
            <h2 className="text-lg font-semibold text-foreground">Subscription</h2>
            <p className="text-sm text-muted-foreground">
              Status: <span className="capitalize font-medium text-foreground">{subscription.status}</span>
              {subscription.billingPeriod ? ` · billed ${subscription.billingPeriod}` : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              {!subscription.isPaused && subscription.status !== 'canceled' && (
                <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setShowPauseModal(true)}>
                  <PauseCircle className="w-4 h-4" /> Pause account
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setShowInvoiceModal(true)}>
                <FileText className="w-4 h-4" /> Download Tax Invoice / Update Company Details
              </Button>
            </div>
          </div>
        )}

        <PauseAccountModal
          open={showPauseModal}
          onOpenChange={setShowPauseModal}
          audience={subscription.audience ?? 'b2c'}
          busy={subscription.busy}
          onConfirm={async (reason) => {
            const result = await subscription.pause(reason);
            if (result.error) toast.error(result.error);
            else toast.success('Account paused. Your credits were kept. Billing continues as normal.');
          }}
        />
        <InvoiceRequestModal
          open={showInvoiceModal}
          onOpenChange={setShowInvoiceModal}
          busy={subscription.busy}
          onOpenPortal={subscription.openPortal}
        />

        {/* User Stats & Level Card */}
        {user && profile && (
          <div className="mt-6">
            <UserStatsCard
              userId={user.id}
              fullName={profile.full_name || null}
              plan={resolveDisplayTier({
                subscriptionPlan: profile?.subscription_plan,
                subscriptionTier: profile?.subscription_tier,
                planType: profile?.plan_type,
              }).label || 'Free'}
              avatarUrl={profile.avatar_url || null}
              skills={Array.isArray(profile.skills) ? profile.skills : null}
            />
          </div>
        )}

        {/* Organization License */}
        {!orgRedeemed && !(profile as any)?.org_id && (
          <div className="mt-6 rounded-xl border border-border bg-card p-5">
            <div className="flex items-start gap-3 mb-4">
              <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5 text-primary" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-foreground">Have an Organization License Key?</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  If your organization issued a license key, enter it here. A key is not a public plan and is not sold on the Pricing page.
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Key className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  placeholder="e.g. BOOTCAMP-2026-XYZ"
                  value={orgKey}
                  onChange={(e) => setOrgKey(e.target.value.toUpperCase())}
                  className="pl-9 text-sm font-mono tracking-wider"
                  disabled={orgKeyLoading}
                />
              </div>
              <Button
                variant="default"
                onClick={handleRedeemOrgKey}
                disabled={!orgKey.trim() || orgKeyLoading}
              >
                {orgKeyLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Activate'}
              </Button>
            </div>
          </div>
        )}

        {(orgRedeemed || (profile as any)?.org_id) && (
          <div className="mt-6 rounded-xl border border-green-500/30 bg-green-500/5 p-4 flex items-center gap-3">
            <CheckCircle className="w-5 h-5 text-green-500 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-foreground">Organization License Active</p>
              <p className="text-xs text-muted-foreground">B2B Enterprise access granted via institutional license.</p>
            </div>
          </div>
        )}

        {/* ── BYOK (Bring Your Own Key) Section ───────────────────────────────── */}
        <div id="byok" className="mt-6 rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-5 space-y-4 scroll-mt-24">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-indigo-500/15 flex items-center justify-center shrink-0">
              <Key className="w-5 h-5 text-indigo-400" />
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-semibold text-foreground">Bring Your Own Key (BYOK)</h3>
                {byokActive && (
                  <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                    <Zap className="w-2.5 h-2.5" />
                    BYOK ACTIVE
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Connect your personal OpenAI API key so AI requests use your own OpenAI account instead of Sovereign credits (OpenAI usage costs and rate limits apply to you). Your key is kept in this browser and is sent with your AI requests to Sovereign's servers and to OpenAI. If you save a key in your account settings (Elite and Enterprise), it is also stored in your Sovereign profile in our Supabase database. You can remove it at any time.
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            <div className="relative flex-1">
              <Input
                type={byokVisible ? 'text' : 'password'}
                placeholder="sk-..."
                value={byokKey}
                onChange={(e) => setByokKey(e.target.value)}
                className="pr-10 text-sm font-mono"
              />
              <button
                type="button"
                onClick={() => setByokVisible((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
              >
                {byokVisible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <Button
              type="button"
              onClick={handleSaveByok}
              disabled={!byokKey.trim() || !byokKey.trim().startsWith('sk-')}
              className="bg-indigo-600 hover:bg-indigo-500 text-white shrink-0"
            >
              Save Key
            </Button>
            {byokActive && (
              <Button
                type="button"
                variant="outline"
                onClick={handleRemoveByok}
                className="border-red-500/40 text-red-400 hover:bg-red-500/10 shrink-0"
              >
                <Trash2 className="w-4 h-4" />
              </Button>
            )}
          </div>

          {byokActive && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
              <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
              <p className="text-xs text-emerald-400">
                Your OpenAI key is active. AI calls use your own OpenAI account instead of Sovereign credits, subject to your OpenAI limits and billing.
              </p>
            </div>
          )}

          <p className="text-[11px] text-muted-foreground">
            💡 Get your key at{' '}
            <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">
              platform.openai.com/api-keys
            </a>
            . BYOK usage is billed directly to your OpenAI account at{' '}
            <a href="https://openai.com/pricing" target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">
              OpenAI rates
            </a>
            .
          </p>
        </div>

        {/* Tips Card */}
        <div className="mt-6 rounded-xl border border-primary/20 bg-primary/5 p-4">
          <h3 className="text-sm font-medium text-primary mb-2">{labels.tips}</h3>
          <ul className="text-sm text-muted-foreground space-y-1">
            <li>• {labels.tip1}</li>
            <li>• {labels.tip2}</li>
            <li>• {labels.tip3}</li>
            <li>• {labels.tip4}</li>
          </ul>
        </div>
        
        {/* Spacer for mobile bottom nav */}
        <div className="h-20 lg:hidden" />
      </main>

      {/* Mobile Bottom Navigation */}
      <MobileBottomNav />
    </div>
    </SwipeablePageWrapper>
  );
};

export default ProfileSettings;

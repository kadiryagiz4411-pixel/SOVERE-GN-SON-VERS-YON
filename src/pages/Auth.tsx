import { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useLanguage } from '@/i18n/LanguageContext';
import { Eye, EyeOff, ArrowLeft, Loader2, Mail, KeyRound, UserPlus, LogIn, RefreshCw } from 'lucide-react';
import { BrandLogo } from '@/components/common/BrandLogo';
import { toast } from 'sonner';
import { supabase, isMisconfigured, missingVars } from '@/integrations/supabase/client';
import { describeAuthError, readAuthCallbackError, signupSessionNeedsConfirmation, stripAuthCallbackError } from '@/lib/authErrors';
import { SocialAuthButtons } from '@/components/auth/SocialAuthButtons';
import { startSocialLogin } from '@/lib/oauth';
import { consumeOauthNext, rememberOauthNext } from '@/lib/guestMode';
import { hasPasswordRecoveryPending, passwordRecoveryPath } from '@/lib/passwordRecovery';
import { consumePostAuthRedirect, rememberPostAuthRedirect, sanitizePostAuthRedirect } from '@/lib/authRedirect';
import { attributeRememberedInvite, trackGrowthEvent } from '@/lib/growth/client';
import { markPendingSignup, trackConfirmedSignupOnce, trackEvent, trackLoginOncePerSession } from '@/lib/analytics';

type AuthMode = 'signin' | 'signup' | 'forgot-password';

function authModeFromParam(value: string | null): AuthMode {
  const mode = String(value || '').trim().toLowerCase();
  if (mode === 'signup') return 'signup';
  if (mode === 'forgot' || mode === 'forgot-password') return 'forgot-password';
  return 'signin';
}

const Auth = () => {
  const { t, language } = useLanguage();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const paramMode = searchParams.get('mode');
  const [mode, setMode] = useState<AuthMode>(() => authModeFromParam(paramMode));
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showEmailConfirmation, setShowEmailConfirmation] = useState(false);
  const [resetEmailSent, setResetEmailSent] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const cooldownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Separate cooldown for the signup-verification resend (password-reset uses resendCooldown)
  const [signupResendCooldown, setSignupResendCooldown] = useState(0);
  const signupResendRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [isResendingSignup, setIsResendingSignup] = useState(false);
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    confirmPassword: '',
    fullName: '',
  });

  const txt = {
    en: {
      signInTitle: 'Welcome Back',
      signInSubtitle: 'Sign in to your account to continue',
      signUpTitle: 'Create Your Account',
      signUpSubtitle: 'Join Sovereign and start winning proposals',
      forgotTitle: 'Reset Your Password',
      forgotSubtitle: 'Enter your email and we\'ll send you a reset link',
      fullName: 'Full Name',
      email: 'Email Address',
      password: 'Password',
      confirmPassword: 'Confirm Password',
      signIn: 'Sign In',
      signUp: 'Create Account',
      sendReset: 'Send Reset Link',
      forgotPassword: 'Forgot password?',
      noAccount: 'Don\'t have an account?',
      hasAccount: 'Already have an account?',
      backToSignIn: 'Back to Sign In',
      resetSent: 'Reset link sent!',
      resetSentDesc: 'Check your email for a password reset link.',
      emailConfirmTitle: 'Check Your Email',
      emailConfirmDesc: 'If this address can be confirmed, a link was sent to',
      emailConfirmHint: 'Check your spam folder if you don\'t see it.',
      goToSignIn: 'Go to Sign In',
      tryDifferentEmail: 'Try a different email',
      resendEmail: 'Resend verification email',
      resendingEmail: 'Sending…',
      resendCooldownLabel: (s: number) => `Resend in ${s}s`,
      resendSuccess: 'Verification email resent! Check your inbox.',
      resendError: 'Could not resend. Please wait a moment and try again.',
      termsAgree: 'By creating an account, you agree to our',
      terms: 'Terms of Service',
      and: 'and',
      privacy: 'Privacy Policy',
    },
    tr: {
      signInTitle: 'Tekrar Hoş Geldiniz',
      signInSubtitle: 'Devam etmek için hesabınıza giriş yapın',
      signUpTitle: 'Hesabınızı Oluşturun',
      signUpSubtitle: 'Sovereign\'e katılın ve kazanan teklifler oluşturun',
      forgotTitle: 'Şifrenizi Sıfırlayın',
      forgotSubtitle: 'E-postanızı girin, size sıfırlama bağlantısı gönderelim',
      fullName: 'Ad Soyad',
      email: 'E-posta Adresi',
      password: 'Şifre',
      confirmPassword: 'Şifreyi Onayla',
      signIn: 'Giriş Yap',
      signUp: 'Hesap Oluştur',
      sendReset: 'Sıfırlama Bağlantısı Gönder',
      forgotPassword: 'Şifremi unuttum',
      noAccount: 'Hesabınız yok mu?',
      hasAccount: 'Zaten hesabınız var mı?',
      backToSignIn: 'Giriş Sayfasına Dön',
      resetSent: 'Sıfırlama bağlantısı gönderildi!',
      resetSentDesc: 'Şifre sıfırlama bağlantısı için e-postanızı kontrol edin.',
      emailConfirmTitle: 'E-postanızı Kontrol Edin',
      emailConfirmDesc: 'Bu adres onaylanabiliyorsa bağlantı gönderildi:',
      emailConfirmHint: 'Görünmüyorsa spam klasörünü kontrol edin.',
      goToSignIn: 'Giriş Sayfasına Git',
      tryDifferentEmail: 'Farklı bir e-posta dene',
      resendEmail: 'Doğrulama e-postasını yeniden gönder',
      resendingEmail: 'Gönderiliyor…',
      resendCooldownLabel: (s: number) => `${s}s sonra tekrar gönder`,
      resendSuccess: 'Doğrulama e-postası yeniden gönderildi! Gelen kutunuzu kontrol edin.',
      resendError: 'Gönderilemedi. Lütfen bir süre bekleyip tekrar deneyin.',
      termsAgree: 'Hesap oluşturarak şunları kabul edersiniz:',
      terms: 'Kullanım Şartları',
      and: 've',
      privacy: 'Gizlilik Politikası',
    },
    de: {
      signInTitle: 'Willkommen zurück',
      signInSubtitle: 'Melden Sie sich an, um fortzufahren',
      signUpTitle: 'Konto erstellen',
      signUpSubtitle: 'Treten Sie Sovereign bei',
      forgotTitle: 'Passwort zurücksetzen',
      forgotSubtitle: 'Geben Sie Ihre E-Mail ein, wir senden einen Reset-Link',
      fullName: 'Vollständiger Name',
      email: 'E-Mail-Adresse',
      password: 'Passwort',
      confirmPassword: 'Passwort bestätigen',
      signIn: 'Anmelden',
      signUp: 'Konto erstellen',
      sendReset: 'Reset-Link senden',
      forgotPassword: 'Passwort vergessen?',
      noAccount: 'Noch kein Konto?',
      hasAccount: 'Bereits ein Konto?',
      backToSignIn: 'Zurück zur Anmeldung',
      resetSent: 'Reset-Link gesendet!',
      resetSentDesc: 'Prüfen Sie Ihre E-Mail für den Reset-Link.',
      emailConfirmTitle: 'E-Mail prüfen',
      emailConfirmDesc: 'Falls diese Adresse bestätigt werden kann, ging ein Link an',
      emailConfirmHint: 'Prüfen Sie den Spam-Ordner.',
      goToSignIn: 'Zur Anmeldung',
      tryDifferentEmail: 'Andere E-Mail verwenden',
      resendEmail: 'Bestätigungs-E-Mail erneut senden',
      resendingEmail: 'Senden…',
      resendCooldownLabel: (s: number) => `Erneut senden in ${s}s`,
      resendSuccess: 'Bestätigungs-E-Mail gesendet! Prüfen Sie Ihren Posteingang.',
      resendError: 'Senden fehlgeschlagen. Bitte einen Moment warten und erneut versuchen.',
      termsAgree: 'Mit der Erstellung stimmen Sie zu:',
      terms: 'Nutzungsbedingungen',
      and: 'und',
      privacy: 'Datenschutz',
    },
    fr: {
      signInTitle: 'Bon retour',
      signInSubtitle: 'Connectez-vous pour continuer',
      signUpTitle: 'Créer un compte',
      signUpSubtitle: 'Rejoignez Sovereign',
      forgotTitle: 'Réinitialiser le mot de passe',
      forgotSubtitle: 'Entrez votre email, nous enverrons un lien',
      fullName: 'Nom complet',
      email: 'Adresse email',
      password: 'Mot de passe',
      confirmPassword: 'Confirmer le mot de passe',
      signIn: 'Se connecter',
      signUp: 'Créer un compte',
      sendReset: 'Envoyer le lien',
      forgotPassword: 'Mot de passe oublié ?',
      noAccount: 'Pas de compte ?',
      hasAccount: 'Déjà un compte ?',
      backToSignIn: 'Retour à la connexion',
      resetSent: 'Lien envoyé !',
      resetSentDesc: 'Vérifiez votre email.',
      emailConfirmTitle: 'Vérifiez votre email',
      emailConfirmDesc: 'Si cette adresse peut être confirmée, un lien a été envoyé à',
      emailConfirmHint: 'Vérifiez le dossier spam.',
      goToSignIn: 'Aller à la connexion',
      tryDifferentEmail: 'Essayer un autre email',
      resendEmail: "Renvoyer l'email de vérification",
      resendingEmail: 'Envoi en cours…',
      resendCooldownLabel: (s: number) => `Renvoyer dans ${s}s`,
      resendSuccess: 'Email de vérification renvoyé ! Vérifiez votre boîte de réception.',
      resendError: "Impossible d'envoyer. Veuillez patienter et réessayer.",
      termsAgree: 'En créant un compte, vous acceptez nos',
      terms: 'Conditions',
      and: 'et',
      privacy: 'Politique de confidentialité',
    },
  };

  const l = txt[language] || txt.en;

  const getRecoveryRedirectPath = () => passwordRecoveryPath();

  /**
   * The absolute URL Supabase redirects to after the reset-password email link. It stays on the
   * origin the visitor is on (the recovery session and its stored state are per origin). Every origin
   * that can request a reset must be listed in Supabase Auth -> URL Configuration -> Redirect URLs.
   */
  const getResetRedirectUrl = (): string => `${window.location.origin}/reset-password`;

  const sessionEmailConfirmed = (session: { user?: { email_confirmed_at?: string | null; confirmed_at?: string | null } } | null) =>
    Boolean(session?.user?.email_confirmed_at || session?.user?.confirmed_at);

  const resolvedAfterAuth = useRef<string | null>(null);
  const afterAuthPath = () => {
    if (resolvedAfterAuth.current) return resolvedAfterAuth.current;
    const next = new URLSearchParams(window.location.search).get('intent') === 'rewrite'
      ? '/dashboard?rewrite=1'
      : (consumeOauthNext() || postAuthPath() || consumePostAuthRedirect() || '/dashboard');
    resolvedAfterAuth.current = next;
    return next;
  };

  const postAuthPath = () => {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('redirect') || params.get('next');
    if (!raw) return null;
    let path = raw;
    try {
      path = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || path.includes('://')) {
      return null;
    }
    return sanitizePostAuthRedirect(path);
  };

  const hasRecoveryParams = () => hasPasswordRecoveryPending();

  useEffect(() => {
    setMode(authModeFromParam(paramMode));
  }, [paramMode]);

  useEffect(() => {
    const rewrite = searchParams.get('intent') === 'rewrite';
    const next = rewrite ? '/dashboard?rewrite=1' : postAuthPath();
    if (!next) return;
    rememberPostAuthRedirect(next);
    rememberOauthNext(next);
  }, [searchParams]);

  useEffect(() => {
    setShowPassword(false);
    setShowConfirmPassword(false);
  }, [mode]);

  const oauthKickoff = useRef(false);
  useEffect(() => {
    const provider = (searchParams.get('provider') || '').toLowerCase();
    if (oauthKickoff.current) return;
    if (provider === 'google') {
      oauthKickoff.current = true;
      void startSocialLogin('google', {
        redirectPath: postAuthPath() || '/dashboard',
      }).then((result) => {
        if (result.error) {
          oauthKickoff.current = false;
          toast.error(result.error);
        }
      });
    }
  }, [searchParams]);

  // A failed OAuth / email-link round trip returns here with ?error=... (query or hash). Show it once.
  useEffect(() => {
    const failure = readAuthCallbackError(window.location.search, window.location.hash);
    if (!failure) return;
    toast.error(failure.message, { duration: 10000 });
    console.error('[auth] callback returned an error');
    window.history.replaceState(null, '', stripAuthCallbackError(new URL(window.location.href)));
  }, []);

  useEffect(() => {
    const checkSession = async () => {
      if (hasRecoveryParams()) {
        navigate(getRecoveryRedirectPath(), { replace: true });
        return;
      }

      const { data: { session } } = await supabase.auth.getSession();
      if (session && sessionEmailConfirmed(session) && mode !== 'forgot-password') {
        navigate(afterAuthPath(), { replace: true });
      } else if (session && !sessionEmailConfirmed(session)) {
        setShowEmailConfirmation(true);
      }
    };

    checkSession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' || hasRecoveryParams()) {
        navigate(getRecoveryRedirectPath(), { replace: true });
        return;
      }

      if (event === 'SIGNED_IN' && session && mode !== 'signup' && mode !== 'forgot-password') {
        if (!sessionEmailConfirmed(session)) {
          setShowEmailConfirmation(true);
          return;
        }
        navigate(afterAuthPath(), { replace: true });
      }
    });

    return () => subscription.unsubscribe();
  }, [navigate, mode]);

  // Start 60-second resend cooldown whenever the reset email is first sent
  useEffect(() => {
    if (!resetEmailSent) return;
    setResendCooldown(60);
    cooldownRef.current = setInterval(() => {
      setResendCooldown(prev => {
        if (prev <= 1) {
          clearInterval(cooldownRef.current!);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => { if (cooldownRef.current) clearInterval(cooldownRef.current); };
  }, [resetEmailSent]);

  const handleResend = useCallback(async () => {
    if (resendCooldown > 0 || !formData.email) return;
    setIsLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(
        formData.email.trim().toLowerCase(),
        { redirectTo: getResetRedirectUrl() },
      );
      if (error) {
        toast.error(describeAuthError(error as { message?: string; code?: string; status?: number }), { duration: 8000 });
      } else {
        toast.success('Password reset link sent! Check your inbox and spam folder.');
        setResendCooldown(60);
        cooldownRef.current = setInterval(() => {
          setResendCooldown(prev => {
            if (prev <= 1) { clearInterval(cooldownRef.current!); return 0; }
            return prev - 1;
          });
        }, 1000);
      }
    } catch { toast.error('Failed to resend. Please try again.'); }
    finally { setIsLoading(false); }
  }, [resendCooldown, formData.email, language]);

  /** Resend the signup verification email with 60-second cooldown. */
  const handleResendSignup = useCallback(async () => {
    if (signupResendCooldown > 0 || isResendingSignup || !formData.email) return;
    setIsResendingSignup(true);
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: formData.email.trim().toLowerCase(),
        options: { emailRedirectTo: `${window.location.origin}/dashboard` },
      });
      if (error) {
        toast.error(describeAuthError(error as { message?: string; code?: string; status?: number }), { duration: 8000 });
      } else {
        toast.success(l.resendSuccess, { duration: 5000 });
        // Start 60-second cooldown so Supabase rate-limit is respected.
        setSignupResendCooldown(60);
        if (signupResendRef.current) clearInterval(signupResendRef.current);
        signupResendRef.current = setInterval(() => {
          setSignupResendCooldown(prev => {
            if (prev <= 1) { clearInterval(signupResendRef.current!); return 0; }
            return prev - 1;
          });
        }, 1000);
      }
    } catch (err) {
      toast.error(l.resendError);
      console.error('[Auth] signup resend error', err);
    } finally {
      setIsResendingSignup(false);
    }
  }, [signupResendCooldown, isResendingSignup, formData.email, l]);

  const validationMsg: Record<string, Record<string, string>> = {
    en: { email: 'Please enter your email', fields: 'Please fill in all required fields', invalidEmail: 'Please enter a valid email address', shortPassword: 'Password must be at least 6 characters', mismatch: 'Passwords do not match', name: 'Please enter your full name' },
    tr: { email: 'Lütfen e-posta adresinizi girin', fields: 'Lütfen tüm alanları doldurun', invalidEmail: 'Geçerli bir e-posta adresi girin', shortPassword: 'Şifre en az 6 karakter olmalıdır', mismatch: 'Şifreler eşleşmiyor', name: 'Lütfen adınızı girin' },
    de: { email: 'Bitte geben Sie Ihre E-Mail ein', fields: 'Bitte füllen Sie alle Felder aus', invalidEmail: 'Bitte geben Sie eine gültige E-Mail ein', shortPassword: 'Passwort muss mindestens 6 Zeichen haben', mismatch: 'Passwörter stimmen nicht überein', name: 'Bitte geben Sie Ihren Namen ein' },
    fr: { email: 'Veuillez entrer votre email', fields: 'Veuillez remplir tous les champs', invalidEmail: 'Veuillez entrer un email valide', shortPassword: 'Le mot de passe doit avoir au moins 6 caractères', mismatch: 'Les mots de passe ne correspondent pas', name: 'Veuillez entrer votre nom' },
  };
  const vm = validationMsg[language] || validationMsg.en;

  const validateForm = () => {
    if (mode === 'forgot-password') {
      if (!formData.email) { toast.error(vm.email); return false; }
      return true;
    }
    if (!formData.email || !formData.password) { toast.error(vm.fields); return false; }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(formData.email)) { toast.error(vm.invalidEmail); return false; }
    if (formData.password.length < 6) { toast.error(vm.shortPassword); return false; }
    if (mode === 'signup' && formData.password !== formData.confirmPassword) { toast.error(vm.mismatch); return false; }
    if (mode === 'signup' && !formData.fullName.trim()) { toast.error(vm.name); return false; }
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) return;
    if (isMisconfigured) {
      console.error('[auth] Supabase is not configured in this build. Missing:', missingVars.join(', '));
      toast.error('Sign-in is unavailable: this site build is missing its Supabase configuration.');
      return;
    }
    setIsLoading(true);

    try {
      if (mode === 'forgot-password') {
        const { error } = await supabase.auth.resetPasswordForEmail(
          formData.email.trim().toLowerCase(),
          { redirectTo: getResetRedirectUrl() },
        );
        if (error) {
          toast.error(describeAuthError(error as { message?: string; code?: string; status?: number }), { duration: 8000 });
          return;
        }
        setResetEmailSent(true);
        toast.success('Password reset link sent! Check your inbox and spam folder.');
      } else if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({
          email: formData.email,
          password: formData.password,
        });
        if (error) {
          toast.error(describeAuthError(error as { message?: string; code?: string; status?: number }));
          return;
        }
        const welcomeMsgs: Record<string, string> = { en: 'Welcome back!', tr: 'Hoş geldiniz!', de: 'Willkommen zurück!', fr: 'Bon retour !' };
        const { data: signedIn } = await supabase.auth.getSession();
        if (!sessionEmailConfirmed(signedIn.session)) {
          setShowEmailConfirmation(true);
          return;
        }
        trackLoginOncePerSession('email');
        toast.success(welcomeMsgs[language] || welcomeMsgs.en);
        navigate(afterAuthPath());
      } else {
        // signup. The referral / affiliate program was discontinued: no referral code is read or attached.
        try { localStorage.removeItem('affiliate_ref'); } catch { /* private mode */ }
        // Preserve validated post-auth intent (e.g. /pricing?plan=single_pass) across email confirmation.
        rememberPostAuthRedirect(postAuthPath());
        if (new URLSearchParams(window.location.search).get('intent') === 'rewrite') {
          rememberPostAuthRedirect('/dashboard?rewrite=1');
        }
        const { data, error } = await supabase.auth.signUp({
          email: formData.email,
          password: formData.password,
          options: {
            emailRedirectTo: `${window.location.origin}/dashboard`,
            data: {
              full_name: formData.fullName,
            },
          },
        });
        if (error) {
          toast.error(describeAuthError(error as { message?: string; code?: string; status?: number }));
          return;
        }

        trackEvent('sign_up', { method: 'email' });
        markPendingSignup('email');

        if (signupSessionNeedsConfirmation(data?.user, Boolean(data?.session))) {
          await supabase.auth.signOut();
          setShowEmailConfirmation(true);
          return;
        }

        if (data?.session) {
          const createMsgs: Record<string, string> = { en: 'Account created! Welcome.', tr: 'Hesap oluşturuldu! Hoş geldiniz.', de: 'Konto erstellt! Willkommen.', fr: 'Compte créé ! Bienvenue.' };
          toast.success(createMsgs[language] || createMsgs.en);
          if (data.user?.id) {
            trackConfirmedSignupOnce({ userId: data.user.id, method: 'email', emitSignUpAlso: false });
          }
          void trackGrowthEvent('registration_completed', { method: 'email' });
          void attributeRememberedInvite();
          navigate(new URLSearchParams(window.location.search).get('intent') === 'rewrite' ? '/dashboard?rewrite=1' : (postAuthPath() || '/onboarding'));
        } else {
          setShowEmailConfirmation(true);
        }
      }
    } catch (err) {
      toast.error(({ en: 'An unexpected error occurred', tr: 'Beklenmeyen bir hata oluştu', de: 'Ein unerwarteter Fehler ist aufgetreten', fr: 'Une erreur inattendue s\'est produite' }[language] || 'An unexpected error occurred'));
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  // Email confirmation screen
  if (showEmailConfirmation) {
    const resendDisabled = signupResendCooldown > 0 || isResendingSignup;
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-8">
        <div className="w-full max-w-md text-center">
          {/* Icon */}
          <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-primary to-amber-600 flex items-center justify-center shadow-gold mx-auto mb-6">
            <Mail className="w-10 h-10 text-primary-foreground" />
          </div>

          <h1 className="text-3xl font-bold text-foreground mb-3">{l.emailConfirmTitle}</h1>
          <p className="text-muted-foreground mb-1">{l.emailConfirmDesc}</p>
          <p className="font-semibold text-foreground mb-6 break-all">{formData.email}</p>

          {/* Spam tip */}
          <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-4 mb-6 text-left">
            <p className="text-sm text-amber-200/90 leading-relaxed">
              📬 {l.emailConfirmHint}
            </p>
          </div>

          {/* Primary: Go to Sign In */}
          <Button
            variant="gold"
            className="w-full h-12 mb-3"
            onClick={() => {
              setShowEmailConfirmation(false);
              setMode('signin');
            }}
          >
            {l.goToSignIn}
          </Button>

          {/* Resend verification email */}
          <Button
            variant="outline"
            className="w-full h-12 mb-4 gap-2"
            disabled={resendDisabled}
            onClick={handleResendSignup}
          >
            {isResendingSignup ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            {isResendingSignup
              ? l.resendingEmail
              : signupResendCooldown > 0
                ? l.resendCooldownLabel(signupResendCooldown)
                : l.resendEmail}
          </Button>

          {/* Try different email */}
          <button
            type="button"
            onClick={() => {
              setShowEmailConfirmation(false);
              setMode('signup');
            }}
            className="text-sm text-muted-foreground hover:text-foreground transition-colors underline-offset-4 hover:underline"
          >
            {l.tryDifferentEmail}
          </button>
        </div>
      </div>
    );
  }

  // Reset email sent screen
  if (resetEmailSent) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-8">
        <div className="w-full max-w-md text-center">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-primary to-amber-600 flex items-center justify-center shadow-gold mx-auto mb-6">
            <KeyRound className="w-8 h-8 text-primary-foreground" />
          </div>
          <h1 className="text-3xl font-bold text-foreground mb-2">{l.resetSent}</h1>
          <p className="text-muted-foreground mb-1">{l.resetSentDesc}</p>
          <p className="text-sm font-medium text-foreground mb-6">{formData.email}</p>

          {/* Resend link with cooldown */}
          <button
            onClick={handleResend}
            disabled={resendCooldown > 0 || isLoading}
            className="inline-flex items-center gap-1.5 text-sm mb-6 transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-primary hover:underline"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {resendCooldown > 0
              ? ({ en: `Resend in ${resendCooldown}s`, tr: `${resendCooldown}s içinde tekrar gönder`, de: `Erneut senden in ${resendCooldown}s`, fr: `Renvoyer dans ${resendCooldown}s` }[language] ?? `Resend in ${resendCooldown}s`)
              : ({ en: 'Resend email', tr: 'Yeniden gönder', de: 'Erneut senden', fr: 'Renvoyer l\'email' }[language] ?? 'Resend email')
            }
          </button>

          <Button
            variant="gold"
            className="w-full h-12"
            onClick={() => {
              setResetEmailSent(false);
              setMode('signin');
            }}
          >
            {l.backToSignIn}
          </Button>
        </div>
      </div>
    );
  }

  const getTitle = () => {
    switch (mode) {
      case 'signup': return l.signUpTitle;
      case 'forgot-password': return l.forgotTitle;
      default: return l.signInTitle;
    }
  };

  const getSubtitle = () => {
    switch (mode) {
      case 'signup': return l.signUpSubtitle;
      case 'forgot-password': return l.forgotSubtitle;
      default: return l.signInSubtitle;
    }
  };

  return (
    <div className="min-h-screen bg-background flex">
      {/* Left Panel - Form */}
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="w-full max-w-md">
          {/* Back Link */}
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors mb-8"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{{ en: 'Back to home', tr: 'Ana sayfaya dön', de: 'Zurück zur Startseite', fr: 'Retour à l\'accueil' }[language] || 'Back to home'}</span>
          </Link>

          {/* Logo */}
          <div className="mb-8">
            <BrandLogo size="lg" />
          </div>

          {/* Mode Tabs */}
          {mode !== 'forgot-password' && (
            <div className="flex mb-6 bg-muted rounded-lg p-1">
              <button
                onClick={() => setMode('signin')}
                className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-md text-sm font-medium transition-all ${
                  mode === 'signin'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <LogIn className="w-4 h-4" />
                {l.signIn}
              </button>
              <button
                onClick={() => setMode('signup')}
                className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-md text-sm font-medium transition-all ${
                  mode === 'signup'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <UserPlus className="w-4 h-4" />
                {l.signUp}
              </button>
            </div>
          )}

          {/* Title */}
          <h1 className="text-3xl font-bold text-foreground mb-2">{getTitle()}</h1>
          <p className="text-muted-foreground mb-8">{getSubtitle()}</p>

          {mode !== 'forgot-password' && (
            <>
              <SocialAuthButtons redirectPath={postAuthPath() || '/dashboard'} />
              <div className="my-5 flex items-center gap-3 text-[11px] uppercase tracking-widest text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                or email
                <span className="h-px flex-1 bg-border" />
              </div>
            </>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-5">
            {mode === 'signup' && (
              <div className="space-y-2">
                <Label htmlFor="fullName">{l.fullName}</Label>
                <Input
                  id="fullName"
                  type="text"
                  placeholder="John Doe"
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  className="h-12"
                  required
                />
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="email">{l.email}</Label>
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="h-12"
                required
              />
            </div>

            {mode !== 'forgot-password' && (
              <div className="space-y-2">
                <Label htmlFor="password">{l.password}</Label>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="••••••••"
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    className="h-12 pr-12"
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    required
                    minLength={6}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowPassword((open) => !open)}
                    className="absolute right-3 top-1/2 z-20 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:text-foreground pointer-events-auto"
                  >
                    {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'signup' && (
              <div className="space-y-2">
                <Label htmlFor="confirmPassword">{l.confirmPassword}</Label>
                <div className="relative">
                  <Input
                    id="confirmPassword"
                    type={showConfirmPassword ? 'text' : 'password'}
                    placeholder="••••••••"
                    value={formData.confirmPassword}
                    onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
                    className="h-12 pr-12"
                    autoComplete="new-password"
                    required
                    minLength={6}
                  />
                  <button
                    type="button"
                    aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowConfirmPassword((open) => !open)}
                    className="absolute right-3 top-1/2 z-20 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:text-foreground pointer-events-auto"
                  >
                    {showConfirmPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'signin' && (
              <div className="text-right">
                <button
                  type="button"
                  onClick={() => setMode('forgot-password')}
                  className="text-sm text-primary hover:underline"
                >
                  {l.forgotPassword}
                </button>
              </div>
            )}

            <Button variant="gold" className="w-full h-12" disabled={isLoading}>
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  {mode === 'forgot-password'
                    ? ({ en: 'Sending…', tr: 'Gönderiliyor…', de: 'Wird gesendet…', fr: 'Envoi…' }[language] ?? 'Sending…')
                    : mode === 'signup'
                      ? ({ en: 'Creating account…', tr: 'Hesap oluşturuluyor…', de: 'Konto wird erstellt…', fr: 'Création du compte…' }[language] ?? 'Creating account…')
                      : ({ en: 'Signing in…', tr: 'Giriş yapılıyor…', de: 'Anmelden…', fr: 'Connexion…' }[language] ?? 'Signing in…')
                  }
                </>
              ) : mode === 'forgot-password' ? (
                l.sendReset
              ) : mode === 'signup' ? (
                l.signUp
              ) : (
                l.signIn
              )}
            </Button>
          </form>

          {/* Footer links */}
          {mode === 'forgot-password' && (
            <p className="text-sm text-center mt-6">
              <button
                onClick={() => setMode('signin')}
                className="text-primary hover:underline font-medium"
              >
                {l.backToSignIn}
              </button>
            </p>
          )}

          {mode === 'signup' && (
            <p className="text-sm text-muted-foreground text-center mt-6">
              {l.termsAgree}{' '}
              <Link to="/terms" className="text-primary hover:underline">{l.terms}</Link>
              {' '}{l.and}{' '}
              <Link to="/privacy" className="text-primary hover:underline">{l.privacy}</Link>
            </p>
          )}
        </div>
      </div>

      {/* Right Panel - Visual */}
      <div className="hidden lg:flex flex-1 bg-card items-center justify-center p-16 relative overflow-hidden">
        <div className="hero-glow top-1/4 left-1/4" />
        <div className="hero-glow bottom-1/4 right-1/4 opacity-50" />
        <div className="relative z-10 text-center max-w-md">
          <div className="flex justify-center mb-8">
            <BrandLogo size="xl" showWordmark={false} className="float" />
          </div>
          <h2 className="text-3xl font-bold text-foreground mb-4">
            {t.hero.title} <span className="text-gradient-gold">{t.hero.titleHighlight}</span>
          </h2>
          <p className="text-muted-foreground">{t.hero.subtitle}</p>
        </div>
      </div>
    </div>
  );
};

export default Auth;

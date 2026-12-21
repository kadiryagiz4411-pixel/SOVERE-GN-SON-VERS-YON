import { useCallback, useEffect, useState } from 'react';
import { Building2, KeyRound, Loader2, Mail, Plus, Crown } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useLanguage } from '@/i18n/LanguageContext';
import {
  acceptInvite,
  createOrganization,
  fetchMyInvites,
  orgMessage,
  redeemLicense,
  type OrgInvite,
  type OrgLanguage,
} from '@/lib/organization';

interface OrganizationConnectProps {
  userId: string;
  /** True when the account has an active B2B plan, trial or admin rights (client view; the database re-checks). */
  canCreate: boolean;
  /** Called after the user is connected, so the page reloads the organization. */
  onConnected: () => void;
  onUpgrade: () => void;
  onBack: () => void;
}

const COPY = {
  tr: {
    title: 'Kuruluşunuzu bağlayın',
    subtitle: 'Hesabınız henüz bir kuruluşa bağlı değil. Aşağıdaki seçeneklerden birini kullanın.',
    inviteTitle: 'Bekleyen davetleriniz',
    accept: 'Daveti kabul et',
    createTitle: 'Yeni kuruluş oluştur',
    createHint: 'Kuruluşu siz yönetirsiniz; ekibinizi lisans anahtarıyla veya davetle ekleyebilirsiniz.',
    createPlaceholder: 'Kuruluş adı',
    create: 'Kuruluş oluştur',
    createLocked: 'Kuruluş oluşturmak için aktif bir B2B planı veya deneme süresi gerekir.',
    upgrade: 'B2B planını incele',
    joinTitle: 'Lisans anahtarıyla katıl',
    joinHint: 'Kuruluş yöneticinizden aldığınız lisans anahtarını girin.',
    joinPlaceholder: 'SOV-XXXXXXXXXXXXXXXX',
    join: 'Kuruluşa katıl',
    back: 'Panele dön',
    role: { hr_manager: 'İK yöneticisi', recruiter: 'İşe alım uzmanı' } as Record<string, string>,
  },
  en: {
    title: 'Connect your organization',
    subtitle: 'Your account is not linked to an organization yet. Pick one of the options below.',
    inviteTitle: 'Pending invitations',
    accept: 'Accept invitation',
    createTitle: 'Create a new organization',
    createHint: 'You will manage the organization; add your team with a license key or an invitation.',
    createPlaceholder: 'Organization name',
    create: 'Create organization',
    createLocked: 'Creating an organization needs an active B2B plan or trial.',
    upgrade: 'View B2B plans',
    joinTitle: 'Join with a license key',
    joinHint: 'Enter the license key your organization admin gave you.',
    joinPlaceholder: 'SOV-XXXXXXXXXXXXXXXX',
    join: 'Join organization',
    back: 'Back to dashboard',
    role: { hr_manager: 'HR manager', recruiter: 'Recruiter' } as Record<string, string>,
  },
};

export function OrganizationConnect({ userId, canCreate, onConnected, onUpgrade, onBack }: OrganizationConnectProps) {
  const { language } = useLanguage();
  const lang: OrgLanguage = language === 'tr' ? 'tr' : 'en';
  const t = COPY[lang];

  const [invites, setInvites] = useState<OrgInvite[]>([]);
  const [name, setName] = useState('');
  const [licenseKey, setLicenseKey] = useState('');
  const [busy, setBusy] = useState<null | 'create' | 'join' | string>(null);

  const loadInvites = useCallback(async () => {
    const { invites: list } = await fetchMyInvites();
    setInvites(list);
  }, []);

  useEffect(() => {
    void loadInvites();
  }, [loadInvites]);

  const finish = (code: string) => {
    toast.success(orgMessage(code, lang));
    onConnected();
  };

  const handleCreate = async () => {
    setBusy('create');
    const result = await createOrganization(name, lang);
    setBusy(null);
    if (result.ok) finish('created');
    else toast.error(result.message);
  };

  const handleJoin = async () => {
    if (!licenseKey.trim()) {
      toast.error(orgMessage('invalid_key', lang));
      return;
    }
    setBusy('join');
    const result = await redeemLicense(userId, licenseKey.trim().toUpperCase(), lang);
    setBusy(null);
    if (result.ok) finish('joined');
    else toast.error(result.message);
  };

  const handleAccept = async (invite: OrgInvite) => {
    setBusy(invite.id);
    const result = await acceptInvite(invite.id, lang);
    setBusy(null);
    if (result.ok) finish('joined');
    else {
      toast.error(result.message);
      void loadInvites();
    }
  };

  return (
    <div className="container mx-auto max-w-2xl space-y-6 px-4 py-16" data-testid="organization-connect">
      <div className="text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10">
          <Building2 className="h-8 w-8 text-primary" />
        </div>
        <h1 className="text-2xl font-semibold text-foreground">{t.title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      {invites.length > 0 && (
        <section className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-5" data-testid="organization-invites">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Mail className="h-4 w-4 text-primary" /> {t.inviteTitle}
          </h2>
          {invites.map((invite) => (
            <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{invite.organization_name}</p>
                <p className="text-xs text-muted-foreground">{t.role[invite.role] ?? invite.role}</p>
              </div>
              <Button size="sm" onClick={() => void handleAccept(invite)} disabled={busy !== null}>
                {busy === invite.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {t.accept}
              </Button>
            </div>
          ))}
        </section>
      )}

      <section className="space-y-3 rounded-xl border border-border bg-card p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Plus className="h-4 w-4 text-primary" /> {t.createTitle}
        </h2>
        {canCreate ? (
          <>
            <p className="text-xs text-muted-foreground">{t.createHint}</p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t.createPlaceholder}
                maxLength={80}
                aria-label={t.createPlaceholder}
              />
              <Button onClick={() => void handleCreate()} disabled={busy !== null || name.trim().length < 2}>
                {busy === 'create' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {t.create}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">{t.createLocked}</p>
            <Button variant="outline" size="sm" onClick={onUpgrade}>
              <Crown className="mr-2 h-4 w-4" /> {t.upgrade}
            </Button>
          </>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-card p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <KeyRound className="h-4 w-4 text-primary" /> {t.joinTitle}
        </h2>
        <p className="text-xs text-muted-foreground">{t.joinHint}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={licenseKey}
            onChange={(e) => setLicenseKey(e.target.value)}
            placeholder={t.joinPlaceholder}
            autoComplete="off"
            aria-label={t.joinTitle}
          />
          <Button variant="outline" onClick={() => void handleJoin()} disabled={busy !== null}>
            {busy === 'join' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {t.join}
          </Button>
        </div>
      </section>

      <div className="text-center">
        <Button variant="ghost" size="sm" onClick={onBack}>
          {t.back}
        </Button>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Building2, Crown, Loader2, Mail, UserPlus, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSession } from '@/contexts/SessionContext';
import { useLanguage } from '@/i18n/LanguageContext';
import { toast } from 'sonner';
import { FeatureGuard } from '@/components/auth/FeatureGuard';
import {
  fetchMyOrganization,
  fetchOrgInvites,
  inviteMember,
  fetchOrgTeam,
  orgMessage,
  revokeInvite,
  setMemberRole,
  type MyOrganization,
  type OrgInvite,
  type OrgLanguage,
} from '@/lib/organization';

export interface TeamSeat {
  id?: string;
  email: string;
  role: 'owner' | 'hr_seat';
  memberRole: string;
  status: 'active' | 'pending';
}

const COPY = {
  tr: {
    eyebrow: 'Kurumsal',
    title: 'Ekip çalışma alanı',
    seatsLine: (used: number, limit: number) => `${used}/${limit} koltuk kullanılıyor`,
    makeManager: 'İK yöneticisi yap',
    makeRecruiter: 'İK uzmanı yap',
    owner: 'Yönetici',
    member: 'Üye',
    pending: 'Davet bekliyor',
    active: 'Aktif',
    inviteLabel: 'İK ekip arkadaşının e-postası',
    invite: 'Davet et',
    revoke: 'Daveti iptal et',
    noOrg: 'Ekip yönetimi için önce bir kuruluşa bağlanmanız gerekir.',
    connect: 'Kuruluşu bağla',
    adminOnly: 'Davetleri yalnızca kuruluş yöneticisi gönderebilir.',
    seatsFull: 'Tüm İK koltukları dolu.',
    loadFailed: 'Ekip bilgileri yüklenemedi.',
    retry: 'Tekrar dene',
  },
  en: {
    eyebrow: 'Enterprise',
    title: 'Team workspace',
    seatsLine: (used: number, limit: number) => `${used}/${limit} seats used`,
    makeManager: 'Make HR manager',
    makeRecruiter: 'Make recruiter',
    owner: 'Owner',
    member: 'Member',
    pending: 'Invitation pending',
    active: 'Active',
    inviteLabel: 'HR teammate email',
    invite: 'Invite',
    revoke: 'Revoke invitation',
    noOrg: 'Connect to an organization first to manage your team.',
    connect: 'Connect organization',
    adminOnly: 'Only the organization admin can send invitations.',
    seatsFull: 'All HR seats are used.',
    loadFailed: 'The team could not be loaded.',
    retry: 'Try again',
  },
};

export function TeamManager() {
  const { user } = useSession();
  const { language } = useLanguage();
  const navigate = useNavigate();
  const lang: OrgLanguage = language === 'tr' ? 'tr' : 'en';
  const t = COPY[lang];

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [org, setOrg] = useState<MyOrganization | null>(null);
  const [seats, setSeats] = useState<TeamSeat[]>([]);
  const [invites, setInvites] = useState<OrgInvite[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [sending, setSending] = useState(false);

  const loadTeam = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    setLoadError(null);
    const { org: myOrg, errorCode } = await fetchMyOrganization();
    if (errorCode) {
      setLoadError(orgMessage(errorCode, lang));
      setLoading(false);
      return;
    }
    setOrg(myOrg);
    if (!myOrg) {
      setSeats([]);
      setInvites([]);
      setLoading(false);
      return;
    }

    // get_org_team: administrators see every member's address; a member sees their own address and the others' names.
    const { team, errorCode: teamError } = await fetchOrgTeam();
    if (teamError) {
      setLoadError(orgMessage(teamError, lang));
      setLoading(false);
      return;
    }
    setSeats(
      team.map((m) => ({
        id: m.user_id,
        email: m.email || m.full_name || t.member,
        role: m.member_role === 'owner' || m.member_role === 'org_admin' ? 'owner' : 'hr_seat',
        memberRole: m.member_role,
        status: 'active' as const,
      })),
    );

    if (myOrg.role === 'admin') {
      const { invites: pending } = await fetchOrgInvites();
      setInvites(pending);
    } else {
      setInvites([]);
    }
    setLoading(false);
  }, [user?.id, user?.email, lang, t.member]);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  const seatsUsed = seats.length + invites.length;
  const seatLimit = org?.max_seats ?? 0;
  const seatsFull = seatLimit > 0 && seatsUsed >= seatLimit;
  const isAdmin = org?.role === 'admin';

  const invite = async () => {
    const email = inviteEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast.error(orgMessage('invalid_email', lang));
      return;
    }
    if (seatsFull) {
      toast.error(t.seatsFull);
      return;
    }
    setSending(true);
    // The invitation is stored by the database; nothing is shown as sent unless the database confirms it.
    const result = await inviteMember(email, 'recruiter', lang);
    setSending(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    // result.message states the real delivery outcome (sent / not connected / failed), never a blanket "sent".
    toast.success(result.message);
    setInviteEmail('');
    void loadTeam();
  };

  const changeRole = async (memberUserId: string, role: 'hr_manager' | 'recruiter') => {
    const result = await setMemberRole(memberUserId, role, lang);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    void loadTeam();
  };

  const revoke = async (inviteId: string) => {
    const result = await revokeInvite(inviteId, lang);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    void loadTeam();
  };

  return (
    <FeatureGuard feature="team_workspace">
      <div className="space-y-5">
        <div>
          <p className="text-xs font-semibold tracking-wide text-yellow-400">{t.eyebrow}</p>
          <h2 className="flex items-center gap-2 text-xl font-semibold">
            <Building2 className="h-5 w-5 text-yellow-400" /> {t.title}
          </h2>
          {org && (
            <p className="mt-1 text-sm text-muted-foreground">
              {org.name} · {t.seatsLine(seatsUsed, seatLimit)}
            </p>
          )}
        </div>

        {loading ? (
          <div className="flex justify-center p-8">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : loadError ? (
          <div className="space-y-3 rounded-2xl border border-border p-5" data-testid="team-load-error">
            <p className="text-sm text-foreground">{loadError}</p>
            <Button variant="outline" size="sm" onClick={() => void loadTeam()}>
              {t.retry}
            </Button>
          </div>
        ) : !org ? (
          <div className="space-y-3 rounded-2xl border border-border p-5" data-testid="team-no-org">
            <p className="text-sm text-muted-foreground">{t.noOrg}</p>
            <Button size="sm" onClick={() => navigate('/organization')}>
              {t.connect}
            </Button>
          </div>
        ) : (
          <>
            <div className="divide-y divide-border rounded-2xl border border-border">
              {seats.map((seat, i) => (
                <div key={(seat.id ?? seat.email) + i} className="flex items-center gap-3 p-4">
                  {seat.role === 'owner' ? <Crown className="h-4 w-4 text-amber-400" /> : <Mail className="h-4 w-4 text-muted-foreground" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{seat.email}</p>
                    <p className="text-xs text-muted-foreground">
                      {seat.role === 'owner' ? t.owner : t.member} · {t.active}
                    </p>
                  </div>
                  {isAdmin && seat.id && seat.role !== 'owner' && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void changeRole(seat.id!, seat.memberRole === 'hr_manager' ? 'recruiter' : 'hr_manager')}
                    >
                      {seat.memberRole === 'hr_manager' ? t.makeRecruiter : t.makeManager}
                    </Button>
                  )}
                </div>
              ))}
              {invites.map((inv) => (
                <div key={inv.id} className="flex items-center gap-3 p-4" data-testid="team-pending-invite">
                  <Mail className="h-4 w-4 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{inv.email}</p>
                    <p className="text-xs text-muted-foreground">{t.pending}</p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => void revoke(inv.id)} aria-label={t.revoke} title={t.revoke}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>

            {isAdmin ? (
              <div className="flex gap-2">
                <Input
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder={t.inviteLabel}
                  aria-label={t.inviteLabel}
                  disabled={seatsFull || sending}
                />
                <Button type="button" onClick={() => void invite()} disabled={seatsFull || sending}>
                  {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <UserPlus className="mr-2 h-4 w-4" />}
                  {t.invite}
                </Button>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{t.adminOnly}</p>
            )}
          </>
        )}
      </div>
    </FeatureGuard>
  );
}

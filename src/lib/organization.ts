/**
 * Organization connection (B2B).
 *
 * Thin client over the server-side RPCs in
 * supabase/migration-drafts/20261221030000_organization_self_service.sql plus the
 * existing redeem_org_license RPC. The database decides everything (entitlement,
 * seats, roles); this file only calls it and turns the answer into an honest,
 * user-readable message. Nothing here pretends an action worked.
 */
import { supabase } from '@/integrations/supabase/client';

import { classifyOrgError, orgMessage, type OrgLanguage } from '@/lib/organizationMessages';

export { classifyOrgError, orgMessage };
export type { OrgLanguage };

export interface MyOrganization {
  id: string;
  name: string;
  max_seats: number;
  used_seats: number;
  expires_at: string | null;
  is_active: boolean;
  logo_url: string | null;
  default_cv_template: string | null;
  role: 'admin' | 'member';
  /** Only present for admins. */
  license_key: string | null;
}

export interface OrgInvite {
  id: string;
  email?: string;
  organization_name?: string;
  role: string;
  status?: string;
  created_at: string;
}

/** message is the user-facing text for failures and the success text for successes. */
export interface OrgActionResult {
  ok: boolean;
  code: string;
  message: string;
  data?: Record<string, unknown>;
}

type RpcClient = { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
const rpcClient = supabase as unknown as RpcClient;

async function call(fn: string, args?: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> {
  try {
    return await rpcClient.rpc(fn, args);
  } catch (error) {
    return { data: null, error };
  }
}

function failure(code: string, language: OrgLanguage): OrgActionResult {
  return { ok: false, code, message: orgMessage(code, language) };
}

/** Result of an RPC that returns { ok, code, ... } as jsonb. */
function fromJsonResult(data: unknown, language: OrgLanguage, okCode: string): OrgActionResult {
  const row = (data ?? {}) as { ok?: boolean; code?: string } & Record<string, unknown>;
  if (row.ok === true) return { ok: true, code: okCode, message: '', data: row };
  return failure(typeof row.code === 'string' ? row.code : 'unknown', language);
}

export async function fetchMyOrganization(): Promise<{ org: MyOrganization | null; errorCode: string | null }> {
  const { data, error } = await call('get_my_organization');
  if (error) return { org: null, errorCode: classifyOrgError(error) };
  if (!data || typeof data !== 'object') return { org: null, errorCode: null };
  return { org: data as MyOrganization, errorCode: null };
}

export async function createOrganization(name: string, language: OrgLanguage = 'tr'): Promise<OrgActionResult> {
  const { data, error } = await call('create_organization', { _name: name });
  if (error) return failure(classifyOrgError(error), language);
  return fromJsonResult(data, language, 'created');
}

export async function redeemLicense(userId: string, key: string, language: OrgLanguage = 'tr'): Promise<OrgActionResult> {
  const { data, error } = await call('redeem_org_license', { _user_id: userId, _key: key.trim() });
  if (error) return failure(classifyOrgError(error), language);
  if (data === 'ok') return { ok: true, code: 'joined', message: '' };
  return failure(typeof data === 'string' ? data : 'unknown', language);
}

export async function fetchMyInvites(): Promise<{ invites: OrgInvite[]; errorCode: string | null }> {
  const { data, error } = await call('get_my_org_invites');
  if (error) return { invites: [], errorCode: classifyOrgError(error) };
  return { invites: Array.isArray(data) ? (data as OrgInvite[]) : [], errorCode: null };
}

export async function acceptInvite(inviteId: string, language: OrgLanguage = 'tr'): Promise<OrgActionResult> {
  const { data, error } = await call('accept_org_invite', { _invite_id: inviteId });
  if (error) return failure(classifyOrgError(error), language);
  if (data === 'ok') return { ok: true, code: 'joined', message: '' };
  return failure(typeof data === 'string' ? data : 'unknown', language);
}

export type InviteDelivery = 'accepted' | 'not_configured' | 'failed' | 'already_sent';

/** Asks the server to e-mail an invitation that is already stored. Never throws; anything unexpected is "failed". */
export async function sendInviteEmail(email: string): Promise<InviteDelivery> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return 'failed';
    const res = await fetch('/api/org/invite-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ email }),
    });
    const body = (await res.json().catch(() => ({}))) as { delivery?: string };
    return body.delivery === 'accepted' || body.delivery === 'not_configured' || body.delivery === 'already_sent' ? body.delivery : 'failed';
  } catch {
    return 'failed';
  }
}

/** The result code tells the truth about delivery: "invited_sent" means the provider accepted the message, not that it was delivered. */
export function inviteResultCode(delivery: InviteDelivery): 'invited_sent' | 'invited' | 'invited_email_failed' | 'invited_already_sent' {
  if (delivery === 'accepted') return 'invited_sent';
  if (delivery === 'already_sent') return 'invited_already_sent';
  if (delivery === 'not_configured') return 'invited';
  return 'invited_email_failed';
}

export async function inviteMember(email: string, role: 'hr_manager' | 'recruiter', language: OrgLanguage = 'tr'): Promise<OrgActionResult> {
  const { data, error } = await call('invite_org_member', { _email: email, _role: role });
  if (error) return failure(classifyOrgError(error), language);
  const stored = fromJsonResult(data, language, 'invited');
  if (!stored.ok) return stored;
  const code = inviteResultCode(await sendInviteEmail(email));
  return { ...stored, code, message: orgMessage(code, language) };
}

export interface OrgTeamMember {
  user_id: string;
  /** Null for other members unless the caller is an organization admin. */
  email: string | null;
  full_name: string | null;
  member_role: string;
  is_self: boolean;
  joined_at: string | null;
}

export async function fetchOrgTeam(): Promise<{ team: OrgTeamMember[]; errorCode: string | null }> {
  const { data, error } = await call('get_org_team');
  if (error) return { team: [], errorCode: classifyOrgError(error) };
  return { team: Array.isArray(data) ? (data as OrgTeamMember[]) : [], errorCode: null };
}

/** Pure validation, mirrored by the database: https only, no whitespace/markup, max 2048 characters. Empty clears. */
export function isValidBrandingUrl(url: string): boolean {
  const value = url.trim();
  if (value === '') return true;
  return value.length <= 2048 && /^https:\/\/[^\s<>"']+$/.test(value);
}

export async function saveBranding(logoUrl: string, language: OrgLanguage = 'tr'): Promise<OrgActionResult> {
  const value = logoUrl.trim();
  if (!isValidBrandingUrl(value)) return failure('invalid_url', language);
  const { data, error } = await call('set_org_branding', { _logo_url: value });
  if (error) return failure(classifyOrgError(error), language);
  if (data === 'ok') return { ok: true, code: 'branding_saved', message: orgMessage('branding_saved', language) };
  return failure(typeof data === 'string' ? data : 'unknown', language);
}

export async function fetchOrgInvites(): Promise<{ invites: OrgInvite[]; errorCode: string | null }> {
  const { data, error } = await call('list_org_invites');
  if (error) return { invites: [], errorCode: classifyOrgError(error) };
  return { invites: Array.isArray(data) ? (data as OrgInvite[]) : [], errorCode: null };
}

export async function revokeInvite(inviteId: string, language: OrgLanguage = 'tr'): Promise<OrgActionResult> {
  const { data, error } = await call('revoke_org_invite', { _invite_id: inviteId });
  if (error) return failure(classifyOrgError(error), language);
  return data === true ? { ok: true, code: 'revoked', message: '' } : failure('invalid_invite', language);
}

export async function leaveOrganization(language: OrgLanguage = 'tr'): Promise<OrgActionResult> {
  const { data, error } = await call('leave_organization');
  if (error) return failure(classifyOrgError(error), language);
  if (data === 'ok') return { ok: true, code: 'left', message: orgMessage('left', language) };
  return failure(typeof data === 'string' ? data : 'unknown', language);
}

export async function setMemberRole(memberUserId: string, role: 'hr_manager' | 'recruiter', language: OrgLanguage = 'tr'): Promise<OrgActionResult> {
  const { data, error } = await call('set_org_member_role', { _member_user_id: memberUserId, _role: role });
  if (error) return failure(classifyOrgError(error), language);
  if (data === 'ok') return { ok: true, code: 'role_changed', message: '' };
  return failure(typeof data === 'string' ? data : 'unknown', language);
}

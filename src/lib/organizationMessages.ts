/**
 * Pure helpers for the organization flow: stable error codes and user-readable copy.
 * No imports, so they can be unit tested without the Supabase client.
 */

export type OrgLanguage = 'tr' | 'en';

/** Postgres / PostgREST codes that mean "the database function is not installed yet". */
const MISSING_BACKEND_CODES = new Set(['42883', 'PGRST202', '42P01', 'PGRST205']);

const COPY: Record<OrgLanguage, Record<string, string>> = {
  tr: {
    backend_missing: 'Kuruluş altyapısı henüz bu ortamda etkin değil. Lütfen destek ekibiyle iletişime geçin.',
    unauthenticated: 'Oturumunuz sona ermiş. Lütfen yeniden giriş yapın.',
    forbidden: 'Bu işlem için kuruluş yöneticisi olmanız gerekir.',
    invalid_name: 'Kuruluş adı 2 ile 80 karakter arasında olmalıdır.',
    no_profile: 'Profiliniz henüz hazır değil. Sayfayı yenileyip tekrar deneyin.',
    already_member: 'Zaten bir kuruluşa bağlısınız.',
    not_entitled: 'Kuruluş oluşturmak için aktif bir B2B planı veya deneme süresi gerekir.',
    invalid_key: 'Lisans anahtarı geçersiz. Anahtarı kontrol edip tekrar deneyin.',
    invalid_invite: 'Bu davet artık geçerli değil.',
    invalid_email: 'Geçerli bir e-posta adresi girin.',
    invalid_role: 'Geçersiz rol seçildi.',
    expired: 'Bu kuruluşun lisansı sona ermiş. Kuruluş yöneticinizle iletişime geçin.',
    no_seats: 'Kuruluşta boş koltuk kalmadı. Kuruluş yöneticinizle iletişime geçin.',
    network: 'Sunucuya ulaşılamadı. Bağlantınızı kontrol edip tekrar deneyin.',
    last_admin: 'Kuruluştaki tek yönetici sizsiniz. Ayrılmadan önce başka bir yönetici atanmalıdır.',
    not_member: 'Bir kuruluşa bağlı değilsiniz.',
    not_found: 'Üye bulunamadı veya rolü değiştirilemez.',
    left: 'Kuruluştan ayrıldınız.',
    unknown: 'İşlem tamamlanamadı. Lütfen tekrar deneyin.',
    created: 'Kuruluş oluşturuldu.',
    joined: 'Kuruluşa katıldınız.',
    invited: 'Davet kaydedildi. E-posta gönderimi henüz bağlı değil; kişi bu e-posta adresiyle giriş yaptığında daveti kabul edebilir.',
    invited_sent: 'Davet kaydedildi. E-posta sağlayıcısı iletiyi kabul etti; teslimat ayrıca doğrulanır.',
    invited_email_failed: 'Davet kaydedildi ancak e-posta gönderilemedi. Kişi bu e-posta adresiyle giriş yaptığında daveti yine de kabul edebilir.',
    invited_already_sent: 'Davet kaydedildi. Bu adres için kısa süre önce sağlayıcı bir iletiyi zaten kabul etmişti.',
    invalid_url: 'Logo adresi https:// ile başlayan geçerli bir bağlantı olmalıdır.',
    branding_saved: 'Marka ayarları kaydedildi.',
    branding_owner_demo: 'Bu, sahip hesabına ait örnek kuruluştur; marka ayarı kaydedilmez.',  },
  en: {
    backend_missing: 'Organization support is not enabled in this environment yet. Please contact support.',
    unauthenticated: 'Your session has expired. Please sign in again.',
    forbidden: 'You need to be an organization admin to do this.',
    invalid_name: 'The organization name must be between 2 and 80 characters.',
    no_profile: 'Your profile is not ready yet. Refresh the page and try again.',
    already_member: 'You are already part of an organization.',
    not_entitled: 'Creating an organization needs an active B2B plan or trial.',
    invalid_key: 'The license key is not valid. Check it and try again.',
    invalid_invite: 'This invitation is no longer valid.',
    invalid_email: 'Enter a valid email address.',
    invalid_role: 'Invalid role selected.',
    expired: 'This organization license has expired. Contact your organization admin.',
    no_seats: 'The organization has no free seats left. Contact your organization admin.',
    network: 'Could not reach the server. Check your connection and try again.',
    last_admin: 'You are the only administrator. Assign another administrator before leaving.',
    not_member: 'You are not part of an organization.',
    not_found: 'The member was not found or their role cannot be changed.',
    left: 'You left the organization.',
    unknown: 'The action could not be completed. Please try again.',
    created: 'Organization created.',
    joined: 'You joined the organization.',
    invited: 'Invitation saved. Email delivery is not connected yet; the person can accept it after signing in with this email address.',
    invited_sent: 'Invitation saved. The email provider accepted the message; delivery is confirmed separately.',
    invited_email_failed: 'Invitation saved, but the email could not be sent. The person can still accept it after signing in with this email address.',
    invited_already_sent: 'Invitation saved. The provider already accepted a message for this address a moment ago.',
    invalid_url: 'The logo address must be a valid link starting with https://.',
    branding_saved: 'Branding settings saved.',
    branding_owner_demo: 'This is the owner account sample organization; branding is not stored.',  },
};

export function orgMessage(code: string, language: OrgLanguage = 'tr'): string {
  const table = COPY[language] ?? COPY.tr;
  return table[code] ?? table.unknown;
}

/** Maps a thrown / returned Supabase error to a stable code. Never exposes raw SQL text. */
export function classifyOrgError(error: unknown): string {
  if (!error || typeof error !== 'object') return 'unknown';
  const e = error as { code?: string; message?: string };
  const code = e.code ?? '';
  const message = e.message ?? '';
  if (MISSING_BACKEND_CODES.has(code) || /could not find the function|does not exist/i.test(message)) return 'backend_missing';
  if (code === '42501' || /FORBIDDEN|permission denied|not authorized/i.test(message)) return 'forbidden';
  if (/failed to fetch|networkerror|network request failed/i.test(message)) return 'network';
  return 'unknown';
}

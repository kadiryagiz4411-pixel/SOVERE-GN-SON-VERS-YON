import { randomBytes } from 'node:crypto';

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makePublicShareId(): string {
  return `svr_${randomBytes(16).toString('base64url')}`;
}

export function makeInviteCode(): string {
  const bytes = randomBytes(12);
  let out = '';
  for (const byte of bytes) out += INVITE_ALPHABET[byte % INVITE_ALPHABET.length];
  return out;
}

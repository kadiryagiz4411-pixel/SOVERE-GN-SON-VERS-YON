/**
 * Canonical opportunity URL identity shared by the website and the extension API.
 *
 * Contract, also implemented by public.canonical_opportunity_url(text):
 * - Trim the input. Accept only http and https URLs. Anything else has no identity.
 * - Drop the fragment and any user info. Do not keep credentials in the identity.
 * - Lowercase the scheme and host. Remove one leading www. Drop the default port
 *   for the scheme (80 for http, 443 for https). Keep any other port.
 * - Lowercase the path and remove trailing slashes. A missing path stays empty.
 *   Path percent-encoding is preserved and lowercased with the rest of the URL.
 * - Parse the query as application/x-www-form-urlencoded: + is a space, and
 *   percent-encoding is decoded as UTF-8. Invalid percent-encoding or invalid
 *   UTF-8 means the URL has no identity.
 * - Lowercase each decoded key and value. Drop empty keys and tracking keys:
 *   utm, utm_*, gclid, fbclid, msclkid, mc_cid, mc_eid, ref, referrer, source.
 * - Keep every other pair, including duplicate keys and empty values. Listing
 *   identifiers such as Indeed jk stay in the identity.
 * - Sort pairs by decoded key, then decoded value, using Unicode code-point order.
 * - Re-encode each key and value with lowercase percent-encoding. Unreserved
 *   characters a-z 0-9 - . _ ~ stay literal. Every other byte becomes %hh.
 * - Distinct listing identifiers stay distinct. Malformed URLs fail closed.
 */

const TRACKING_PARAM = /^(utm|utm_[a-z0-9_]+|gclid|fbclid|msclkid|mc_cid|mc_eid|ref|referrer|source)$/;

function compareCodePoints(left: string, right: string): number {
  const leftPoints = [...left];
  const rightPoints = [...right];
  const length = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < length; index += 1) {
    const delta = leftPoints[index].codePointAt(0)! - rightPoints[index].codePointAt(0)!;
    if (delta !== 0) return delta;
  }
  return leftPoints.length - rightPoints.length;
}

function formDecode(raw: string): string | null {
  const bytes: number[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === '+') {
      bytes.push(0x20);
      continue;
    }
    if (char === '%') {
      const hex = raw.slice(index + 1, index + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) return null;
      bytes.push(Number.parseInt(hex, 16));
      index += 2;
      continue;
    }
    const encoded = new TextEncoder().encode(char);
    for (const byte of encoded) bytes.push(byte);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
  } catch {
    return null;
  }
}

function percentEncode(raw: string): string {
  const bytes = new TextEncoder().encode(raw);
  let output = '';
  for (const byte of bytes) {
    const unreserved = (byte >= 48 && byte <= 57)
      || (byte >= 97 && byte <= 122)
      || byte === 45
      || byte === 46
      || byte === 95
      || byte === 126;
    output += unreserved ? String.fromCharCode(byte) : `%${byte.toString(16).padStart(2, '0')}`;
  }
  return output;
}

function parseHostPort(authority: string): { host: string; port: string } | null {
  if (!authority || /\s/.test(authority)) return null;
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    if (close < 2) return null;
    const host = authority.slice(0, close + 1).toLowerCase();
    const rest = authority.slice(close + 1);
    if (!rest) return { host, port: '' };
    if (!/^:[0-9]+$/.test(rest)) return null;
    return { host, port: rest.slice(1) };
  }
  if ((authority.match(/:/g) || []).length > 1) return null;
  const colon = authority.lastIndexOf(':');
  if (colon === -1) return { host: authority.toLowerCase(), port: '' };
  const host = authority.slice(0, colon).toLowerCase();
  const port = authority.slice(colon + 1);
  if (!host || !/^[0-9]+$/.test(port)) return null;
  return { host, port };
}

export function normalizeOpportunityIdentityUrl(url?: string | null): string {
  const raw = String(url || '').trim();
  if (!raw || /\s/.test(raw) || !/^https?:\/\//i.test(raw)) return '';
  const withoutHash = raw.split('#', 1)[0];
  const schemeSplit = withoutHash.indexOf('://');
  if (schemeSplit < 0) return '';
  const protocol = withoutHash.slice(0, schemeSplit).toLowerCase();
  if (protocol !== 'http' && protocol !== 'https') return '';
  const rest = withoutHash.slice(schemeSplit + 3);
  const authorityEnd = rest.search(/[/?]/);
  let authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  const afterAuthority = authorityEnd === -1 ? '' : rest.slice(authorityEnd);
  const at = authority.lastIndexOf('@');
  if (at !== -1) authority = authority.slice(at + 1);
  const parsedHost = parseHostPort(authority);
  if (!parsedHost) return '';
  let host = parsedHost.host;
  if (host.startsWith('www.')) host = host.slice(4);
  if (!host || host === 'www.') return '';
  let portSuffix = '';
  if (parsedHost.port) {
    const port = Number(parsedHost.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return '';
    const isDefault = (protocol === 'http' && port === 80) || (protocol === 'https' && port === 443);
    if (!isDefault) portSuffix = `:${port}`;
  }

  let path = '';
  let query = '';
  if (afterAuthority.startsWith('?')) {
    query = afterAuthority.slice(1);
  } else if (afterAuthority.startsWith('/')) {
    const queryAt = afterAuthority.indexOf('?');
    path = queryAt === -1 ? afterAuthority : afterAuthority.slice(0, queryAt);
    query = queryAt === -1 ? '' : afterAuthority.slice(queryAt + 1);
  } else if (afterAuthority) {
    return '';
  }
  path = path.replace(/\/+$/, '').toLowerCase();

  const pairs: Array<[string, string]> = [];
  if (query) {
    for (const part of query.split('&')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      const rawKey = eq === -1 ? part : part.slice(0, eq);
      const rawValue = eq === -1 ? '' : part.slice(eq + 1);
      const decodedKey = formDecode(rawKey);
      const decodedValue = formDecode(rawValue);
      if (decodedKey === null || decodedValue === null) return '';
      const key = decodedKey.toLowerCase();
      const value = decodedValue.toLowerCase();
      if (!key || TRACKING_PARAM.test(key)) continue;
      pairs.push([key, value]);
    }
  }
  pairs.sort((left, right) => {
    const keyOrder = compareCodePoints(left[0], right[0]);
    return keyOrder !== 0 ? keyOrder : compareCodePoints(left[1], right[1]);
  });
  const queryOut = pairs.length
    ? `?${pairs.map(([key, value]) => `${percentEncode(key)}=${percentEncode(value)}`).join('&')}`
    : '';
  return `${protocol}://${host}${portSuffix}${path}${queryOut}`;
}

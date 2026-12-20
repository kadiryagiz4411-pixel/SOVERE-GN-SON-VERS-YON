const API_BASE_URL = 'https://www.sovereignapp.pro';
const BUILD_AT = '2026-12-20T20:46:47.432Z'; // auto-injected by buildExtensionZip.mjs
const PARSE_DOM_PATH = '/api/extension/parse-dom';
const GENERATE_CV_PATH = '/api/generate-cv';
const SMART_MATCH_PATH = '/api/smart-match';
const EXTENSION_ME_PATH = '/api/extension/me';
const EXTENSION_VERSION = '1.8.0';
// Admin status comes only from the server (/api/extension/me). No address is hard-coded in the extension.
const ADMIN_EMAILS = [];

function canonicalizeApiBase(raw) {
  // Prefer www while apex DNS is misconfigured away from Vercel.
  const fallback = 'https://www.sovereignapp.pro';
  const trimmed = String(raw || '').trim().replace(/\/$/, '');
  if (!trimmed) return fallback;
  try {
    const withProto = /^(https?:)?\/\//i.test(trimmed)
      ? trimmed.replace(/^http:\/\//i, 'https://').replace(/^\/\//, 'https://')
      : `https://${trimmed.replace(/^https?:\/\//i, '')}`;
    const url = new URL(withProto);
    url.protocol = 'https:';
    if (url.hostname === 'sovereignapp.pro') url.hostname = 'www.sovereignapp.pro';
    return url.origin;
  } catch {
    return fallback;
  }
}

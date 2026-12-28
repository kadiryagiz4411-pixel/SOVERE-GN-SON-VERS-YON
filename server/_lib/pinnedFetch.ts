/**
 * Outbound HTTP(S) that connects only to previously validated public IP addresses.
 * DNS is not consulted again at connect time, so a later rebinding answer cannot
 * move the socket onto a private or reserved address.
 */
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { isPublicIpAddress } from './jobIngestion.js';

export const OPPORTUNITY_FETCH_MAX_BYTES = 2_000_000;

export type PinnedFetchInit = {
  method?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  redirect?: 'manual';
  addresses: string[];
  maxBytes: number;
};

function abortError(): Error {
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function tooLargeError(): Error {
  const error = new Error('response_too_large');
  error.name = 'ResponseTooLarge';
  return error;
}

export function assertPinnedPublicAddresses(addresses: string[]): Array<{ address: string; family: 4 | 6 }> {
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error('No validated public address is available for this request.');
  }
  return addresses.map((raw) => {
    const address = String(raw || '').trim().replace(/^\[|\]$/g, '');
    const family = isIP(address);
    if ((family !== 4 && family !== 6) || !isPublicIpAddress(address)) {
      throw new Error('Pinned connection address is not a public IP.');
    }
    return { address, family };
  });
}

export function createPinnedLookup(addresses: string[]): LookupFunction {
  const pinned = assertPinnedPublicAddresses(addresses);
  const lookup: LookupFunction = (_hostname, options, callback) => {
    const opts = typeof options === 'function' ? {} : (options || {});
    const cb = typeof options === 'function' ? options : callback;
    if (opts && typeof opts === 'object' && 'all' in opts && opts.all) {
      cb(null, pinned.map((row) => ({ address: row.address, family: row.family })));
      return;
    }
    cb(null, pinned[0].address, pinned[0].family);
  };
  return lookup;
}

function decodeBody(buffer: Buffer, encoding: string | null, maxBytes: number): Buffer {
  const tokens = String(encoding || '')
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part && part !== 'identity');
  let current = buffer;
  for (const token of tokens.reverse()) {
    try {
      if (token === 'gzip' || token === 'x-gzip') current = gunzipSync(current, { maxOutputLength: maxBytes });
      else if (token === 'deflate') current = inflateSync(current, { maxOutputLength: maxBytes });
      else if (token === 'br') current = brotliDecompressSync(current, { maxOutputLength: maxBytes });
      else throw new Error('unsupported_content_encoding');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/maxOutputLength|too large|Cannot create a string longer/i.test(message) || (err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') {
        throw tooLargeError();
      }
      throw err;
    }
    if (current.byteLength > maxBytes) throw tooLargeError();
  }
  return current;
}

export async function fetchPinnedPublicUrl(urlString: string, init: PinnedFetchInit): Promise<Response> {
  const url = new URL(urlString);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Unsupported protocol');
  }
  if (init.signal?.aborted) throw abortError();

  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const lookup = createPinnedLookup(init.addresses);
  const maxBytes = init.maxBytes;
  const lib = url.protocol === 'https:' ? https : http;

  const raw = await new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = lib.request({
      protocol: url.protocol,
      hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: init.method || 'GET',
      headers: {
        'Accept-Encoding': 'gzip, deflate, br',
        ...(init.headers || {}),
      },
      lookup,
      servername: isIP(hostname) ? undefined : hostname,
    }, (res) => {
      const declared = Number(res.headers['content-length'] || '0');
      if (Number.isFinite(declared) && declared > maxBytes) {
        res.destroy();
        reject(tooLargeError());
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        total += chunk.byteLength;
        if (total > maxBytes) {
          res.destroy();
          reject(tooLargeError());
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
      res.on('error', reject);
    });

    const onAbort = () => {
      req.destroy(abortError());
    };
    init.signal?.addEventListener('abort', onAbort, { once: true });
    req.on('error', (err) => {
      init.signal?.removeEventListener('abort', onAbort);
      reject(init.signal?.aborted ? abortError() : err);
    });
    req.on('close', () => {
      init.signal?.removeEventListener('abort', onAbort);
    });
    req.end();
  });

  const encodingHeader = raw.headers['content-encoding'];
  const encoding = Array.isArray(encodingHeader) ? encodingHeader.join(',') : (encodingHeader || null);
  const body = decodeBody(raw.body, encoding, maxBytes);
  const headers = new Headers();
  for (const [key, value] of Object.entries(raw.headers)) {
    if (!key || value == null) continue;
    if (key === 'content-encoding' || key === 'content-length' || key === 'transfer-encoding') continue;
    if (Array.isArray(value)) headers.set(key, value.join(', '));
    else headers.set(key, value);
  }
  return new Response(body, { status: raw.status, headers });
}

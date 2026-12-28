import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const pinned = await import('../server/_lib/pinnedFetch.ts');

describe('connection-time public IP pinning', () => {
  it('returns only the previously validated public addresses', async () => {
    const lookup = pinned.createPinnedLookup(['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946']);
    const single = await new Promise((resolve, reject) => {
      lookup('rebind.example', {}, (err, address, family) => {
        if (err) reject(err);
        else resolve({ address, family });
      });
    });
    assert.deepEqual(single, { address: '93.184.216.34', family: 4 });

    const all = await new Promise((resolve, reject) => {
      lookup('rebind.example', { all: true }, (err, addresses) => {
        if (err) reject(err);
        else resolve(addresses);
      });
    });
    assert.deepEqual(all, [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
    ]);
  });

  it('refuses to pin a private, loopback, or metadata address', async () => {
    assert.throws(() => pinned.createPinnedLookup(['127.0.0.1']), /not a public IP/);
    assert.throws(() => pinned.createPinnedLookup(['169.254.169.254']), /not a public IP/);
    assert.throws(() => pinned.createPinnedLookup(['10.0.0.8']), /not a public IP/);
    assert.throws(() => pinned.createPinnedLookup(['::1']), /not a public IP/);
    await assert.rejects(
      () => pinned.fetchPinnedPublicUrl('https://example.com/', {
        addresses: ['127.0.0.1'],
        maxBytes: 1024,
      }),
      /not a public IP/,
    );
  });

  it('job ingestion and opportunity fetches pin validated addresses by default', () => {
    assert.match(read('server/_lib/jobIngestion.ts'), /fetchPinnedPublicUrl/);
    assert.match(read('server/_lib/jobIngestion.ts'), /addresses: dnsCheck\.addresses/);
    assert.match(read('server/_lib/opportunitySources.ts'), /fetchPinnedPublicUrl/);
    assert.match(read('server/_lib/opportunitySources.ts'), /validateJobUrlSyntax/);
    assert.match(read('server/_lib/opportunitySources.ts'), /redirect: 'manual'/);
    assert.match(read('server/_lib/opportunitySources.ts'), /OPPORTUNITY_FETCH_MAX_BYTES/);
    assert.doesNotMatch(read('server/_lib/opportunitySources.ts'), /await fetch\(/);
  });
});

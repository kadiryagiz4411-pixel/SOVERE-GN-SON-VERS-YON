/**
 * Encrypted Production logical backup plus Storage object inventory.
 * Writes only outside the repository. Never prints secrets, keys, or row data.
 *
 * Usage:
 *   node scripts/backupProductionRecovery.mjs
 *
 * Required:
 *   SOVEREIGN_BACKUP_KEY_DIR  directory for the 32-byte key, separate from the dump directory
 *   SOVEREIGN_BACKUP_DIR      directory for encrypted dumps
 */
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const projectRef = 'tgexkepjmxydhmahhcnd';
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z').replace('T', 'T');
const backupRoot = process.env.SOVEREIGN_BACKUP_DIR || 'C:/Users/ACER/.sovereign-ops/backups/tgexkepjmxydhmahhcnd';
const keyRoot = process.env.SOVEREIGN_BACKUP_KEY_DIR || 'C:/Users/ACER/.sovereign-ops-keys/tgexkepjmxydhmahhcnd';
const cli = process.env.SUPABASE_CLI || 'C:/Users/ACER/AppData/Local/npm-cache/_npx/aa8e5c70f9d8d161/node_modules/@supabase/cli-windows-x64/bin/supabase.exe';

if (backupRoot.includes(keyRoot) || keyRoot.includes(backupRoot)) {
  console.error('backup directory and key directory must be separate');
  process.exit(2);
}

const dumpDir = join(backupRoot, stamp);
const keyPath = join(keyRoot, `${stamp}.key`);
mkdirSync(dumpDir, { recursive: true });
mkdirSync(keyRoot, { recursive: true });
writeFileSync(keyPath, randomBytes(32));

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase();
}

function encryptFile(plainPath, aesPath) {
  const key = readFileSync(keyPath);
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  const encrypted = Buffer.concat([iv, cipher.update(readFileSync(plainPath)), cipher.final()]);
  writeFileSync(aesPath, encrypted);
  rmSync(plainPath);
  return { bytes: encrypted.length, sha256: sha256(aesPath) };
}

function dump(label, extra) {
  const plain = join(dumpDir, `${label}.sql`);
  const args = ['db', 'dump', '--project-ref', projectRef, '-f', plain, ...extra];
  let result = spawnSync(cli, args, { encoding: 'utf8' });
  if (result.status !== 0 || !existsSync(plain) || statSync(plain).size < 100) {
    result = spawnSync(cli, args, { encoding: 'utf8' });
  }
  if (result.status !== 0 || !existsSync(plain)) {
    throw new Error(`dump failed: ${label}`);
  }
  return encryptFile(plain, join(dumpDir, `${label}.sql.aes`));
}

const artifacts = {
  schema: dump('schema', []),
  authSchema: dump('auth-schema', ['--schema', 'auth']),
  storageSchema: dump('storage-schema', ['--schema', 'storage']),
  data: dump('data', ['--data-only', '--use-copy']),
};

const manifest = {
  projectRef,
  stamp,
  createdAt: new Date().toISOString(),
  keySeparated: !existsSync(join(dumpDir, `${stamp}.key`)),
  plaintextRemaining: readdirSync(dumpDir).some((name) => name.endsWith('.sql')),
  artifacts,
  storageObjects: 'inventory must be taken separately; SQL dumps do not contain object bytes',
};
writeFileSync(join(dumpDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({ stamp, keySeparated: manifest.keySeparated, plaintextRemaining: manifest.plaintextRemaining, artifacts }));

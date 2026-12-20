#!/usr/bin/env node
/**
 * Release gate for Paddle review: the public legal pages must not show "OWNER INPUT REQUIRED" placeholders.
 * Reads src/config/legal.ts as text (no TypeScript runtime needed) and lists every required field that is still empty.
 *   node scripts/checkLegalReadiness.mjs      exit 1 while any required field is empty
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REQUIRED_SELLER = ['legalName', 'businessAddress', 'supportPhone', 'contactEmail', 'supportEmail', 'legalEmail', 'privacyEmail'];
const REQUIRED_RETENTION = ['accountData', 'uploadedDocuments', 'applicationData', 'billingRecords'];

export function emptyLegalFields(source) {
  const block = (name) => new RegExp(`export const ${name} = \\{([\\s\\S]*?)\\} as const;`).exec(source)?.[1] ?? '';
  const value = (body, key) => new RegExp(`\\b${key}:\\s*(['"\`])([\\s\\S]*?)\\1`).exec(body)?.[2];
  const missing = [];
  const seller = block('SELLER_PROFILE');
  const retention = block('RETENTION_PROFILE');
  for (const k of REQUIRED_SELLER) if (!String(value(seller, k) ?? '').trim()) missing.push(`SELLER_PROFILE.${k}`);
  for (const k of REQUIRED_RETENTION) if (!String(value(retention, k) ?? '').trim()) missing.push(`RETENTION_PROFILE.${k}`);
  return missing;
}

function main() {
  const missing = emptyLegalFields(readFileSync(join(ROOT, 'src', 'config', 'legal.ts'), 'utf8'));
  if (!missing.length) {
    console.log('PASS  all required legal / seller fields are filled');
    return;
  }
  for (const m of missing) console.log(`FAIL  ${m} is empty - the public pages would show an OWNER INPUT REQUIRED placeholder`);
  console.log(`\n${missing.length} blocking field(s). Fill them in src/config/legal.ts with real, verifiable values.`);
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();

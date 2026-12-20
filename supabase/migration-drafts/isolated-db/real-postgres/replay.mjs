// Clean replay of ALL repo migrations (sorted, as the Supabase CLI does) in PGlite. No remote database.
import { newDb, migrationFiles } from './harness.mjs';
import fs from 'node:fs'; import path from 'node:path';
const REPO = process.env.SOV_REPO; const db = await newDb();
let ok = 0, bad = 0;
for (const f of migrationFiles()) {
  try { await db.exec(fs.readFileSync(path.join(REPO, 'supabase', 'migrations', f), 'utf8')); ok++; }
  catch (e) { bad++; console.log(`FAIL ${f}: ${String(e.message).slice(0, 140)}`); }
}
console.log(`replayed ${ok + bad} migrations: ${ok} ok, ${bad} failed`);

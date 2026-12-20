// Isolated in-memory check of the canceled-no-refill draft (no remote database).
import { newDb, applyAll } from './harness.mjs';
import path from 'node:path';
const REPO = process.env.SOV_REPO;
const d = (f) => path.join(REPO, 'supabase', 'migration-drafts', f);
const db = await newDb();
const applied = await applyAll(db, { extra: [d('20261220080000_lapsed_subscription_policy.sql'), d('20261220090000_ai_action_credit_ledger.sql'), d('20261220100000_b2b_rpc_caller_authorization.sql')] });
const last = applied.slice(-3);
console.log(last.map(r => `${r.file}: ${r.ok ? 'OK' : 'FAILED ' + r.error}`).join('\n'));
if (!last.every(r => r.ok)) process.exit(2);
const su = async (sql, p) => { await db.exec('RESET ROLE'); return db.query(sql, p); };
async function mk(status, limit, bal) {
  const id = crypto.randomUUID();
  await su(`INSERT INTO auth.users (id, aud, role, email, email_confirmed_at) VALUES ($1,'authenticated','authenticated',$2,now())`, [id, id + '@t.invalid']);
  await su(`UPDATE public.profiles SET subscription_status=$2, monthly_credit_limit=$3, remaining_credits=$4, credits_remaining=$4, credits_balance=$4, billing_period='monthly', credit_reset_date=now()-interval '1 day' WHERE user_id=$1`, [id, status, limit, bal]);
  return id;
}
let fail = 0;
const check = (n, c, x='') => { if (!c) fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + x); };
for (const [status, expected] of [['active', 500], ['canceled', 7], ['paused', 7]]) {
  const id = await mk(status, 500, 7);
  const r = await su(`SELECT public.reset_monthly_credits_if_due($1) AS v`, [id]);
  const row = (await su(`SELECT remaining_credits, credit_reset_date > now() AS moved FROM public.profiles WHERE user_id=$1`, [id])).rows[0];
  check(`${status}: balance after due reset`, r.rows[0].v === expected && row.remaining_credits === expected && row.moved, `got ${r.rows[0].v}`);
}
process.exit(fail ? 1 : 0);

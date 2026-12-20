# Integration log: `release/production-rc1`

Branch `release/production-rc1` starts from the Paddle worktree (full snapshot commit `04e22ff`) and merges the
main workspace branch `cursor/fix-loading-scroll-lock` (HEAD `154d7db`, merge base `39075e8`).
Nothing here was pushed, deployed or applied to any database.

## Backups (taken before any conflict was resolved)

- `..\_release-backups\2026-12-20-2130\` and `..\_release-backups\2026-12-20-2200-integration\` (both workspaces,
  uncommitted Paddle changes, `merge-sides\ours|theirs|theirs-dropped`).
- Git refs: `backup/main-unpushed-154d7db` (the two unpushed main commits `93727b0`, `154d7db`),
  `backup/paddle-base-6078d66`.

## Conflict decisions (Paddle side wins; main's capability is listed as preserved or deliberately superseded)

| File | Decision | Main's intent |
| --- | --- | --- |
| `server/_lib/billingFulfill.ts`, `paddle.ts`, `server/billing/webhook.ts` | Paddle | Version-guarded state, idempotency, `pending_pass_grants`. Superset of main. |
| `server/_lib/guestQuota.ts`, `rateLimit.ts` | Paddle | Signed guest cookie + `checkRateLimit`. Main's variants were earlier drafts of the same module. |
| `server/batch/evaluate.ts`, `server/generate-cv.ts`, `server/generate-followup.ts`, `server/proposal.ts`, `server/extension/parse-dom.ts` | Paddle | Main's per-route auth is replaced by the single gate `aiGate.ts` (reserve, model, settle/refund). |
| `src/lib/ai/evaluator.ts`, `src/App.tsx`, `src/pages/Dashboard.tsx` | Paddle | Extension handoff `useEffect` and evaluator changes already present. |
| `src/lib/billing/startCheckout.ts`, `src/lib/paddleClient.ts`, `CheckoutButton.tsx` | Paddle | Server-created transactions (`transactionId`); client never sends prices. |
| `public/extension/config.js`, `public/sovereign-extension.zip` | Paddle | 1.8.0 rewrite kept. One difference: the `user_metadata.email` fallback in `content.js` is not used (user-editable field). |
| `supabase/config.toml`, `functions/notify-new-user` | Paddle | Service-role bearer only; main's shared-secret alternative path not adopted. |
| `supabase/functions/generate-followup/index.ts` | Paddle | Main added a function-level `getUser()` check. Paddle closes the whole Edge function with 410 (`legacyDisabled.ts`), which is stricter; tested in `tests/edge-functions.test.mjs`. Nothing to port. |
| `package.json` | HEAD | Main's `vite-plugin-pwa ^0.2.1` downgrade rejected (`^1.1.0` kept). |
| `package-lock.json` | Paddle | Churn rejected. |
| `server/_lib/auth.ts` (new on main) | Dropped | Imported exports that do not exist in the Paddle modules; superseded by `authUser.ts` + `aiGate.ts`. Preserved in backup and on main's branch. |
| `vercel.json` | Both kept | Main's SPA fallback plus Paddle's apex redirect and security headers. |

## Repository hygiene done during the merge

- `supabase/.temp/` (Supabase CLI link state) untracked and ignored via `supabase/.gitignore`. The CLI link must never be committed: it is
  what makes a bare `supabase db push` ambiguous between Sandbox and Production.
- `supabase/migrations_deferred_paddle/` removed: every file was byte-identical to a file already in `supabase/migrations/` (copy in backup).
- Hand-run scripts (`appsumo_setup.sql`, `apply_subscriptions_table.sql`, `verify_agency_kb.sql`) moved from `supabase/migrations/` to
  `supabase/manual-sql/` (non-timestamped files are not valid CLI migrations).
- `supabase/migrations/20261028090000_appsumo_codes_replay_compat.sql` added (guarded `ADD COLUMN IF NOT EXISTS`, no data change) so a clean
  replay of `supabase/migrations` no longer fails at 20261029 / 20261030. Replay on PGlite: only `pg_net` (harness limitation) remains.
- `20261219*_sandbox_*.sql` headers now point to the release plan (comment-only).

## Security items and where they are covered

| Item | Fix | Tests |
| --- | --- | --- |
| Public candidate / share-link exposure | S11 `20261221000000_production_security_hardening.sql` + `shareLinks.ts`, `SharePortal.tsx`, `ProposalView.tsx` | `hardening-test.mjs` (37), `production-release.test.mjs` |
| Anonymous B2B / org RPC execution | S9 `20261220100000_b2b_rpc_caller_authorization.sql` | `b2b-attacks.mjs`, `bundle-test.mjs` |
| AppSumo redemption bypass | S2 `20261218080000` (client roles revoked); H1 held for owner decision | `bundle-test.mjs`, `billing-entitlements.test.mjs` |
| Guest purchase hijack | S10 `20261220120000` claim by confirmed email only | `paddle-state-test.mjs` (52) |
| BYOK billing bypass | `isUsableCustomApiKey` mirrors the model client; ineligible keys are stripped and charged | `ai-security.test.mjs` |
| Smart Match guest quota and Pro+ | `aiPolicy.smart_match`: guests 3/day/address, non-Pro+ accounts 3/day; Pro, Elite, Enterprise/B2B, owner and admin unlimited; lapsed/paused or unreadable entitlement counts as not Pro+ (`isProPlusEntitled` in `aiCredits.ts`, check in `aiGate.ts`) | `ai-security.test.mjs` "Smart Match: Pro+ authorization" |
| Profile role / admin protection | S1 column grants + S11 `zz_guard_profile_admin_columns` trigger | `hardening-test.mjs` |

Owner decision recorded here: "Pro+" is taken to mean Pro and above, matching the dashboard badge and the "Pro/Elite" comment. Standard and Free keep a
bounded daily trial instead of a hard block, because the panel promises a free trial. Change `nonProPlusDaily` to `{ limit: 0 }` for a hard block.

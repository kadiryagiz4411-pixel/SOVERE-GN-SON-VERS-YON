# Preview secret validation: record (no secret values)

Date: 2026-12-22. Scope: Vercel **Preview** only (Paddle Sandbox, Supabase Sandbox project `wnhbcljjbsmdjyyrhljd`).

The three Preview secrets cannot be read back from Vercel, so they were judged inside a Preview build with a one-off,
now removed, build step (no network call, no Paddle or Supabase request). It printed only names, PASS/FAIL and fixed codes.

| Variable | Result | Code |
| --- | --- | --- |
| `PADDLE_API_KEY` | PASS | `sandbox_key_accepted_by_sdk` (`pdl_sdbx_` prefix; the Paddle SDK client initialises for the sandbox) |
| `PADDLE_WEBHOOK_SECRET` | PASS | `notification_secret_format_ok` (present, clean, `pdl_ntfset_` prefix; format only, not matched to the destination) |
| `SUPABASE_SERVICE_ROLE_KEY` | PASS | `service_role_key_accepted_by_client` (service-role JWT for the Sandbox project, not expired, admin client initialises) |

Also verified for the same Preview: `PADDLE_ENV` = `VITE_PADDLE_ENV` = `sandbox`, `test_` client token, all nine price IDs valid and
active in the Paddle Sandbox catalog, `SUPABASE_URL` = `VITE_SUPABASE_URL` = the Sandbox project.

The diagnostic code (build step, helper module, tests) was removed in the same change that added this note. It was never on `main`.
Read-only Sandbox database checks used for the payment test live in `supabase/sandbox-check/`.

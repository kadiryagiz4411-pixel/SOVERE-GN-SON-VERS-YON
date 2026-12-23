# Project instructions for AI agents

Sovereign: React + Vite + TypeScript app, Vercel API routes in `server/`, Supabase edge functions in `supabase/functions`,
Paddle Billing, OpenAI as the only AI provider.

## Hard limits (unless the owner says otherwise in the conversation)

* Do not commit, push, switch branches, reset or stash. Do not deploy to Vercel Production.
* Do not run SQL, migrations or writes against the Production Supabase project (`tgexkepjmxydhmahhcnd`). Test SQL on a local
  isolated PostgreSQL only.
* Do not invent seller identity, address, tax or legal facts. Missing owner input stays marked `OWNER INPUT REQUIRED`
  (`src/config/legal.ts`). Do not make `npm run check:legal` pass with fake data.
* Never print or store secrets, tokens or personal data (CVs, candidate details).

## Paddle

Use the official Paddle CLI (`paddle`) for Paddle tasks, **Sandbox by default**, read-only by default, and follow
`.cursor/rules/paddle-workflow.mdc` and `docs/compliance/PADDLE_CLI_OPERATIONS.md`. Verify the environment before every
operation; never change Live products, prices, account settings or domain verification without the owner's explicit approval of
the exact change.

## B2B product

Document evidence analysis only: no scoring, ranking, shortlisting, recommendation or hiring decision about a person. Public
claims must match `src/config/b2bLimits.ts` and `docs/product/FEATURE_ENTITLEMENT_MATRIX.md`.

## Checks

`npm test`, `npm run typecheck`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint`, `npm run build` (then restore
`public/extension/config.js` and `public/sovereign-extension.zip` with `git checkout --`), `npm run check:legal`.

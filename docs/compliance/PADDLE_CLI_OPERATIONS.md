# Paddle CLI and API operations (how Cursor works with Paddle here)

Sources: https://developer.paddle.com/sdks/cli/ , https://developer.paddle.com/sdks/cli/scripting-and-agents/ ,
https://developer.paddle.com/get-started/quickstart/cli/ , https://developer.paddle.com/api-reference/products/update-product/
(read 2026-12-22). Cursor's standing rules for this are in `.cursor/rules/paddle-workflow.mdc` and `AGENTS.md`.

## 1. Installation status

| Item | Result |
|---|---|
| Already installed? | No (`paddle` was not on PATH) |
| Windows architecture | AMD64 |
| Official release | PaddleHQ/paddle-cli v0.4.0, asset `paddle_0.4.0_windows_amd64.zip` from the project's GitHub releases |
| Checksum | SHA-256 of the zip equals the line in the release's `checksums.txt` (`360cdff1...80c4`) |
| Installed to | `%LOCALAPPDATA%\Programs\paddle-cli\paddle.exe`, and that folder was added to the **user** PATH |
| `paddle --version` | **Blocked by Windows**: "Uygulama Denetimi ilkesi bu dosyayı engelledi" (Application Control policy blocked this file). `Get-AuthenticodeSignature` reports `NotSigned`; the machine's Smart App Control is in enforcement (`VerifiedAndReputablePolicyState = 1`) |
| `paddle help`, `paddle environment`, `paddle whoami`, login | Not run: they need the binary to start |

I did **not** turn Smart App Control off (it is a machine-wide protection and cannot be re-enabled without reinstalling Windows),
did not rename or re-sign the binary, and did not use an unofficial build. Options, for the owner to choose:

1. **Run the Linux build in WSL.** The official docs say the Linux version can run under WSL. No distribution is installed
   (`wsl -l -v` reports none); `wsl --install -d Ubuntu` is the owner's decision. Then use the install steps for Linux from the
   official page (download the release asset, verify `checksums.txt`; avoid piping the install script to a shell).
2. **Wait for or request a signed Windows build** from Paddle (the project is on GitHub: PaddleHQ/paddle-cli).
3. **Keep using the Paddle MCP servers in Cursor** (already configured) for read-only work, plus `scripts/paddleCatalog.mjs`.
4. Turn Smart App Control off yourself. Not recommended; stated for completeness only.

## 2. Authentication (when a CLI can run)

* Live: `paddle login --environment production` opens a browser for OAuth. OAuth gives the CLI the same read **and write**
  access as the Paddle user role, so it is **not** a good unattended credential. For agent work use an API key limited to read
  permissions (list products, prices, notification settings, verifications, checkout domains).
* Sandbox: OAuth is not available; use a Sandbox API key (`pdl_sdbx_...`): `paddle login --environment sandbox --api-key ...`
  typed **in your own terminal**, never in Cursor chat, never in a repository file. The CLI keeps the login in the system
  credential store by default (setting `PADDLE_NO_KEYCHAIN=1` would write it in plain text to `%USERPROFILE%\.config\paddle\config.yaml`;
  do not set it).
* Before any command: `paddle whoami` (account and environment) and look at the `→ sandbox` / `→ production` line the CLI
  prints after every command. Default to `paddle sandbox`.
* Currently connected through the MCP servers, not the CLI: Live is OAuth with read-only permissions; Sandbox is an API key
  with write permissions that this work did not use for writes.

## 3. Read-only command set (safe to run any time, after `paddle whoami` confirms the environment)

| Purpose | CLI | Equivalent API |
|---|---|---|
| Account and permissions | `paddle whoami --full` | `GET /` |
| Products | `paddle products list` / `paddle products get <pro_id>` | `GET /products`, `GET /products/{id}` |
| Prices | `paddle prices list --product-id <pro_id>` / `paddle prices get <pri_id>` | `GET /prices` |
| Notification destinations | `paddle notification-settings list` | `GET /notification-settings` |
| Domain and verification state | `paddle checkout-domains list`, `paddle verifications list` (confirm subcommand names with `paddle --help`) | `GET /checkout-domains`, `GET /verifications` |
| Compare with the repository | `node scripts/paddleCatalog.mjs reconcile --environment sandbox\|production` | GET only |
| Show what would change | `node scripts/paddleCatalog.mjs plan-descriptions --environment ...` | GET only |

`scripts/paddleCatalog.mjs` reads `PADDLE_API_KEY` from the environment of the shell you run it in (never from a file or an
argument), refuses a key whose prefix does not match `--environment`, never prints the key, and prints ids and outcomes only.

## 4. Writes (none were made)

* Only the `description` of one product can be changed by `apply-description`, and only after: the product id equals the id this
  repository maps to the plan in that environment, `--confirm` repeats it, `--expect-current-sha256` proves you read the current
  text, and, for Live, `PADDLE_ALLOW_LIVE_WRITE=OWNER_APPROVED_EXACT_TEXT` plus `--approved-text-sha256` of the approved text.
  Without `--apply` it is a dry run.
* Everything else (prices, subscriptions, customers, refunds, account and tax settings, notification settings, domains) has **no**
  write path in this repository and must not be done without the owner's explicit approval in that conversation.
* The CLI itself requires the Paddle id twice (`--confirm`) only for deletes and cancels; it does not stop a product update,
  which is why the rules above are enforced by the agent instructions and the script.
* Approval text to record in `PADDLE_LIVE_CATALOG_PROPOSED_UPDATES.md`: date, product ids, the hashes approved.

## 5. Website approval and account limits: what Paddle's tools can and cannot do

Verified from the API surface exposed to this work (132 methods listed by the Paddle MCP, which mirrors the public API) and the
CLI documentation:

| Action | Available through API / CLI? |
|---|---|
| Read the checkout domain and its status (`approved`, `rejected`, ...) | Yes (read) |
| Read verification objects and step statuses | Yes (read: `get`, `list` only) |
| Read the **reason** for a rejection | Not in the data read; step keys are redacted and no reason field was returned. Look in the Paddle dashboard / the e-mail Paddle sent |
| Submit or resubmit a domain for review, appeal a rejection, change a decision | **No.** The domain methods are `get`, `list`, `delete` and `verifyPaymentMethod` (Apple Pay), none of which re-opens a review |
| Complete or change a seller verification step | **No** (verifications are read-only) |
| Change the account legal name or display name | `account.patch` exists in the MCP tool list, but it is an account-setting change and was **not** used; whether it can change a verified legal name is not documented here. Treat the legal name as a Paddle support matter |
| Delete a checkout domain | Yes (`paddle checkout-domains delete`), destructive, **not** used and not recommended |

So the next step for the domain is **human and Paddle-side**: (1) settle the seller identity question in
`PADDLE_CATALOG_AUDIT.md` section 1; (2) make the public pages match the verified seller and add the postal address;
(3) the owner replies to Paddle's own rejection message or Seller Support through the dashboard, giving the corrected
information; (4) Paddle decides. Nothing was submitted, and approval is neither claimed nor predictable.

## 6. Reading the Live catalog through Cursor without the dashboard

Ask Cursor: "Use the Paddle workflow: reconcile Live against the repository". It will (read-only) confirm the environment,
read products and prices, run `reconcileCatalog`, and report differences by resource id. It will not write.

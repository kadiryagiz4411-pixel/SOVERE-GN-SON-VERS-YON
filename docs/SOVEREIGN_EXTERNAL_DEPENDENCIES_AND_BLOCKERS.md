# Sovereign external dependencies and blockers

Date: 2027-01-02  
Application release commit: `08166c0fd073f2bb77eb8dc861cb2ec37d9b890f`

These items could not be completed from this session without an external account, authorization, or unavailable local runtime. They are not marked production-verified.

## Blocked by external authorization or unavailable session

| Item | Why it is blocked | What the owner can do |
| --- | --- | --- |
| Signed-in Career Profile save and cross-device reload | No authorized signed-in browser session was used | Sign in, save preferences, reload, and confirm the same values on another device |
| Signed-in Opportunities search | `/opportunities` requires authentication | Sign in, search, save, dismiss, report, and reload |
| Live Upwork listing switching | No signed-in Upwork session was authorized | Follow the existing extension manual procedure on a real feed |
| Live LinkedIn / Fiverr pages | Same marketplace login restriction | Open a real listing and confirm the side panel identity |
| B2B organization evaluation | Requires an entitled organization account and stored CVs | Upload PDF, DOCX, TXT, scanned PDF, and mixed PDF files and confirm one evidence report per document |
| Paddle Sandbox checkout transaction | Catalog and sandbox domain were readable, but no transaction was created | Run an authorized sandbox checkout and confirm server-side entitlement |
| Paddle Live payment | A real payment is prohibited by this assignment | After owner-approved checkout, confirm webhook fulfillment without changing Live catalog settings |
| Apply Queue unique index | Production migration is not authorized for unattended apply | Review `supabase/migration-drafts/pending/20261229054000_apply_queue_canonical_url_unique.sql` and approve or reject it separately |

## Unavailable local or inspection tools

| Item | Result |
| --- | --- |
| Docker | Not running. `supabase db dump` could not read live RLS policy SQL. |
| Production RLS text | Not verified in this session. Table and column presence was verified earlier from read-only generated types. |
| Paddle CLI | Official Windows binary remains blocked by Application Control. Sandbox verification used the Paddle MCP in read-only mode. |

## Opportunity sources that remain unresolved
- LinkedIn guest HTML
- Fiverr public search HTML
- Remote.co HTML
- Indie Hackers HTML

These collectors were not expanded. A failed or blocked fetch is marked unavailable rather than filled with invented listings.

## Manual verification procedures

### Career Profile
1. Sign in on `https://sovereignapp.pro/profile`.
2. Enter target titles, industries, location, salary expectation, freelance specialties, education, and languages.
3. Save. Confirm the success message says the preferences are stored with the account.
4. Reload. Confirm the same values return.
5. Sign in on another browser and confirm the same values.

### Opportunities
1. Sign in and open `/opportunities`.
2. Search with a saved target title.
3. Confirm each card shows source, last-checked time, and an honest unknown/possibly-open status.
4. Save one listing, dismiss another, and report a third.
5. Reload and confirm dismissed/reported listings stay hidden.
6. Confirm a long result list paginates.

### B2B documents
1. Sign in with an entitled organization account.
2. Upload one text PDF, one DOCX, one TXT, one image-only PDF, one mixed PDF, and one password-protected PDF.
3. Confirm readable files produce evidence reports and unreadable files fail without using unrelated request text.
4. Confirm a scanned PDF uses OCR and shows extraction metadata.

### Extension
1. Install the packaged extension from `https://sovereignapp.pro/sovereign-extension.zip`.
2. Analyze a readable general page and a short irrelevant page.
3. On a signed-in Upwork feed, switch listing A to listing B and confirm the previous listing is not mixed in.

### Billing
1. Confirm `/api/billing/config-check` remains read-only.
2. Use Sandbox only if a sandbox checkout is explicitly authorized.
3. Do not charge a live card unless the owner separately authorizes that exact payment.

## Production function status
- Project: `tgexkepjmxydhmahhcnd`
- Function: `b2b-evaluate-cv`
- Status: ACTIVE, version 4
- Current production behavior: stored-document extraction, with OCR fallback to `/api/documents/extract`
- Live organization evaluation: not performed

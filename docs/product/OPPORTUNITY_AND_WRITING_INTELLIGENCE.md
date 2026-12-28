# Opportunity, writing, pipeline and B2B intelligence

This document describes the local implementation. Production was not migrated, deployed, or billed differently.

## Opportunity sources

| Source | Method | Search | Verification | Compensation | Limits |
|---|---|---|---|---|---|
| Upwork | Public RSS `upwork.com/ab/feed/jobs/rss` | Yes, keyword RSS | HTTP fetch of the feed; listing pages are not re-scraped in a loop | Parsed only when the feed text discloses an amount | Frequently blocked by Cloudflare. Blocked feeds are a source failure, not proof a job expired. |
| Freelancer | Public projects API | Yes | API response | Uses disclosed min/max when present | Public API can rate-limit. |
| LinkedIn | Guest job-search HTML | Best-effort | Guest cards only | Usually not disclosed | Guest access is fragile. Extension ingest remains the reliable LinkedIn path. |
| We Work Remotely | Public RSS | Yes, category RSS chosen from the user role family when possible | Feed fetch | Parsed from listing text when disclosed | Coverage is the public WWR categories, not the whole web. |
| Remote.co / Remotive / Remote OK | Public pages and public APIs | Yes | Fetch | Remotive salary field when present | HTML parsing can miss listings. |
| Indie Hackers | Public jobs page | Best-effort | Fetch | Parsed when disclosed | HTML structure can change. |
| Fiverr | Public search HTML plus Chrome extension ingest | Best-effort | Fetch / extension payload | Parsed when disclosed | Often blocked. Empty Fiverr results are not filled with invented gigs. |

No provider is claimed to cover the global job market. If a source is unavailable, Sovereign reports that and keeps last verified queue items with their scan timestamps.

Search no longer falls back to React / Next.js / Python when the user profile has no role or skills.

## Free visibility formula

Implemented in `src/lib/opportunityIntel.ts` and the identical server copy:

`baseLimit = min(3, max(2, ceil(N / 10) + 1))`  
`visibleLimit = min(N, baseLimit)`

Apply Queue live scans remain gated by the existing fail-closed entitlement (`decideApplyQueueScan`). That gate was not removed, because unpaid client scans previously could not enforce credits. The visibility formula is applied on `/api/opportunities` for signed-in accounts that do not have Apply Queue entitlement.

## Writing intelligence

Generation still uses one billed model call. After the draft returns, Sovereign runs a deterministic quality review, strips claims that are not in the supplied evidence, and returns quality notes. This is not an AI detector.

## Application pipeline

Statuses are user-managed. Opening the original listing does not mark an application as submitted. Follow-up dates and document snapshots are stored in the existing `notes` field until the unapplied migration is reviewed.

## B2B

The existing job-URL bulk CV workflow is unchanged as the ingestion path. Batch insights are counts of document reports. Candidates are not ranked or recommended.

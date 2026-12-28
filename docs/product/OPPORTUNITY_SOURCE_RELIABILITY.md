# Opportunity source reliability

This note describes the currently integrated opportunity sources. It is an engineering record, not a public coverage claim.

A successful feed or search fetch is **not** proof that each listing is still active. Sovereign currently marks feed results as `unknown` until a listing page is rechecked. A failed verification is not an expired job.

| Source | Access method | Auth | Search behaviour | Compensation | Limitations |
| --- | --- | --- | --- | --- | --- |
| Upwork | Public RSS `https://www.upwork.com/ab/feed/jobs/rss` | None | Keyword RSS, recency | Extracted from title/description when present | Frequently blocked or empty; circuit breaker after repeated failures |
| Freelancer | Public API `https://www.freelancer.com/api/projects/0.1/projects/active/` | None | Keyword query of active projects | Budget fields when the API returns them | Rate and availability depend on the public API |
| LinkedIn | Guest jobs endpoint `jobs-guest/jobs/api/seeMoreJobPostings/search` | None | Keyword search, last 24h filter | Rarely structured | Guest HTML/API can fail or omit listings; no login bypass |
| We Work Remotely | Public RSS category feeds | None | Feed fetch, then keyword relevance | Sometimes in listing text | Feed fetch is not per-listing verification |
| Remote.co | Public search page fetch | None | Keyword search page | Sometimes in listing text | HTML structure can change |
| Remotive | Public API `https://remotive.com/api/remote-jobs` | None | Keyword search | Salary field when provided | Coverage is Remotive's catalogue only |
| Remote OK | Public API if reachable from the collector | None | Keyword/filter after fetch | Salary when provided | Treated as unavailable when the fetch fails |
| Indie Hackers | Public jobs page fetch | None | Keyword query | Rare | Page structure can change |
| Fiverr | Search URL construction / limited public fetch | None | Keyword search | Gig pricing sometimes present | Often incomplete; not a full Fiverr catalogue |
| Browser extension | User-initiated page ingest | User session | Reads the page the user asked to analyse | Only if the page states it | Click-only; does not crawl in the background |

Sovereign does not claim complete internet coverage. Provider outages are reported as `SOURCE_UNAVAILABLE` or `PARTIAL_RESULTS`, not as zero demand.

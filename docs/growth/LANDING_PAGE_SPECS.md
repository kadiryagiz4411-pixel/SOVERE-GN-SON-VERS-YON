# High-intent landing page specifications

Prepared 2026-12-29. These are specifications, not new published pages.

Rule: publish a page only when it has unique useful content and a working feature. Do not create thin role or company duplicates, and do not stuff keywords.

## Already public, and what they actually do

| Intent | Existing URL | Working feature today | Publish decision |
| --- | --- | --- | --- |
| Free resume job matcher | `/fit-score` is a client-side overlap estimate. `/cv-job-match` is the new server-backed CV checker in this change set. | `/fit-score` works without an account. `/cv-job-match` is implemented locally and is not on production until deployment. | Keep both. Do not add a third matcher URL. |
| ATS resume checker | `/ats-resume-checker/:role` | These pages are role guides. They do not run a checker on the page. The call to action now points at `/cv-job-match`. | Do not add more role URLs. Consider later whether the existing set should stay indexed. |
| Upwork proposal analyzer | `/fit-score` and `/proposal-checker` | Same client-side comparison. `/proposal-checker` uses the `/fit-score` canonical. | Do not publish a separate analyzer page. |
| Job application tracker | `/crm` and `/pipeline` | Signed-in product routes, disallowed or not intended as public landing pages. | Do not publish a public tracker page until a public, working tracker exists. |
| CV optimization | `/cv-builder` | Guest CV builder with export limits. Elite analyzer is signed-in. | Do not publish a separate optimization landing page that claims a rewrite the public page does not perform. |

## Specification: free resume job matcher

- URL: `https://sovereignapp.pro/cv-job-match`
- Primary query: free CV to job match checker
- Must show: paste or upload of the visitor's own CV, job text or public URL, Supported / Partially supported / Not found / Unclear, CV excerpts only, advisory score, privacy note, link to signup or CV builder.
- Must not show: hiring probability, invented skills, other people's CVs, analytics payloads containing CV or job text.
- Title: Free CV to job match checker | Sovereign
- One page only. Do not clone it for each role.

## Specification: ATS resume checker

- Do not publish a new `/ats-resume-checker` hub until the hub itself runs the comparison.
- If a hub is published later, it should embed or link the working checker and explain that Sovereign does not see an employer's ATS.
- Existing role pages may stay as guides. Their button must open a working checker, which this change set does for the ATS role pages.

## Specification: Upwork proposal analyzer

- Canonical working page: `https://sovereignapp.pro/fit-score`
- Content must say the current free check is a document overlap estimate performed in the browser.
- Do not claim the proposal checker uses the CV evidence statuses. Those statuses belong to `/cv-job-match`.
- `/proposal-checker` should keep pointing at the same canonical page.

## Specification: job application tracker

- No public acquisition page yet.
- A future page may describe the signed-in tracker only after the public page can show the real fields: saved application, status, and follow-up, without sample customer data.
- Until then, link signed-in users to `/crm` from the product, not from a new SEO URL.

## Specification: CV optimization

- Public entry: `https://sovereignapp.pro/cv-builder`
- A future page may explain export, guest limits, and that suggestions must stay faithful to the user's own history.
- Do not publish company-plus-role resume pages beyond those already live. Many existing `/resume-for/` and `/best-resume-for/` URLs are template pages and should not be expanded.

## Technical SEO notes for the current site

- Sitemap should list working public tools, including `/cv-job-match` after this change is deployed.
- `robots.txt` already allows public pages and disallows private app paths.
- Canonical host is `https://sovereignapp.pro`.
- Structured data on the new checker is a free WebApplication offer. It does not claim ratings or reviews.
- Existing sitemap `lastmod` values of 2025-01-15 on role pages are stale. They were not rewritten in bulk.

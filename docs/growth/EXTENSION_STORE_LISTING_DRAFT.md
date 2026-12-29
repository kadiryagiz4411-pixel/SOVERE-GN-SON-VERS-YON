# Extension store listing drafts

Prepared 2026-12-29 from `public/extension/manifest.json` version 1.9.0 and `docs/security/EXTENSION_REVIEW_AND_TEST_PLAN.md`.

**Not submitted. Not approved. Not published.**

Chrome Web Store registration requires a one-time fee for a new publisher. The Chrome developer blog dated 2026-04-28 states that creating a new publisher requires a $5 registration fee. The registration help page says a one-time fee is required and does not itself state the amount. Confirm the amount on the dashboard before any payment. No payment was made.

Microsoft Edge Add-ons registration has no fee, according to Microsoft Learn: https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/create-dev-account

## Current package facts

- Name: Sovereign. Job and document helper
- Version: 1.9.0
- Manifest: MV3
- Permissions: `activeTab`, `scripting`, `sidePanel`, `storage`, `alarms`
- Host permissions: `https://*/*`, `http://*/*`, plus Indeed and Glassdoor match patterns
- Content scripts run on http and https pages. The review plan says the scripts stay inert until the user scans or inserts.
- The extension never auto-submits a form.
- Privacy policy: https://sovereignapp.pro/privacy
- Install guidance today: homepage `#extension` and the zip `/sovereign-extension.zip`. `/install` is the progressive web app install page, not the extension store listing.

## Chrome Web Store draft

Short description:
Read a job page you choose, compare it with your own CV, and open Sovereign. Forms are never submitted automatically.

Full description:
Sovereign is a career and freelance application management platform. This extension opens a side panel on the tab you are using. When you press scan, it reads that page so you can review the job text. Analysis and CV matching use your Sovereign account. You can upload your own CV. The extension fills a form only when you press the insert control, and it does not press the site's submit button.

The extension asks for access to websites because job pages are not limited to one site. Page text is sent to Sovereign only after you choose to analyze, match, or save.

This listing must not say the extension is approved, featured, or installed by a stated number of users.

## Edge Add-ons draft

Use the same name, description, permission disclosure, and privacy URL. Do not claim Edge certification before Microsoft approves the submission.

## Permission disclosure

- Side panel: shows the Sovereign panel beside the page.
- Storage: keeps the signed-in session and settings in the browser.
- Alarms: refreshes the plan about every two minutes while a session exists.
- Scripting and website access: reads the page you choose to scan, and inserts a draft only when you press insert.
- Active tab: supports an explicit action on the current tab.

Do not describe the extension as collecting nothing. Accurate wording: it reads the page when you press scan, on the tab you are using.

## Screenshots still required before submission

Capture these from a real browser after the unpacked extension is loaded. None of these store screenshots were produced or uploaded in this pass:

1. Side panel before scan.
2. Side panel after scanning a public job page, with no private candidate data.
3. Insert draft control, showing that the page submit button is untouched.
4. Signed-out state asking the user to sign in on sovereignapp.pro.

## Onboarding flow to publish with the listing

1. Install only after a store approval, or load the unpacked zip for a private test.
2. Open a job page.
3. Open the Sovereign side panel.
4. Sign in on https://sovereignapp.pro if asked.
5. Press scan, review the extracted text, then analyze or match.
6. Insert a draft only after reading it. Submit the application yourself.

## Blockers before any submission

- Owner authorization to create store accounts and, for Chrome, to pay the registration fee.
- Manual test plan in `docs/security/EXTENSION_REVIEW_AND_TEST_PLAN.md` completed in Chrome and Edge.
- Screenshots without personal data.
- Privacy policy URL live and matching the permission disclosure.
- Broad host permission justification written in the store form.

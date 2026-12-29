# Browser extension: permission review and manual test plan

Prepared 2026-12-22 from `public/extension/` and updated 2026-12-29 for manifest version 1.10.0. Required host access is limited to Sovereign. Other sites are optional and requested only when the user presses Read current page. Static content scripts run only on `sovereignapp.pro`, where session capture and hand-off need them. Page reads inject `extract.js` only after the user asks. After a successful read, the open side panel may check a lightweight content fingerprint so a same-URL job change invalidates the previous analysis. That check does not send page text. The static guarantees below are enforced by `tests/b2b-remediation.test.mjs`.

## 1. What the extension asks for

| Manifest entry | Value | Why it exists |
|---|---|---|
| `permissions` | `activeTab`, `scripting`, `sidePanel`, `storage`, `alarms` | side panel UI, injecting the scraper / auto-fill into the page the user is on, keeping the session and settings, a 2-minute plan refresh |
| `host_permissions` | `https://sovereignapp.pro/*`, `https://www.sovereignapp.pro/*` | session capture and the Sovereign API origin. Third-party job sites are not granted at install. |
| `optional_host_permissions` | `https://*/*`, `http://*/*` | requested only after the user presses Read current page, so the active job page can be read without a standing grant for every site. `activeTab` still covers a read started from the toolbar click on the current tab. |
| `content_scripts` | `config.js`, `content.js` on `https://sovereignapp.pro/*` and `https://www.sovereignapp.pro/*`, top frame, `document_idle` | session capture and the web-app hand-off. Job pages are not given a standing content script. |

Not requested (and asserted absent by the test): `cookies`, `history`, `webRequest`, `webNavigation`, `tabs`, `bookmarks`,
`downloads`, `clipboardRead`, `debugger`, `management`, `declarativeNetRequest`, `<all_urls>`.

## 2. What the code actually does (read, not assumed)

* `content.js` is injected on Sovereign pages for session capture and hand-off. On other sites the page is read only when the user asks, by injecting `extract.js`. `startViewportWatch` (scroll / mutation / intersection
  observers) is defined and never called; the init section says scans run only when the side panel sends `SCAN_ACTIVE_SCREEN`.
  The only entry points are `chrome.runtime.onMessage` types `SCRAPE_PAGE`, `RESCAN_PAGE`, `SCAN_ACTIVE_SCREEN`,
  `FLUSH_VIEWPORT`, `DETECT_PAGE_LANGUAGE`, `INJECT_PROPOSAL`. Those messages come from the side panel or the background
  worker after a user action.
* `content.js` makes no network request (`fetch`, `XMLHttpRequest`, `sendBeacon`, `WebSocket` are absent).
* The only recurring behavior on a page is `setInterval(captureSovereignSession, 15000)`, and it is inside a branch that
  runs only when `location.hostname` ends in `sovereignapp.pro`. On other sites there is no timer.
* The background worker's alarm (`sovereign-sync`, every 2 minutes) reads the stored Sovereign session token and calls the
  Sovereign API (`fetchMe`) to refresh the plan. It does not read any page.
* Network calls from the background go through `apiUrl()` to the Sovereign API; there is no hard-coded third-party endpoint.
* A scan result leaves the page only through the side panel and, if the user presses the button, to the Sovereign API
  (`/api/extension/*`) with the user's own session; the hand-off to the web app is a one-time read cleared after use.
* The background scrape asks the top frame only (`frameId: 0`). A result is shown only when its URL matches the active tab.
  Changing tab or page clears the previous extraction and analysis. Page text is sent to Sovereign only after the user
  presses Analyze, Match my CV, or Save.

## 3. What was not narrowed, and why

The broad host access is the part a reviewer will ask about. Two narrowings were considered:

1. **Remove the static `content_scripts` block** and inject on demand with `chrome.scripting.executeScript` when the user
   clicks. The background already has this fallback for auto-fill (`injectActiveTab`). Risk: `captureSovereignSession` and the
   web-app hand-off need `content.js` on `sovereignapp.pro` at load, so a second, narrow static entry
   (`https://sovereignapp.pro/*`, `https://www.sovereignapp.pro/*`) would still be needed, and every flow that currently
   assumes the scraper is already there (side panel "Scan Active Screen", auto-refresh of the viewport target) must be
   re-proved.
2. **Replace `host_permissions` with `optional_host_permissions`** requested at the first scan on a new site. `activeTab`
   alone is granted only by clicking the toolbar icon, not by pressing a button in the side panel, so scans started from the
   side panel would fail on sites the user has not granted. That is a user-visible change in behavior.

Narrowing (1) is in the manifest: content scripts run only on Sovereign, and a user-triggered read injects `extract.js` into the active top frame. Narrowing (2) is also in the manifest. Required host permissions cover only Sovereign. Other origins are optional and requested from the Read current page click, which is a user gesture. If the user declines, the read fails with a clear message and no earlier page is reused.

## 4. Public claims that must stay true

* The store listing and the manifest description say the extension "Never auto-submits". `autofill.js` only fills fields when
  the user presses the button; the test plan checks it.
* Accurate wording: the extension reads the page only when you press Read current page, and only on the tab you are using. After that read, the open side panel may compare a content fingerprint so a changed job is not shown with the previous analysis.

## 5. Manual browser test plan (to run before any permission change, and before each store submission)

Use a clean Chrome profile with the unpacked extension from `public/extension/` and the browser's network panel open
(DevTools, service worker and page).

Passive behavior (must produce **no** Sovereign network request and **no** message to the service worker):
1. Open five unrelated sites (news, a bank login page, a webmail inbox, a social feed, a CV on a job board). Scroll, type in a
   search box, navigate between pages for two minutes without touching the extension.
   Expect: no request to the Sovereign API from the page; the service worker log shows only the `sovereign-sync` alarm tick
   and only if a Sovereign session exists.
2. Sign out of Sovereign. Wait four minutes. Expect: the alarm does nothing (no token, no request).
3. Open `chrome://extensions` > service worker > Network. Expect: no request other than the plan refresh.

Explicit scan:
4. Open a job page, open the side panel, press "Read current page". Expect: the current URL and extracted text appear. Press
   "Analyze opportunity". Expect: one analysis request to the Sovereign API for that URL, and no result from a previous page.
5. Open a page with several CVs, press scan, send to the web app. Expect: the web app receives the hand-off once; a second
   read of the same hand-off returns nothing.
6. Press scan on a restricted page (`chrome://extensions`, the Web Store). Expect: a clear "cannot read this page" message, no crash.

Auto-fill:
7. Generate a proposal, press insert on a job application form. Expect: fields are filled, **nothing is submitted**; the page
   still waits for the user to press its own submit button.

Save and Apply Queue:
* Save Opportunity writes `applications` with status `saved` and reopens on `/pipeline`, matching the website Save action.
* Add to Apply Queue writes `apply_queue` with status `pending` and reopens on `/apply-queue`.
* Stored `job_description` is the sanitized opportunity text, not navigation, ads, related jobs, or CV contact lines.

Permissions after the narrowing:
8. Repeat 4 and 5 on a site that was never visited. Expect: a one-time permission prompt appears after Read current page, and the read then works. Declining the prompt shows an error and does not reuse an earlier page. If the active tab or URL changes while the prompt is open, Sovereign does not read the new page and asks the user to read again.
9. In `chrome://extensions` > Details > Site access, confirm required access is Sovereign only, and other sites appear only after the user grants them.
10. On a job board, analyze Job A, then select Job B without changing the URL or title. Expect: Job A analysis disappears immediately, and Job B can be read separately.

Record the Chrome version, the extension version, the result of each step and the HAR of step 3 in the release notes.

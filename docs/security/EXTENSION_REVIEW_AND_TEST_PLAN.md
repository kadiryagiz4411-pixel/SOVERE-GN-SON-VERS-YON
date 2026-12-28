# Browser extension: permission review and manual test plan

Prepared 2026-12-22 from `public/extension/` and updated 2026-12-29 for manifest version 1.9.0. **No permission was changed.** The reason is in
section 3: narrowing needs a real browser to prove the scan, auto-fill and side-panel flows still work, and that was not
available. The static guarantees below are enforced by `tests/b2b-remediation.test.mjs`.

## 1. What the extension asks for

| Manifest entry | Value | Why it exists |
|---|---|---|
| `permissions` | `activeTab`, `scripting`, `sidePanel`, `storage`, `alarms` | side panel UI, injecting the scraper / auto-fill into the page the user is on, keeping the session and settings, a 2-minute plan refresh |
| `host_permissions` | `https://*/*`, `http://*/*`, `*://*.indeed.com/*`, `*://*.glassdoor.com/*` | lets `chrome.scripting.executeScript` and `chrome.tabs.sendMessage` reach whatever site the user chooses to scan (Upwork, LinkedIn, Indeed, Glassdoor, any job or CV page) |
| `content_scripts` | `config.js`, `scraper.js`, `autofill.js`, `content.js` on every http(s) page, all frames, `document_idle` | makes the page scraper available without an injection round-trip |

Not requested (and asserted absent by the test): `cookies`, `history`, `webRequest`, `webNavigation`, `tabs`, `bookmarks`,
`downloads`, `clipboardRead`, `debugger`, `management`, `declarativeNetRequest`, `<all_urls>`.

## 2. What the code actually does (read, not assumed)

* `content.js` is injected everywhere but is inert on ordinary sites. `startViewportWatch` (scroll / mutation / intersection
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

Both change what happens when a customer scans a page. Without a browser to run the test plan below, shipping them would
risk breaking the extension for every customer, so they are left as a recommendation. If the owner approves, do (1) first;
it removes the code from every page the user is not scanning without losing any host access.

## 4. Public claims that must stay true

* The store listing and the manifest description say the extension "Never auto-submits". `autofill.js` only fills fields when
  the user presses the button; the test plan checks it.
* Do not describe the extension as collecting nothing until the narrowing in section 3 is done; accurate wording today:
  "reads the page only when you press Scan, and only on the tab you are using".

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

Permissions after a change (only if section 3 is implemented):
8. Repeat 4 and 5 on a site that was never visited. Expect: scan works from the side panel, or a one-time permission prompt
   appears and then works.
9. In `chrome://extensions` > Details > Site access, confirm the access level matches the new manifest.

Record the Chrome version, the extension version, the result of each step and the HAR of step 3 in the release notes.

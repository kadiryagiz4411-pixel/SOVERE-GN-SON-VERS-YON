# Sovereign integration matrix

Date: 2027-01-02  
Application release commit: `08166c0fd073f2bb77eb8dc861cb2ec37d9b890f`  
Production domain: `https://sovereignapp.pro`

This matrix traces the main workflows from UI to persistence after the production deploy of the application commit and B2B function version 4.

| Workflow | UI | Server / function | Persistence | Verification |
| --- | --- | --- | --- | --- |
| Career Profile save | `/profile` | Supabase `profiles` update under the signed-in user | Existing columns plus `career_roadmap.sovereignCareerPreferences` | Code and production chunk deployed. Signed-in save/reload unavailable. |
| Career Profile read | Profile, Opportunities, Apply Queue, CV Builder, Career change | `resolveCareerPreferences()` | Profile JSON first, then device cache | Device-only preferences are labeled until the profile is saved. |
| Roadmap generation | Dashboard Career Roadmap | Existing generate-roadmap path | `career_roadmap` merge | Saved preferences, activity, and alerts are preserved in code. |
| Opportunity search | `/opportunities` | `POST /api/opportunities` | No second opportunity database | Guest page redirects to `/auth`. Signed-in search unavailable. |
| Opportunity save | `/opportunities` Save | Existing Apply Queue insert | `apply_queue` | Duplicate URL detection is application-side. Unique index draft is not applied. |
| Dismiss / report / view | `/opportunities` | Profile update | `career_roadmap.sovereignOpportunityActivity` plus device cache | Failed account save keeps the device copy and shows an error. Signed-in reload unavailable. |
| Apply Queue to Pipeline | `/apply-queue`, `/pipeline` | Existing application identity helpers | `applications` | Opening a listing does not mark the application submitted. Signed-in transitions unavailable. |
| Outcome intelligence | `/pipeline` | Client-side metrics from loaded rows | User-recorded `applications.status` | Rates stay hidden below 5 submitted records. Signed-in Pipeline unavailable. |
| Follow-up reminders | `/pipeline`, `/profile` alerts | None | `applications.follow_up_at` and alert preferences | In-app only. No email is sent. |
| Career-change guidance | `/career-change` | None | Reads profile and preferences | Guest redirect verified. Signed-in use unavailable. |
| CV Builder scanned PDF | `/cv-builder` | Browser Tesseract with `/tessdata` | Local extracted text | Production guest OCR recovered the scanned fixture. |
| B2B evaluation | Agency upload UI | `b2b-evaluate-cv` version 4 reads stored file; OCR via `/api/documents/extract` | `organization-cvs` and `candidate_evaluations` | Function deployed. Live organization evaluation unavailable. |
| Billing | `/pricing` | `/api/billing/checkout`, webhook | Server entitlements | Config-check ready. No payment was started. |
| Extension generation | Side panel | Existing authenticated generation endpoints | Existing proposal/CV paths | Server credit and entitlement checks remain authoritative. Live marketplace session unavailable. |
| CRM board | `/crm` | None | Device-local board | Page states that Pipeline is the cross-session application record. |

## Shared identities
- User identity: Supabase auth user id
- Career Profile: `profiles` row for that user
- Opportunity identity: canonicalized listing URL helpers already in the app
- Application record: `applications`
- Queue record: `apply_queue`
- Proposal record: existing proposal / pipeline snapshot fields
- Entitlements and credits: server policy and `remaining_credits`
- Organization ownership: organization id on B2B rows and storage paths

## End-to-end chain
Career Profile → Opportunities → Matching → CV/Proposal generation → Apply Queue → Pipeline → Outcome Intelligence → later recommendations.

The chain is implemented in the deployed application. Signed-in persistence across the whole chain was not browser-tested because no authorized signed-in session was available.

## Remaining disconnected or limited stores
- `/crm` remains device-local and is labeled as such
- Local CV text remains in the browser and is not presented as a central CV archive
- Unresolved HTML collectors still exist and are not treated as verified sources
- Apply Queue unique index is not present in production

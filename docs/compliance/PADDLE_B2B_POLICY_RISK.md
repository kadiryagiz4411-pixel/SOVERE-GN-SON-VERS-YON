# Paddle policy risk: Agency candidate analysis

This note records a product risk. It is not a Paddle approval, and it is not legal advice.

Paddle’s published Acceptable Use Policy, last updated 13 April 2026, prohibits “Automated decision-making or categorization of people.” The published list does not name recruitment, CV screening, or bulk CV processing. Paddle also says the list is not exhaustive and that domain review checks Acceptable Use Policy compliance.

## What was restored locally

The local Agency / B2B product was returned to the last committed working implementation. That implementation lets an authorized organization:

- upload candidate CVs, including a queue of up to 2,000 files;
- produce a document evidence report for each CV against job requirements the customer wrote;
- search stored document reports;
- share read-only report links.

That restored product does not assign a candidate score, hire / no-hire label, percentile, or shortlist. It still classifies document text against requirements, for example as evidence found, partial evidence, or no evidence found. A reviewer can treat that classification as categorization of people even though the screens say the report is about the document.

## Scoring, ranking, and hiring labels

An earlier implementation scored candidates, ranked them, and stored hiring verdicts such as strong hire, hire, maybe, and no hire. Those features are automated scoring, classification, and ranking of people. Under the published Paddle wording, they are a high policy risk.

They were removed from the committed product before the later local shutdown. They were not rebuilt in this restoration. Do not describe Sovereign, the Agency plan, or any candidate score as Paddle-approved.

If those scoring or ranking features are restored later, they need a separate payment-provider review. A disclaimer does not make automated categorization permissible.

## What this restoration does not change

- Checkout stays closed until seller and domain approval are complete.
- Live Paddle products, prices, and account settings are unchanged.
- No data processing agreement, certification, or transfer mechanism is claimed by this note.

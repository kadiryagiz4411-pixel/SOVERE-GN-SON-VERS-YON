# Paddle compliance clarification (NOT SENT)

Status: draft for the owner. This text has not been sent to Paddle. It does not decide whether any feature is allowed.

Prepared 2026-12-26 from the application code and from Paddle’s public acceptable-use page, “Understanding Paddle’s Acceptable Use Policy (AUP): What Am I Not Allowed To Sell?”, last updated 13 April 2026:
https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle

That page lists, under content generation, “Automated decision-making or categorization of people”. It also lists, under advertising and marketing, “Advertising Services, including but not limited to job boards and open houses”. This draft asks Paddle how those lines apply. It does not treat either line as a completed Paddle decision about Sovereign.

Live catalog descriptions were re-read on 2026-12-26, read-only, environment `production`, account `slr_01m9vdpg0gtry0fnp5xxnpa6t1`. They are unchanged since 2026-12-18 and still differ from the product. Revision 10 descriptions are local proposals only.

## Text that can be sent to Paddle

Subject: Clarification request — Sovereign Enterprise / Agency document reports and job-seeker job-posting order

Hello,

I sell Sovereign, software at https://sovereignapp.pro. I am asking for a written reading of your Acceptable Use Policy before I rely on the product descriptions. I am not asking you to approve a domain in this message, and I am not asking you to change a price.

The current Live product descriptions are older than the product. I have prepared replacement descriptions. Those replacements have not been written to the Live catalog. The questions below are about the product as it works now.

1. Enterprise / Agency document reports

An organization can upload CV documents it is authorized to process, together with job requirements the organization writes. For each document the software writes an evidence report: what the document states, and where the extracted text mentions each requirement, with a source excerpt. If a requirement is not found in the extracted text, the report says “no mention found”. The product text says this is not a finding that the person lacks that skill.

The software does not score, rank, shortlist or recommend people, and it does not make a hiring decision. The organization decides what to do, outside the report.

The document list can be searched, sorted by date or name, and filtered by processing state (waiting, analyzing, report ready, analysis failed) and by whether a requirement is mentioned in the report (evidence found, partial evidence, no evidence found). Two reports can be shown side by side. These list tools do not assign a person score or a person rank.

Please tell me in writing whether you treat this document-report workflow, including those list filters, as “automated decision-making or categorization of people”, or as document search that stays outside that line. I am not treating either reading as already decided.

2. Job-seeker job-posting order

On the Elite plan, a job seeker can upload a file of job postings. The workspace compares those postings with the job seeker’s own profile and lists the postings by an advisory fit estimate. The job seeker then chooses which postings to write a proposal for. This orders job postings for that applicant. It does not rank people.

Please tell me in writing whether you treat that job-posting order as automated decision-making about people.

3. Public pages

The site also has public pages whose paths include wording such as getting hired at a named company. Those pages are job-seeker guidance pages. Please tell me in writing whether you treat any of those pages as a job board under the advertising line of the Acceptable Use Policy.

Please reply in writing. Until you do, I will not describe the product as approved under the Acceptable Use Policy.

Thank you.

## Facts kept separate from that request

* Current Live B2B description still says recruitment, ranking up to 3,000 resumes, fraud detection, and unlimited usage. That Live text is not the Revision 10 proposal.
* The application still orders Elite job postings by an advisory fit estimate and still filters Agency documents by processing state and evidence status.
* Internal keys still include `CV_FRAUD_ANALYZER`, `AI_FRAUD_DETECTOR`, and `PAST_HIRING_WIN`. The visible product text does not offer fraud detection or a hiring decision.
* A completed batch of 2,000 files was not re-run in this preparation. The 2,000 figure in the proposed description is an upload and queue limit.
* Production credit SQL was not queried.

Owner approval to send this clarification: **not given**.

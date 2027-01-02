export interface AcquisitionFaq {
  question: string;
  answer: string;
}

export interface AcquisitionPageContent {
  path: string;
  title: string;
  description: string;
  h1: string;
  intent: string;
  intro: string[];
  sections: { heading: string; body: string[] }[];
  exampleTitle: string;
  example: string[];
  limitations: string[];
  faqs: AcquisitionFaq[];
  links: { to: string; label: string }[];
  primaryCta: { to: string; label: string };
  secondaryCta?: { to: string; label: string };
  tool?: 'proposal' | 'upwork-proposal' | 'gig';
  disclaimer?: string;
}

const signup = { to: '/auth?mode=signup', label: 'Create a free account' };

export const ACQUISITION_PAGES: AcquisitionPageContent[] = [
  {
    path: '/freelance-jobs',
    title: 'Freelance job workflow for work you already found | Sovereign',
    description: 'Sovereign does not list freelance jobs. Use this page to review a brief you already have, check your draft, and track the application yourself.',
    h1: 'Turn a freelance brief you already found into a reviewed application',
    intent: 'Freelancers looking for a practical next step after they find a job, not a scraped job board.',
    intro: [
      'Sovereign is not a job marketplace and does not publish Upwork, Fiverr, or other platform listings. This page is for the moment after you have found a brief yourself and need to decide whether to reply, what the brief actually asks for, and how to keep track of the application.',
      'Paste only text you are allowed to use. The free tools on this site read that text. They do not log in to a freelance platform or collect listings in the background.',
    ],
    sections: [
      {
        heading: 'What to do with one brief',
        body: [
          'Read the brief and write down the deliverable, the constraints, and any question the client asked. If a requirement is unclear, the honest next step is to ask, not to guess.',
          'Compare your own CV or proposal with that brief. The match checker shows document overlap. It is not a hiring probability and not a ranking against other freelancers.',
          'If you write a proposal, run the proposal checker before you send it. The checker flags generic openings, missing points from the brief, and claims the draft does not support.',
        ],
      },
      {
        heading: 'Where Sovereign fits',
        body: [
          'After you sign in, Sovereign can keep an application record and an apply queue for opportunities you save. You still decide whether to apply and what to send.',
          'The browser extension can help on pages you open yourself. It does not crawl job boards or submit proposals for you.',
        ],
      },
    ],
    exampleTitle: 'Illustrative example',
    example: [
      'A freelancer finds a brief that asks for a Shopify product-page rewrite and a two-week delivery. They paste that brief and their own draft into the proposal checker.',
      'The checker notes that the draft never mentions Shopify or the two-week constraint. The freelancer adds a sentence about a real Shopify project they completed. The checker does not invent that project.',
    ],
    limitations: [
      'This page does not search freelance platforms or show live jobs.',
      'A document check cannot tell you whether a client will reply.',
      'You remain responsible for the accuracy of anything you send.',
    ],
    faqs: [
      {
        question: 'Does Sovereign show Upwork or Fiverr jobs?',
        answer: 'This page does not list live marketplace jobs. Signed-in Apply Queue and Opportunities can retrieve publicly available listings from configured sources. A retrieved listing is not proof that it is still open. Bring a brief you already have when you want a document check.',
      },
      {
        question: 'Can I use the free checkers without an account?',
        answer: 'Yes. The proposal checker, gig optimizer, CV match checker, and document match checker run on text you paste. An account is for saving work and tracking applications.',
      },
    ],
    links: [
      { to: '/freelance-job-application-guide', label: 'Freelance application guide' },
      { to: '/proposal-checker', label: 'Proposal checker' },
      { to: '/cv-job-match', label: 'CV to job match checker' },
      { to: '/freelance-application-tracker', label: 'Application tracker' },
    ],
    primaryCta: { to: '/proposal-checker', label: 'Check a proposal draft' },
    secondaryCta: signup,
  },
  {
    path: '/upwork-proposal-guide',
    title: 'How to review an Upwork proposal before you send it | Sovereign',
    description: 'A practical Upwork proposal guide: answer the brief, avoid a generic opening, and check your own draft. Sovereign is not affiliated with Upwork.',
    h1: 'Review an Upwork proposal against the job post you received',
    intent: 'Freelancers searching for how to write or check an Upwork proposal.',
    disclaimer: 'Sovereign is not affiliated with, endorsed by, or a partner of Upwork. Upwork is a trademark of its owner. Platform rules and proposal fields can change; follow the form Upwork shows you.',
    intro: [
      'Upwork’s own guidance tells freelancers to answer the client’s problem in the opening lines, respond to screening questions, and avoid a proposal that could have been sent to anyone. This guide turns that into a review you can do on a draft you wrote.',
      'Sovereign does not submit proposals, spend Connects, or read your Upwork account.',
    ],
    sections: [
      {
        heading: 'What a client can see first',
        body: [
          'On many Upwork job posts, the client sees only the first lines of the proposal in a list. Those lines should name the work in the post, not a general introduction.',
          'If the post includes screening questions, answer those questions in the fields provided. A polished letter does not replace an unanswered question.',
        ],
      },
      {
        heading: 'A review sequence',
        body: [
          'Paste the job post and your draft into the Upwork proposal checker. Look for a generic opening, stock phrases, and requirements from the post that the draft never mentions.',
          'Add evidence only from work you have actually done. If you do not have a matching example, say what you would need to confirm. Do not invent a client result.',
          'Keep the draft short enough to scan, then read it once as the client: does it show that you read this post?',
        ],
      },
    ],
    exampleTitle: 'Illustrative example',
    example: [
      'Draft opening: “I am excited to apply and I am a hardworking developer.”',
      'The post asks for a Node.js billing webhook and a short handover note. A stronger opening, written by the freelancer, might name that webhook and a real project they maintained. The example is illustrative, not a customer result.',
    ],
    limitations: [
      'This guide does not predict interviews, replies, or contract awards.',
      'It does not replace Upwork’s current proposal form, fees, or rules.',
      'Sovereign will not write qualifications you did not provide.',
    ],
    faqs: [
      {
        question: 'Should I paste the whole Upwork job post?',
        answer: 'Paste the parts you are allowed to use: the description and the questions. Do not paste another person’s private messages.',
      },
      {
        question: 'Does a higher overlap score mean I will get the job?',
        answer: 'No. Any match estimate on Sovereign is an advisory comparison of text. It is not a hiring probability.',
      },
    ],
    links: [
      { to: '/upwork-proposal-checker', label: 'Upwork proposal checker' },
      { to: '/proposal-checker', label: 'General proposal checker' },
      { to: '/freelance-jobs', label: 'Freelance workflow' },
    ],
    primaryCta: { to: '/upwork-proposal-checker', label: 'Check an Upwork draft' },
    secondaryCta: signup,
  },
  {
    path: '/upwork-proposal-checker',
    title: 'Upwork proposal checker for your own draft | Sovereign',
    description: 'Paste an Upwork job post and your proposal. Get a structured review of the opening, missing requirements, and unsupported claims. Not affiliated with Upwork.',
    h1: 'Check an Upwork proposal draft before you submit it',
    intent: 'Freelancers who want to inspect a specific Upwork proposal draft, not generate a fake one.',
    disclaimer: 'Sovereign is not affiliated with, endorsed by, or a partner of Upwork. The checker reads only the text you paste. It does not open Upwork or send a proposal.',
    intro: [
      'This checker is for a proposal you already drafted for an Upwork job. It looks at the opening, generic wording, requirements stated in the job text, whether the draft says what you will do, and absolute claims.',
      'The review runs in your browser. It does not use credits and does not invent experience.',
    ],
    sections: [
      {
        heading: 'What you get back',
        body: [
          'A list of issues, the phrases or missing points that triggered them, and concrete edits. If the opening is generic, the revised draft removes that opening and asks you to write the replacement.',
          'Copy the revised draft only after you have read the notes. Bracketed notes are instructions for you, not sentences to send unchanged.',
        ],
      },
    ],
    exampleTitle: 'Illustrative example',
    example: [
      'Job text: “Need a React dashboard and weekly progress notes.”',
      'Draft: “Dear hiring manager, I am a passionate team player with extensive experience.”',
      'The checker flags the greeting, the stock phrases, and the missing React and progress-note points. It does not add a React project the freelancer did not write.',
    ],
    limitations: [
      'A clean review is not a prediction that the client will reply.',
      'The checker cannot see attachments, portfolio links, or screening-question boxes unless you paste that text.',
    ],
    faqs: [
      {
        question: 'Is this the same as the document match checker?',
        answer: 'No. The match checker compares overlap between a brief and a draft. This checker reviews proposal quality: opening, specificity, missing points, and unsupported claims.',
      },
      {
        question: 'Does the checker send my proposal to analytics?',
        answer: 'No. Analytics events record only that a check started or finished. The proposal and job text stay out of those events.',
      },
    ],
    links: [
      { to: '/upwork-proposal-guide', label: 'Upwork proposal guide' },
      { to: '/fit-score', label: 'Document match checker' },
      { to: '/proposal-checker', label: 'General proposal checker' },
    ],
    primaryCta: { to: '#tool', label: 'Use the checker' },
    secondaryCta: signup,
    tool: 'upwork-proposal',
  },
  {
    path: '/proposal-checker',
    title: 'Freelance proposal checker for your own draft | Sovereign',
    description: 'Paste your proposal and, optionally, the job brief. See generic wording, missing requirements, weak openings, and unsupported claims. The checker does not invent qualifications.',
    h1: 'Check a freelance proposal before you send it',
    intent: 'Freelancers and applicants who want a quality review of a proposal or cover letter they wrote.',
    intro: [
      'Use this page when you already have a draft and want a structured review. Paste the proposal. Paste the job brief if you have one and are allowed to use it.',
      'The checker is free, runs in the browser, and does not spend credits. It will not add skills, clients, or results that are not in your text.',
    ],
    sections: [
      {
        heading: 'What the review covers',
        body: [
          'Weak opening, generic wording, requirements from the brief that the draft skips, unclear value, and unsupported claims such as guarantees.',
          'You can copy the revised draft. That draft only removes a generic opening when the rest of your text can stand without it. It does not write a new biography.',
        ],
      },
    ],
    exampleTitle: 'Illustrative example',
    example: [
      'A cover letter opens with “I hope this message finds you well” and never mentions the reporting deadline in the brief. The checker flags both. The applicant adds the deadline and a real example from their own work.',
    ],
    limitations: [
      'This is a writing review, not a client decision and not a hiring score.',
      'If you need an overlap estimate instead, use the document match checker.',
    ],
    faqs: [
      {
        question: 'Do I have to paste a job description?',
        answer: 'No. Without a brief, the checker still reviews the opening, generic wording, clarity, and unsupported claims. It will say that missing requirements were not checked.',
      },
      {
        question: 'Will this rewrite the proposal with AI?',
        answer: 'No. This free checker uses fixed rules on your text. AI proposal drafts inside a signed-in Sovereign account follow the existing credit rules.',
      },
    ],
    links: [
      { to: '/upwork-proposal-checker', label: 'Upwork proposal checker' },
      { to: '/fit-score', label: 'Document match checker' },
      { to: '/freelance-job-application-guide', label: 'Application guide' },
    ],
    primaryCta: { to: '#tool', label: 'Check a draft' },
    secondaryCta: signup,
    tool: 'proposal',
  },
  {
    path: '/fiverr-gig-optimizer',
    title: 'Fiverr gig title and description checker | Sovereign',
    description: 'Enter your own Fiverr gig title, description, category, and audience. Get clarity and specificity feedback. Not affiliated with Fiverr and not a ranking promise.',
    h1: 'Review a Fiverr gig title and description you wrote',
    intent: 'Sellers who want to inspect their own gig text for clarity, not a tool that promises Fiverr ranking.',
    disclaimer: 'Sovereign is not affiliated with, endorsed by, or a partner of Fiverr. Fiverr is a trademark of its owner. This tool does not predict ranking, impressions, sales, or conversion.',
    intro: [
      'Paste the gig title, description, category, and target audience. Add keywords only if you want the review to check whether those words appear in your text.',
      'The optimizer uses the words you entered. Suggested text does not add services, delivery times, or results you did not provide. Bracketed lines are prompts for you to complete.',
    ],
    sections: [
      {
        heading: 'What the review looks at',
        body: [
          'Title length against limits Fiverr has published in its help pages, whether the title names a specific service, whether your keywords and audience appear, and whether the description says what the buyer receives.',
          'Fiverr can change those limits. Confirm the current title and description limits in the gig editor before you publish.',
        ],
      },
    ],
    exampleTitle: 'Illustrative example',
    example: [
      'Title: “I will help with design.” Description: “I do good work and I am passionate.”',
      'The review flags the vague title and the missing offer details. A revised version keeps the seller’s words and asks them to state the actual service, audience, and delivery terms.',
    ],
    limitations: [
      'No ranking, sales, or impression result is promised or estimated.',
      'The tool does not open Fiverr, read competitor gigs, or edit a live listing.',
    ],
    faqs: [
      {
        question: 'Will a clearer gig rank higher?',
        answer: 'This tool cannot know that. It only comments on clarity, specificity, readability, and whether your own keywords appear in your text.',
      },
      {
        question: 'Can I paste someone else’s gig?',
        answer: 'Review gigs you own or are authorized to edit. Do not paste another seller’s private drafts.',
      },
    ],
    links: [
      { to: '/fiverr-gig-description-guide', label: 'Gig description guide' },
      { to: '/freelance-jobs', label: 'Freelance workflow' },
      { to: '/tools', label: 'All free tools' },
    ],
    primaryCta: { to: '#tool', label: 'Review a gig' },
    secondaryCta: signup,
    tool: 'gig',
  },
  {
    path: '/fiverr-gig-description-guide',
    title: 'How to write a clear Fiverr gig description | Sovereign',
    description: 'A Fiverr gig description guide covering the offer, buyer requirements, delivery, and revisions. Includes a free checker for text you wrote. Not affiliated with Fiverr.',
    h1: 'Write a Fiverr gig description a buyer can understand',
    intent: 'Sellers searching for how to write or improve a Fiverr gig description.',
    disclaimer: 'Sovereign is not affiliated with, endorsed by, or a partner of Fiverr. Follow Fiverr’s current gig rules, including its rules on contact details and off-platform payment.',
    intro: [
      'Fiverr’s help pages ask sellers to describe the service clearly, say what is included, and avoid repeating the same facts in every section. This guide is a checklist for a description you write yourself.',
      'When the draft is ready, run it through the gig optimizer. The optimizer will not publish the gig.',
    ],
    sections: [
      {
        heading: 'What the description should answer',
        body: [
          'What service the buyer is ordering, who it is for, what you need from them before you start, and what they receive.',
          'Delivery time and revisions, but only the terms you actually offer. If a package differs, say so in the place Fiverr provides for packages rather than contradicting yourself.',
          'What you do not offer, when that prevents a mismatched order.',
        ],
      },
      {
        heading: 'Title and description work together',
        body: [
          'The title should name the service. The description should not assume the buyer already read a long title. Keep both specific, and do not stuff keywords that the service does not match.',
        ],
      },
    ],
    exampleTitle: 'Illustrative example',
    example: [
      'Weak: “I will write amazing content for your brand.”',
      'Clearer, if true for that seller: “I will write two product descriptions for a Shopify store. You send the product facts and tone notes. Delivery is the timeframe stated in the package.”',
    ],
    limitations: [
      'This guide is not Fiverr’s official documentation.',
      'Clear writing does not guarantee orders.',
    ],
    faqs: [
      {
        question: 'Should the description repeat the title?',
        answer: 'Repeat the service in plain language, then add the details the title cannot hold: inclusions, requirements, and limits.',
      },
      {
        question: 'Where do I check the draft?',
        answer: 'Use the Fiverr gig optimizer on this site. It reviews text you paste and does not connect to your Fiverr account.',
      },
    ],
    links: [
      { to: '/fiverr-gig-optimizer', label: 'Fiverr gig optimizer' },
      { to: '/proposal-checker', label: 'Proposal checker' },
      { to: '/tools', label: 'All free tools' },
    ],
    primaryCta: { to: '/fiverr-gig-optimizer', label: 'Check a gig description' },
    secondaryCta: signup,
  },
  {
    path: '/freelance-application-tracker',
    title: 'Freelance application tracker for proposals you send | Sovereign',
    description: 'Track freelance applications you choose to pursue: saved opportunities, drafts, and follow-up. Sovereign does not apply on your behalf.',
    h1: 'Keep track of freelance applications after you decide to apply',
    intent: 'Freelancers looking for a way to track proposals and follow-ups, not an auto-apply bot.',
    intro: [
      'A tracker is useful after you have a brief, a draft, and a decision to apply. Sovereign’s signed-in application list and apply queue are for records you create. They do not submit proposals to a marketplace.',
      'This public page explains that workflow. The tracker itself requires an account, because the records belong to you.',
    ],
    sections: [
      {
        heading: 'What to record',
        body: [
          'The opportunity title, where you found it, the date you applied, the draft you sent, and the next follow-up date you chose.',
          'Status should describe what happened: saved, applied, waiting, interview, closed. Do not treat a status as a prediction.',
        ],
      },
      {
        heading: 'What the tracker does not do',
        body: [
          'It does not send follow-up messages for you, and it does not watch a platform page for replies.',
          'Saving an opportunity is separate from adding it to the apply queue. Save keeps a record. The queue is the list you intend to work through.',
        ],
      },
    ],
    exampleTitle: 'Illustrative example',
    example: [
      'A freelancer saves a brief on Monday, sends a proposal on Tuesday, and sets a follow-up for the following Monday. The tracker holds those dates. It does not contact the client.',
    ],
    limitations: [
      'The public page does not store applications. Sign in to keep records.',
      'Sovereign cannot see replies that stay inside another platform.',
    ],
    faqs: [
      {
        question: 'Do I need the tracker to use the free checkers?',
        answer: 'No. The checkers work without an account. The tracker is for applications you want to keep.',
      },
      {
        question: 'Does tracking an application send it?',
        answer: 'No. You send the proposal yourself on the platform or by the channel the client asked for.',
      },
    ],
    links: [
      { to: '/freelance-job-application-guide', label: 'Application guide' },
      { to: '/freelance-jobs', label: 'Freelance workflow' },
      { to: '/proposal-checker', label: 'Proposal checker' },
    ],
    primaryCta: signup,
    secondaryCta: { to: '/freelance-job-application-guide', label: 'Read the application guide' },
  },
  {
    path: '/freelance-job-application-guide',
    title: 'Freelance job application guide: brief, draft, and follow-up | Sovereign',
    description: 'A freelance application guide from reading the brief to reviewing the draft and tracking follow-up. Free tools are included. No automatic applications.',
    h1: 'Apply to a freelance job with a draft you have actually checked',
    intent: 'Freelancers looking for a step-by-step application process.',
    intro: [
      'A freelance application is a short sequence: understand the brief, decide if the work fits, write a specific reply, and record what you sent. Skipping the check is how generic proposals get sent.',
      'Use the free tools on this site for the reading and review steps. Use your own judgment for whether to apply.',
    ],
    sections: [
      {
        heading: 'The sequence',
        body: [
          'Read the brief and list the deliverable, constraints, and questions. If you cannot tell what done means, ask before you promise a date.',
          'Compare your CV with the brief if the client asked for one. The CV match checker marks requirements as supported, partly supported, not found, or unclear. Those labels describe the documents.',
          'Write the proposal in your own words. Check it for a generic opening and for requirements the draft skipped.',
          'Send it yourself. Then record the date and the follow-up you intend to make.',
        ],
      },
    ],
    exampleTitle: 'Illustrative example',
    example: [
      'The brief asks for a landing page and a list of questions. The freelancer answers the questions, checks the proposal, and saves a follow-up date. They do not send a second proposal unless the client asks.',
    ],
    limitations: [
      'Following this sequence does not guarantee a reply.',
      'Sovereign does not apply, bid, or message clients for you.',
    ],
    faqs: [
      {
        question: 'Should every brief get a proposal?',
        answer: 'No. If the brief asks for work you do not do, or for terms you will not accept, skip it. A checker cannot make a poor fit into a good one.',
      },
      {
        question: 'Where should I start if I only have a draft?',
        answer: 'Open the proposal checker, paste the draft, and add the brief if you have it.',
      },
    ],
    links: [
      { to: '/proposal-checker', label: 'Proposal checker' },
      { to: '/cv-job-match', label: 'CV to job match checker' },
      { to: '/freelance-application-tracker', label: 'Application tracker' },
      { to: '/upwork-proposal-guide', label: 'Upwork proposal guide' },
    ],
    primaryCta: { to: '/proposal-checker', label: 'Check your draft' },
    secondaryCta: signup,
  },
];

export function acquisitionPage(path: string): AcquisitionPageContent | undefined {
  return ACQUISITION_PAGES.find((page) => page.path === path);
}

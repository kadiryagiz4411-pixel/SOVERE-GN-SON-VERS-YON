/**
 * Local structured analysis for a page the user already asked to read.
 * Uses only extracted evidence. Does not call the network.
 */
(function (root) {
  function lines(text, max) {
    return String(text || '')
      .split(/\n|•|- /)
      .map((item) => item.replace(/\s+/g, ' ').trim())
      .filter((item) => item.length >= 8)
      .slice(0, max || 6);
  }

  function statusItem(label, value, status) {
    if (value) return `${label}: ${value} [${status || 'Explicitly stated'}]`;
    return `${label}: Not found in this listing [${status || 'Not found in this listing'}]`;
  }

  function analyzeScan(scan) {
    const type = String(scan?.pageType || '');
    const job = scan?.structuredJob || {};
    const cv = scan?.cvSections || {};
    if (!scan || scan.state === 'insufficient' || type === 'unsupported') {
      return {
        kind: 'none',
        heading: 'No analyzable content found.',
        sections: [{ title: 'What was missing', items: [scan?.stateLabel || 'No analyzable content found.'] }],
      };
    }
    if (type === 'general' || scan.state === 'general') {
      if (scan.state !== 'extracted') {
        return {
          kind: 'none',
          heading: 'No analyzable content found.',
          sections: [{ title: 'What was missing', items: [scan?.stateLabel || 'This general page does not have enough readable text to analyze.'] }],
        };
      }
      return {
        kind: 'general',
        heading: 'General page analyzed.',
        sections: [
          { title: 'Page', items: [scan.title || 'Title was not stated.', scan.url ? `Source: ${scan.url}` : 'Source URL was not captured.'] },
          { title: 'Content type', items: ['General webpage. This page was not classified as a job, freelance project, CV, or company profile.'] },
          { title: 'What the page says', items: lines(scan.description || scan.pageText, 6) },
          { title: 'Limits', items: ['Job, CV, and proposal actions stay off until a specific listing or CV is read.'] },
        ],
      };
    }
    if (scan.state === 'selection' || type === 'list') {
      return {
        kind: 'list',
        heading: 'Complete job description not found.',
        sections: [{ title: 'Next step', items: ['Select one opportunity. A list is not treated as a complete job description.'] }],
      };
    }
    if (type === 'cv') {
      const weak = [];
      if (!cv.summary) weak.push('Professional summary was not found.');
      if (!cv.experience) weak.push('Work experience was not found.');
      if (!cv.education) weak.push('Education was not found.');
      if (!cv.skills) weak.push('Skills were not found.');
      const vague = /\b(responsible for|helped with|various|many|etc)\b/i.test(scan.description || '')
        ? ['Some statements are vague or unsupported by a concrete result. Keep the original facts and make the contribution specific.']
        : ['No vague statement was flagged from the extracted text.'];
      return {
        kind: 'cv',
        heading: 'CV detected.',
        sections: [
          { title: 'Detected candidate information', items: [scan.title || 'Name was not stated as a heading.'] },
          { title: 'Experience', items: lines(cv.experience || scan.description, 5) },
          { title: 'Skills', items: lines(cv.skills, 6) },
          { title: 'Education and certifications', items: [...lines(cv.education, 3), ...lines(cv.certifications, 3)] },
          { title: 'Missing or weak sections', items: weak.length ? weak : ['The main CV sections were present.'] },
          { title: 'Improvement suggestions', items: vague },
        ],
      };
    }
    if (type === 'business') {
      const business = scan.business || {};
      return {
        kind: 'business',
        heading: 'Business page detected.',
        sections: [
          { title: 'Company', items: [business.name || scan.title || 'Company name was not stated.'] },
          { title: 'What the page says', items: lines(business.description || scan.description, 4) },
          { title: 'Limits', items: ['No job opportunity was found on this page, so job actions are not shown.'] },
        ],
      };
    }
    if (type === 'job' || type === 'freelance' || type === 'upwork') {
      const freelance = type === 'freelance' || type === 'upwork';
      const preview = scan.listingSource === 'feed-preview' || scan.state === 'incomplete' || scan.listingComplete === false;
      const skillTags = Array.isArray(scan.skillTags) ? scan.skillTags : (Array.isArray(job.skillTags) ? job.skillTags : []);
      const skillsSource = scan.skillsSource || job.skillsSource || 'none';
      const languages = Array.isArray(scan.languages) && scan.languages.length
        ? scan.languages
        : (Array.isArray(job.languages) ? job.languages : []);
      const workload = scan.workload || job.workload || '';
      const tasks = lines(scan.responsibilities || job.scope, 8);
      const missing = [];
      if (!scan.company) missing.push(statusItem('Client or company', '', 'Not found in this listing'));
      if (!scan.location) missing.push(statusItem('Client location', '', 'Not found in this listing'));
      if (!scan.budget) missing.push(statusItem('Budget or rate', '', 'Not found in this listing'));
      if (!tasks.length) missing.push(statusItem('Responsibilities', '', 'Not found in this listing'));
      if (!(scan.skills || []).length && !skillTags.length) missing.push(statusItem('Required skills', '', 'Not found in this listing'));
      if (!scan.qualifications && !job.qualifications) missing.push(statusItem('Qualifications', '', 'Not found in this listing'));

      const risks = [
        preview ? 'Only a feed preview was read. Open the full listing before writing a proposal.' : '',
        scan.budget ? '' : 'Budget or rate is unclear — confirm payment structure before proposing.',
        languages.length ? '' : 'Language expectations may be incomplete if not stated in the selected listing.',
        'Do not invent qualifications that are not already on your CV.',
      ].filter(Boolean);

      const skillItems = [];
      if ((scan.skills || []).length) {
        skillItems.push(...scan.skills.map((skill) => (
          skillsSource === 'skill-tags'
            ? `${skill} [Partially stated · skill tag]`
            : `${skill} [Explicitly stated]`
        )));
      }
      if (skillsSource === 'description' && skillTags.length) {
        skillItems.push(...skillTags
          .filter((tag) => !(scan.skills || []).some((skill) => String(skill).toLowerCase() === String(tag).toLowerCase()))
          .map((tag) => `${tag} [Partially stated · skill tag]`));
      }
      if (!skillItems.length && skillTags.length) {
        skillItems.push(...skillTags.map((tag) => `${tag} [Partially stated · skill tag]`));
      }

      const sections = [
        {
          title: 'Selected listing',
          items: [
            scan.title || 'Title was not stated.',
            preview ? 'Source: feed preview [Partially stated]' : `Source: ${scan.listingSource || 'detail'} [Explicitly stated]`,
            freelance ? 'Opportunity type: freelance project [Explicitly stated]' : 'Opportunity type: job [Explicitly stated]',
            scan.selectedListing?.id ? `Listing id: ${scan.selectedListing.id}` : '',
          ].filter(Boolean),
        },
        {
          title: 'Opportunity overview',
          items: [
            statusItem('Title', scan.title, 'Explicitly stated'),
            statusItem('Client', scan.company),
            statusItem('Location', scan.location),
            statusItem('Compensation', scan.budget),
            statusItem('Workload / timeline', workload || scan.employmentType || job.employmentType),
            job.workArrangement ? statusItem('Work arrangement', job.workArrangement, 'Explicitly stated') : statusItem('Work arrangement', ''),
          ],
        },
        {
          title: 'What the client is asking for',
          items: lines(scan.description, 5).length
            ? lines(scan.description, 5).map((item) => `${item} [Explicitly stated]`)
            : ['Not found in this listing [Not found in this listing]'],
        },
        {
          title: 'Tasks and responsibilities',
          items: tasks.length
            ? tasks.map((item) => `${item} [Explicitly stated]`)
            : ['Not found in this listing [Not found in this listing]'],
        },
        {
          title: 'Required skills',
          items: skillItems.length ? skillItems : ['Not found in this listing [Not found in this listing]'],
        },
        {
          title: 'Preferred skills',
          items: lines(job.preferred, 4).length
            ? lines(job.preferred, 4).map((item) => `${item} [Explicitly stated]`)
            : ['Not found in this listing [Not found in this listing]'],
        },
        {
          title: 'Deliverables',
          items: lines(job.scope, 5).length && /deliverable|feedback|report|bug/i.test(job.scope || scan.description || '')
            ? lines(job.scope, 5).map((item) => `${item} [Partially stated]`)
            : ['Not found in this listing [Not found in this listing]'],
        },
        {
          title: 'Language requirements',
          items: languages.length
            ? languages.map((item) => `${item} [Explicitly stated]`)
            : ['Not found in this listing [Not found in this listing]'],
        },
        {
          title: 'Missing or unclear information',
          items: missing.length ? missing : ['The main opportunity fields present in this listing were captured.'],
        },
        {
          title: 'Risks and questions to clarify',
          items: risks,
        },
        {
          title: 'Recommended application approach',
          items: preview
            ? [
              'Open the full listing or detail panel.',
              'Read the page again so Sovereign isolates the complete description.',
              'Generate a proposal only after the full listing is available and your CV is loaded.',
            ]
            : [
              'Mirror only requirements that appear in this listing.',
              'Use only experience already present on your CV; mark gaps instead of inventing skills.',
              languages.length
                ? `Address the stated language need (${languages.join(', ')}) only if your CV supports it.`
                : 'Confirm language expectations if they matter for delivery.',
            ],
        },
      ];

      return {
        kind: freelance ? 'freelance' : 'job',
        heading: preview
          ? `Feed preview: ${scan.title || 'selected listing'}`
          : (freelance ? `Freelance opportunity: ${scan.title || 'selected listing'}` : `Job opportunity: ${scan.title || 'selected listing'}`),
        sections,
      };
    }
    return {
      kind: 'other',
      heading: 'No analyzable content found.',
      sections: [{ title: 'What was found', items: ['The page had text, but not a job, freelance project, CV, or company profile.'] }],
    };
  }

  const api = { analyzeScan };
  root.SovereignAnalysis = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

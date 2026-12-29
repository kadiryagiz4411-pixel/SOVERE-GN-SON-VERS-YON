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

  function missing(label, value) {
    return value ? '' : `${label} was not stated on the page.`;
  }

  function analyzeScan(scan) {
    const type = String(scan?.pageType || '');
    const job = scan?.structuredJob || {};
    const cv = scan?.cvSections || {};
    if (!scan || scan.state === 'insufficient' || scan.state === 'general' || type === 'unsupported') {
      return {
        kind: 'none',
        heading: 'No analyzable content found.',
        sections: [{ title: 'What was missing', items: [scan?.stateLabel || 'No analyzable content found.'] }],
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
      const concerns = [
        missing('Company or client', scan.company),
        missing('Location', scan.location),
        missing('Compensation', scan.budget),
        missing('Responsibilities', scan.responsibilities),
        missing('Requirements', scan.qualifications),
      ].filter(Boolean);
      const freelance = type === 'freelance' || type === 'upwork';
      const priorities = (scan.skills || []).slice(0, 4);
      const sections = [
        { title: 'Opportunity', items: [
          scan.title || 'Title was not stated.',
          scan.company ? `Company or client: ${scan.company}` : 'Company or client was not stated.',
          freelance ? 'Opportunity type: freelance project' : 'Opportunity type: job',
          scan.location ? `Location: ${scan.location}` : 'Location was not stated.',
          job.workArrangement ? `Work arrangement: ${job.workArrangement}` : '',
          scan.budget ? `Compensation: ${scan.budget}` : 'Compensation was not stated.',
          scan.employmentType ? `Employment type: ${scan.employmentType}` : '',
        ].filter(Boolean) },
        { title: 'Responsibilities', items: lines(scan.responsibilities || job.scope, 6) },
        { title: 'Required skills and requirements', items: (scan.skills || []).length ? scan.skills : lines(scan.qualifications, 6) },
        { title: 'Preferred skills', items: lines(job.preferred, 4) },
        { title: 'Application instructions', items: lines(job.application || job.questions, 4) },
        { title: 'What the employer appears to prioritize', items: priorities.length
          ? priorities.map((skill) => `The posting asks for ${skill}.`)
          : lines(scan.qualifications, 3) },
        { title: 'Missing information', items: concerns.length ? concerns : ['The main opportunity fields were present.'] },
        { title: 'What to emphasize', items: priorities.length
          ? priorities.map((skill) => `Emphasize documented experience with ${skill} only if your CV already shows it.`)
          : ['Emphasize only experience that is already on your CV and matches the stated requirements.'] },
      ];
      if (freelance) {
        sections.splice(2, 0, { title: 'Project scope and deliverables', items: lines(job.scope || scan.responsibilities, 5) });
        sections.push({ title: 'Questions worth clarifying', items: [
          scan.budget ? '' : 'What is the budget or rate?',
          job.scope ? '' : 'What deliverables are required?',
          'Which requirements are mandatory before a proposal is reviewed?',
        ].filter(Boolean) });
      }
      return {
        kind: freelance ? 'freelance' : 'job',
        heading: freelance ? 'Freelance opportunity detected.' : 'Job opportunity detected.',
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

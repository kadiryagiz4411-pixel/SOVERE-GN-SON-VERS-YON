/**
 * Active-page extraction for the Sovereign extension.
 * Runs only after a user asks to read the current tab.
 * No chrome APIs, no network, no stored previous page.
 */
(function (root) {
  const MAX_TEXT = 20000;
  const MAX_SECTION = 4000;

  function clean(value, max) {
    return String(value || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim()
      .slice(0, max || MAX_TEXT);
  }

  function hashText(text) {
    const source = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 8000);
    let hash = 2166136261;
    for (let i = 0; i < source.length; i += 1) {
      hash ^= source.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
  }

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
  }

  function isRestrictedUrl(url) {
    const href = String(url || '');
    return /^(chrome|edge|about|chrome-extension|moz-extension|devtools|view-source):/i.test(href)
      || /chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons/i.test(href);
  }

  function looksLikeChrome(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    const role = String(el.getAttribute('role') || '').toLowerCase();
    if (tag === 'NAV' || tag === 'FOOTER' || role === 'navigation' || role === 'contentinfo' || role === 'banner') return true;
    if (el.matches?.('[data-ad], .ad, .advertisement, .ads, [hidden], [aria-hidden="true"]')) return true;
    if (tag === 'ASIDE' || role === 'complementary') return !el.closest?.('main, [role="main"], article');
    if (tag === 'HEADER') return Boolean(el.querySelector('nav, [role="navigation"]')) || !el.closest?.('main, [role="main"], article');
    return false;
  }

  function visibleText(node) {
    if (!node) return '';
    const clone = node.cloneNode(true);
    clone.querySelectorAll('script, style, noscript, svg, iframe, nav, footer, header, aside, [role="navigation"], [role="complementary"], [role="contentinfo"], [role="banner"], [data-ad], .ad, .advertisement, .ads, [hidden], [aria-hidden="true"]').forEach((el) => {
      if (el === clone) return;
      if (looksLikeChrome(el) || /^(SCRIPT|STYLE|NOSCRIPT|SVG|IFRAME|NAV|FOOTER)$/.test(el.tagName) || el.matches?.('[data-ad], .ad, .advertisement, .ads, [hidden], [aria-hidden="true"]')) {
        el.remove();
      }
    });
    return clean(clone.innerText || clone.textContent || '', MAX_TEXT);
  }

  function previewText(doc) {
    const chunks = [];
    const preview = doc.querySelector('pre, [data-cv-preview], .resume-preview, .cv-preview, [data-document-preview]');
    if (preview) chunks.push(clean(preview.innerText || preview.textContent || '', MAX_TEXT));
    for (const frame of Array.from(doc.querySelectorAll('iframe'))) {
      try {
        const inner = frame.contentDocument;
        if (!inner?.body) continue;
        const text = visibleText(inner.body);
        if (text.length >= 80) chunks.push(text);
      } catch {
        // Cross-origin previews stay unreadable.
      }
    }
    return clean(chunks.join('\n\n'), MAX_TEXT);
  }

  function jsonLdItems(doc) {
    const found = [];
    for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
      try {
        const parsed = JSON.parse(script.textContent || 'null');
        const items = Array.isArray(parsed) ? parsed : (parsed && parsed['@graph'] ? parsed['@graph'] : [parsed]);
        for (const item of items) if (item && typeof item === 'object') found.push(item);
      } catch { /* ignore invalid structured data */ }
    }
    return found;
  }

  function jsonLdJob(doc) {
    for (const item of jsonLdItems(doc)) {
      const type = String(item?.['@type'] || '');
      if (!/JobPosting/i.test(type)) continue;
      const org = item.hiringOrganization;
      return {
        title: clean(item.title, 180),
        company: clean(typeof org === 'string' ? org : org?.name, 120),
        location: clean(item.jobLocation?.address?.addressLocality || item.jobLocation?.name || item.jobLocationType, 120),
        employmentType: clean(Array.isArray(item.employmentType) ? item.employmentType.join(', ') : item.employmentType, 80),
        description: clean(String(item.description || '').replace(/<[^>]+>/g, ' '), MAX_TEXT),
        budget: clean(item.baseSalary?.value?.value || item.baseSalary?.value || '', 80),
      };
    }
    return null;
  }

  function jsonLdOrganization(doc) {
    for (const item of jsonLdItems(doc)) {
      const type = String(item?.['@type'] || '');
      if (!/Organization|Corporation|LocalBusiness/i.test(type)) continue;
      return {
        name: clean(item.name, 160),
        description: clean(String(item.description || '').replace(/<[^>]+>/g, ' '), 1200),
      };
    }
    return null;
  }

  function inFlow(el, allowPanel) {
    if (!el || el.nodeType !== 1) return false;
    const style = root.getComputedStyle ? root.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    const position = style?.position || '';
    if (!allowPanel && (position === 'fixed' || position === 'sticky')) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 40 && rect.height > 20;
  }

  function adapterSelectors(host) {
    if (/(^|\.)upwork\.com$/.test(host)) {
      return ['[data-test="job-description"]', '[data-test="Description"]', '.job-description', 'section.air3-card-sections'];
    }
    if (/(^|\.)linkedin\.com$/.test(host)) {
      return ['.jobs-description', '.jobs-search__job-details', '#job-details', '.jobs-details'];
    }
    if (/(^|\.)indeed\.com$/.test(host)) {
      return ['#jobDescriptionText', '.jobsearch-JobComponent', '[data-testid="jobsearch-JobComponent"]'];
    }
    if (/(^|\.)glassdoor\./.test(host)) {
      return ['[data-test="jobDescriptionContent"]', '.jobDescriptionContent', '#JobDescriptionContainer'];
    }
    return [];
  }

  function detailSelectors(host) {
    return [
      ...adapterSelectors(host),
      '[data-test="JobDetails"]',
      '[data-test="job-details"]',
      '.jobs-search__job-details',
      '.jobsearch-JobComponent',
      '.jobs-details',
      '#job-details',
      '[data-test="jobDescriptionText"]',
      '#jobDescriptionText',
      '[aria-selected="true"] article',
      '[data-selected="true"]',
    ];
  }

  function pickRoot(doc) {
    const host = hostOf(String(doc.location?.href || ''));
    const detail = Array.from(doc.querySelectorAll(detailSelectors(host).join(',')))
      .find((el) => inFlow(el, true) && visibleText(el).length >= 80);
    if (detail) return detail;

    const candidates = Array.from(doc.querySelectorAll('main, [role="main"], article'))
      .filter((el) => inFlow(el, false))
      .map((el) => ({ el, text: visibleText(el) }))
      .filter((item) => item.text.length >= 80)
      .sort((a, b) => b.text.length - a.text.length);
    if (candidates.length) return candidates[0].el;
    return doc.body;
  }

  function labeled(text, labels) {
    const match = String(text || '').match(new RegExp(`(?:${labels})\\s*:\\s*([^\\n]{2,160})`, 'i'));
    return match ? clean(match[1], 160) : '';
  }

  function headingLevel(el) {
    if (!el) return 9;
    if (/^H[1-4]$/.test(el.tagName)) return Number(el.tagName.slice(1));
    if (el.getAttribute?.('role') === 'heading') return Number(el.getAttribute('aria-level') || 2);
    return 9;
  }

  function headingSections(node) {
    const sections = [];
    if (!node?.querySelectorAll) return sections;
    const headings = Array.from(node.querySelectorAll('h1, h2, h3, h4, [role="heading"]'));
    for (const heading of headings) {
      const label = clean(heading.innerText || heading.textContent || '', 120);
      if (!label) continue;
      const level = headingLevel(heading);
      const parts = [];
      let cursor = heading.nextElementSibling;
      while (cursor) {
        if (headingLevel(cursor) <= level) break;
        const nestedHeading = cursor.querySelector?.('h1, h2, h3, h4, [role="heading"]');
        if (nestedHeading && headingLevel(nestedHeading) <= level && cursor.contains(nestedHeading) && headingLevel(cursor) === 9) {
          const before = [];
          for (const child of Array.from(cursor.children)) {
            if (headingLevel(child) <= level || child.querySelector?.('h1, h2, h3, h4, [role="heading"]')) break;
            const text = visibleText(child);
            if (text) before.push(text);
          }
          if (before.length) parts.push(before.join('\n'));
          break;
        }
        const text = visibleText(cursor);
        if (text) parts.push(text);
        cursor = cursor.nextElementSibling;
      }
      if (!parts.length && heading.parentElement && heading.parentElement !== node) {
        const parentText = visibleText(heading.parentElement);
        if (parentText.startsWith(label)) parts.push(parentText.slice(label.length).trim());
      }
      sections.push({ label, text: clean(parts.join('\n'), MAX_SECTION) });
    }
    return sections;
  }

  function sectionByLabel(sections, text, labels) {
    const pattern = new RegExp(`^(?:${labels})$`, 'i');
    const found = sections.find((item) => pattern.test(item.label) && item.text.length >= 8);
    if (found) return found.text;
    const match = String(text || '').match(new RegExp(`(?:^|\\n)\\s*(?:${labels})\\s*:?\\s*\\n([\\s\\S]{12,${MAX_SECTION}}?)(?=\\n\\s*(?:responsibilities|requirements|qualifications|preferred|skills|benefits|education|experience)\\b|$)`, 'i'));
    return match ? clean(match[1], MAX_SECTION) : '';
  }

  function evidenceCount(sample, patterns) {
    return patterns.reduce((count, pattern) => count + (pattern.test(sample) ? 1 : 0), 0);
  }

  function sectionEvidence(text, labels) {
    const source = String(text || '');
    return new RegExp(`(?:^|\\n)\\s*(?:${labels})\\b`, 'i').test(source)
      || new RegExp(`(?:${labels})\\s*:`, 'i').test(source);
  }

  function isolateOpportunityText(text) {
    const stop = /^(people also viewed|similar jobs|recommended jobs|jobs you may like|related jobs|more jobs like this)$/i;
    const chrome = /^(sign in|log in|login|register|create account|cookie settings|accept all|accept cookies|privacy policy|terms of use|advertisement|sponsored|menu|home)$/i;
    const cv = /^(curriculum vitae|resume|professional summary|work experience|employment history)$/i;
    const kept = [];
    let sawJobSection = false;
    for (const raw of String(text || '').split('\n')) {
      const line = raw.replace(/[ \t]+/g, ' ').trim();
      if (!line) {
        if (kept.length && kept[kept.length - 1] !== '') kept.push('');
        continue;
      }
      if (stop.test(line)) break;
      if (sawJobSection && cv.test(line)) break;
      if (chrome.test(line) || /^(advertisement|sponsored)\b/i.test(line)) continue;
      if (/^(email|phone|mobile|home address)\s*:\s*\S+/i.test(line) && !/apply|application/i.test(line)) continue;
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(line)) continue;
      if (/responsibilities|requirements|qualifications|job description|about the role|project description|scope of work/i.test(line)) sawJobSection = true;
      kept.push(line);
    }
    return clean(kept.join('\n'), MAX_TEXT);
  }

  function skillTokens(source) {
    return String(source || '')
      .split(/\n|,|\/|•|\u2022|\band\b/i)
      .map((item) => clean(item.replace(/\.$/, '').replace(/\b(are|is)\s+required\b.*$/i, '').replace(/\brequired\b.*$/i, '').replace(/\b(are|is)$/i, ''), 40))
      .filter((item) => item.length >= 2 && item.length <= 40 && !/^(and|or|the|for|with|this|role|experience)$/i.test(item) && !/\b(experience|required|years)\b/i.test(item))
      .filter((item, index, all) => all.findIndex((other) => other.toLowerCase() === item.toLowerCase()) === index)
      .slice(0, 16);
  }

  function skillList(text, sections) {
    const labeledSkills = labeled(text, 'required skills|skills|technologies|tech stack');
    const sectionSkills = sectionByLabel(sections || [], text, 'skills|required skills|technologies|technical skills|tech stack');
    const requirements = sectionByLabel(sections || [], text, 'qualifications|requirements|must have|what you.?ll need|client requirements');
    const source = labeledSkills || sectionSkills || requirements;
    if (!source) return [];
    return skillTokens(source).filter((item) => item.split(/\s+/).length <= 4);
  }

  function sectionTitle(title) {
    return /^(responsibilities|requirements|qualifications|preferred qualifications|skills|education|experience|about|overview|job description|project description|deliverables|benefits)$/i.test(String(title || '').trim());
  }

  function collectOpportunities(doc) {
    const cards = Array.from(doc.querySelectorAll('article, [data-job-id], .job-card, [data-test="job-tile"], li'))
      .filter((el) => inFlow(el, true));
    const found = [];
    for (const card of cards) {
      const titleNode = card.querySelector('[data-test="job-title"], h1, h2, h3');
      const title = clean(titleNode?.innerText || '', 160);
      const text = visibleText(card);
      if (!title || sectionTitle(title) || text.length < 24) continue;
      const marked = card.matches('[data-job-id], .job-card, [data-test="job-tile"]');
      const listing = /(?:^|\n)\s*(?:company|client|employer|salary|budget|location)\s*:/i.test(text) || /\bapply\b/i.test(text);
      if (!marked && !listing) continue;
      if (found.some((item) => item.title === title)) continue;
      const link = card.querySelector('a[href]');
      found.push({
        id: clean(card.getAttribute('data-job-id') || title, 80),
        title,
        company: labeled(text, 'company|client|employer'),
        excerpt: clean(text, 280),
        url: link ? String(link.href || '') : '',
        complete: /responsib|requirement|qualification|scope of work|deliverable/i.test(text) && text.length >= 180,
      });
      if (found.length >= 12) break;
    }
    return found;
  }

  function classify(url, title, text, extras) {
    const href = String(url || '').toLowerCase();
    const host = hostOf(url);
    const sample = `${title}\n${text}`.toLowerCase();
    const opportunities = extras?.opportunities || [];
    if (isRestrictedUrl(url)) return { pageType: 'unsupported', kind: 'job', discarded: true, reason: 'restricted', status: 'No analyzable content found.' };
    if (/(^|\.)sovereignapp\.pro$/.test(host)) {
      return { pageType: 'sovereign', kind: 'job', discarded: false, reason: '', status: '' };
    }
    if (String(text || '').replace(/\s+/g, ' ').trim().length < 80) {
      return { pageType: 'unsupported', kind: 'job', discarded: true, reason: 'insufficient', status: 'No analyzable content found.' };
    }

    const cvHits = evidenceCount(sample, [/work experience/, /professional experience/, /curriculum vitae/, /professional summary/, /\beducation\b/, /\bcertifications?\b/]);
    const jobSections = [
      sectionEvidence(text, 'responsibilities|what you.?ll do|the role'),
      sectionEvidence(text, 'qualifications|requirements|must have|what you.?ll need'),
      sectionEvidence(sample, 'how to apply|application instructions') || /submit your application|apply for this (?:role|job|position)/i.test(sample),
      /full[- ]time|part[- ]time|employment type|job type/i.test(sample),
      sectionEvidence(sample, 'job description|about the role|about this role') || /job posting/i.test(sample),
    ].filter(Boolean).length;
    const freelanceSections = [
      sectionEvidence(text, 'project description|scope of work|deliverables'),
      sectionEvidence(sample, 'client requirements|required skills') || /looking for/i.test(sample),
      /proposal|cover letter|\bbid\b/i.test(sample),
      /fixed[- ]price|hourly rate|project budget/i.test(sample) || sectionEvidence(sample, 'budget'),
      /freelance|contract project/i.test(sample),
    ].filter(Boolean).length;
    const businessHits = evidenceCount(sample, [/about (?:us|the company)/, /our mission/, /what we do/, /headquarters/, /founded/, /our (?:product|platform|customers)/]);
    const completeOpportunity = (jobSections >= 2 || freelanceSections >= 2) && String(text || '').length >= 120;
    const listOnly = opportunities.length >= 2 && !completeOpportunity;

    if (listOnly) {
      return {
        pageType: 'list',
        kind: 'list',
        discarded: false,
        reason: 'list',
        status: 'Complete job description not found. Select one opportunity.',
      };
    }
    if ((/\/(resume|cv)(\/|$)/.test(href) || cvHits >= 3) && cvHits > jobSections && cvHits >= 3) {
      return { pageType: 'cv', kind: 'cv', discarded: false, reason: '', status: '' };
    }
    if (cvHits >= 2 && jobSections < 2 && freelanceSections < 2 && /professional summary|work experience|curriculum vitae/i.test(sample)) {
      return { pageType: 'cv', kind: 'cv', discarded: false, reason: '', status: '' };
    }
    if (freelanceSections >= 2 && (jobSections >= 1 || /(^|\.)(upwork|freelancer|fiverr|peopleperhour|guru)\./.test(host) || /freelance|fixed[- ]price|hourly rate/.test(sample))) {
      const pageType = /(^|\.)upwork\.com$/.test(host) ? 'upwork' : 'freelance';
      return { pageType, kind: 'job', discarded: false, reason: '', status: '' };
    }
    if (jobSections >= 2) {
      return { pageType: 'job', kind: 'job', discarded: false, reason: '', status: '' };
    }
    if (jobSections === 1 && String(text || '').length >= 180) {
      return {
        pageType: 'job',
        kind: 'job',
        discarded: false,
        reason: 'incomplete',
        status: 'Complete job description not found.',
      };
    }
    if (businessHits >= 2 && jobSections === 0 && freelanceSections === 0) {
      return { pageType: 'business', kind: 'business', discarded: false, reason: '', status: '' };
    }
    if (String(text || '').replace(/\s+/g, ' ').trim().length >= 80) {
      return { pageType: 'general', kind: 'other', discarded: false, reason: '', status: 'No analyzable content found.' };
    }
    return { pageType: 'unsupported', kind: 'job', discarded: true, reason: 'insufficient', status: 'No analyzable content found.' };
  }

  function fingerprintPage(doc) {
    const pageUrl = String(doc.location?.href || '');
    const rootNode = pickRoot(doc);
    const heading = clean(rootNode?.querySelector?.('h1')?.innerText || doc.querySelector('h1')?.innerText || '', 180);
    const selected = clean(
      doc.querySelector('[aria-selected="true"], [aria-current="true"], [data-selected="true"]')?.innerText || '',
      180,
    );
    const text = visibleText(rootNode).slice(0, 2500);
    return {
      pageUrl,
      pageTitle: clean(doc.title, 180),
      hash: hashText(`${pageUrl}|${heading}|${selected}|${text}`),
      extractedAt: Date.now(),
    };
  }

  function workArrangement(text) {
    const sample = String(text || '');
    if (/\bhybrid\b/i.test(sample)) return 'Hybrid';
    if (/\bremote\b/i.test(sample)) return 'Remote';
    if (/\bon[- ]site\b|\bin office\b/i.test(sample)) return 'On-site';
    return '';
  }

  function extractPage(doc) {
    const pageUrl = String(doc.location?.href || '');
    const pageTitle = clean(doc.title, 180);
    const host = hostOf(pageUrl);
    if (isRestrictedUrl(pageUrl)) {
      return result({ pageUrl, pageTitle, host, discarded: true, discardReason: 'restricted', pageType: 'unsupported', status: 'No analyzable content found.' });
    }

    const structured = jsonLdJob(doc);
    const organization = jsonLdOrganization(doc);
    const rootNode = pickRoot(doc);
    const sections = headingSections(rootNode);
    const rootText = visibleText(rootNode);
    const bodyText = visibleText(doc.body);
    const preview = previewText(doc);
    const description = isolateOpportunityText(
      (structured?.description && structured.description.length >= 80 ? structured.description : '')
        || (preview.length >= 80 && preview.length > rootText.length ? preview : '')
        || (rootText.length >= 80 ? rootText : bodyText),
    );
    const heading = rootNode?.querySelector?.('h1') || doc.querySelector('h1');
    const title = clean(
      structured?.title
        || heading?.innerText
        || doc.querySelector('meta[property="og:title"]')?.getAttribute('content')
        || pageTitle.split('|')[0],
      180,
    );
    const opportunities = collectOpportunities(doc);
    const company = structured?.company || labeled(description, 'company|client|organization|employer') || organization?.name || '';
    const location = structured?.location || labeled(description, 'location|based in');
    const budget = structured?.budget || labeled(description, 'salary|budget|compensation|pay|rate');
    const employmentType = structured?.employmentType || labeled(description, 'employment type|job type')
      || ((description.match(/\b(full[- ]time|part[- ]time|contract|freelance|temporary|internship)\b/i) || [])[1] || '');
    const skills = skillList(description, sections);
    const classified = classify(pageUrl, title, description, { opportunities });
    const hash = fingerprintPage(doc).hash;
    const responsibilities = sectionByLabel(sections, description, 'responsibilities|what you.?ll do|the role');
    const qualifications = sectionByLabel(sections, description, 'qualifications|requirements|must have|what you.?ll need');
    const preferred = sectionByLabel(sections, description, 'preferred qualifications|nice to have|preferred');
    const application = sectionByLabel(sections, description, 'how to apply|application instructions|application');
    const scope = sectionByLabel(sections, description, 'project description|scope of work|deliverables');

    return result({
      pageUrl,
      pageTitle: title || pageTitle,
      host,
      jobTitle: title,
      jobDescription: description,
      pageText: description,
      requiredSkills: skills,
      budget,
      clientHistory: company,
      pageType: classified.pageType,
      kind: classified.kind,
      discarded: classified.discarded,
      discardReason: classified.reason,
      status: classified.status,
      needsSelection: classified.pageType === 'list',
      opportunities,
      structuredJob: {
        title,
        company,
        location,
        salary: budget,
        budget,
        description,
        skills,
        employmentType,
        workArrangement: workArrangement(`${location}\n${description}`),
        responsibilities,
        qualifications,
        preferred,
        application,
        scope,
        experience: labeled(description, 'experience'),
        questions: sectionByLabel(sections, description, 'application questions|screening questions'),
      },
      cvSections: {
        summary: sectionByLabel(sections, description, 'professional summary|summary|profile'),
        experience: sectionByLabel(sections, description, 'work experience|professional experience|experience'),
        education: sectionByLabel(sections, description, 'education'),
        skills: sectionByLabel(sections, description, 'skills|technical skills'),
        certifications: sectionByLabel(sections, description, 'certifications|certificates'),
        projects: sectionByLabel(sections, description, 'projects'),
      },
      business: {
        name: organization?.name || company || title,
        description: organization?.description || sectionByLabel(sections, description, 'about us|about the company|what we do') || '',
      },
      hash,
      extractedAt: Date.now(),
    });
  }

  function result(fields) {
    return {
      pageText: '',
      pageTitle: '',
      pageUrl: '',
      jobTitle: '',
      jobDescription: '',
      requiredSkills: [],
      budget: '',
      clientHistory: '',
      structuredJob: { title: '', description: '', skills: [], budget: '', clientInfo: '' },
      isolated: true,
      host: '',
      kind: 'job',
      contentType: fields.pageType === 'cv'
        ? 'PROFILE_CV'
        : (['job', 'freelance', 'upwork'].includes(fields.pageType) ? 'JOB_POSTING' : ''),
      discarded: false,
      discardReason: '',
      pageType: 'general',
      hash: '',
      signature: '',
      extractedAt: Date.now(),
      opportunities: [],
      needsSelection: false,
      status: '',
      ...fields,
      signature: fields.hash || '',
    };
  }

  async function revealLoadedContent(doc) {
    const view = doc.defaultView;
    if (!view || typeof view.scrollTo !== 'function') return;
    const startX = view.scrollX || 0;
    const startY = view.scrollY || 0;
    const height = Math.max(doc.body?.scrollHeight || 0, doc.documentElement?.scrollHeight || 0);
    const step = Math.max(360, view.innerHeight || 640);
    for (let offset = 0; offset < height && offset < 12000; offset += step) {
      view.scrollTo(0, offset);
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    view.scrollTo(startX, startY);
  }

  async function readActivePage() {
    await revealLoadedContent(document);
    const started = fingerprintPage(document);
    let latest = extractPage(document);
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const text = String(latest.jobDescription || latest.pageText || '');
      const ready = latest.needsSelection || (!latest.discarded && text.length >= 80);
      if (ready) break;
      if (latest.discardReason === 'restricted') return latest;
      await new Promise((resolve) => setTimeout(resolve, 450));
      latest = extractPage(document);
    }
    const finished = fingerprintPage(document);
    if (started.pageUrl && finished.pageUrl && started.pageUrl !== finished.pageUrl) {
      latest = extractPage(document);
    }
    if (finished.hash && latest.hash && finished.hash !== latest.hash) {
      latest = extractPage(document);
      latest.changedDuringRead = true;
    }
    return latest;
  }

  function fieldsFromText(text) {
    const description = isolateOpportunityText(text);
    const lines = description.split('\n').map((line) => line.trim()).filter(Boolean);
    const sections = [];
    let current = null;
    for (const line of lines) {
      if (/^(responsibilities|requirements|qualifications|preferred qualifications|skills|how to apply|application instructions|job description|project description|scope of work|deliverables|what you.?ll do|what you.?ll need)$/i.test(line)) {
        current = { label: line, text: '' };
        sections.push(current);
        continue;
      }
      if (current) current.text = clean(`${current.text}\n${line}`, MAX_SECTION);
    }
    const title = lines[0] && lines[0].length <= 80 && !/^(company|client|location|salary|budget)\s*:/i.test(lines[0]) ? lines[0] : '';
    return {
      title,
      company: labeled(description, 'company|client|organization|employer'),
      location: labeled(description, 'location|based in'),
      budget: labeled(description, 'salary|budget|compensation|pay|rate'),
      employmentType: labeled(description, 'employment type|job type') || ((description.match(/\b(full[- ]time|part[- ]time|contract|freelance|temporary|internship)\b/i) || [])[1] || ''),
      skills: skillList(description, sections),
      responsibilities: sectionByLabel(sections, description, 'responsibilities|what you.?ll do|the role'),
      qualifications: sectionByLabel(sections, description, 'qualifications|requirements|must have|what you.?ll need'),
      preferred: sectionByLabel(sections, description, 'preferred qualifications|nice to have|preferred'),
      application: sectionByLabel(sections, description, 'how to apply|application instructions|application'),
      scope: sectionByLabel(sections, description, 'project description|scope of work|deliverables'),
      workArrangement: workArrangement(description),
      description,
    };
  }

  const api = { extractPage, readActivePage, fingerprintPage, hashText, classify, isRestrictedUrl, isolateOpportunityText, fieldsFromText };
  root.SovereignExtract = api;
  root.sovereignReadActivePage = readActivePage;
  root.sovereignFingerprintPage = () => fingerprintPage(document);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

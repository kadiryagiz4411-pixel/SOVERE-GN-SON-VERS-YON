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
      '[role="dialog"] [data-test="job-title"]',
      '[role="dialog"]',
      '[data-test="slider"]',
      '.air3-slider-job-details',
    ];
  }

  function isListingCard(el) {
    return Boolean(el?.matches?.('[data-test="job-tile"], [data-test="JobTile"], article[data-ev-sublocation="job_tile"], article.job-tile, [data-job-id], .job-card'));
  }

  function isTruncatedPreview(text) {
    const body = String(text || '').trim();
    return /(?:^|\n)\s*(?:more|see more|read more)\s*$/i.test(body)
      || /(?:\.\.\.|…)\s*$/.test(body);
  }

  function jobIdFromUrl(url) {
    const href = String(url || '');
    const tilde = href.match(/~([0-9a-z]{6,})/i);
    if (tilde) return tilde[1].toLowerCase();
    const path = href.match(/\/jobs\/([^/?#]+)/i);
    return path ? decodeURIComponent(path[1]).replace(/^~/, '').toLowerCase() : '';
  }

  function listingKey(listing) {
    return clean(listing?.id || listing?.url || listing?.title || '', 120).toLowerCase();
  }

  function installListingTracker(doc) {
    const view = doc?.defaultView;
    if (!view || view.__sovereignListingTrackerInstalled) return;
    view.__sovereignListingTrackerInstalled = true;
    view.__sovereignActiveListing = view.__sovereignActiveListing || null;
    doc.addEventListener('click', (event) => {
      const target = event.target;
      if (!target?.closest) return;
      const card = target.closest('[data-test="job-tile"], [data-test="JobTile"], article[data-ev-sublocation="job_tile"], article.job-tile, [data-job-id], .job-card');
      if (!card || card.closest?.('aside, [role="complementary"], nav, footer')) return;
      const titleNode = card.querySelector('[data-test="job-title"], .role-name, h1, h2, h3, a[href*="/jobs/"]');
      const title = clean(titleNode?.innerText || '', 160);
      const link = card.querySelector('a[href*="/jobs/"], a[href*="/job/"], a[href]');
      view.__sovereignActiveListing = {
        id: clean(card.getAttribute('data-job-id') || card.getAttribute('data-ev-job-uid') || title, 80),
        title,
        url: link ? String(link.href || '') : '',
        at: Date.now(),
      };
    }, true);
  }

  function trackedListing(doc) {
    installListingTracker(doc);
    return doc?.defaultView?.__sovereignActiveListing || null;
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

  function listingCardSelector(host) {
    if (/(^|\.)upwork\.com$/.test(host)) {
      return '[data-test="job-tile"], [data-test="JobTile"], article[data-ev-sublocation="job_tile"], article.job-tile, [data-job-id], article';
    }
    return 'article[data-job-id], [data-job-id], .job-card, [data-test="job-tile"], article';
  }

  function listingCompleteness(text, options) {
    const raw = String(text || '');
    const body = raw.replace(/\s+/g, ' ').trim();
    if (body.length < 80) return false;
    if (isTruncatedPreview(raw)) return false;
    if (options?.detail) return body.length >= 120;
    return body.length >= 160;
  }

  function cardSkillTags(card) {
    if (!card?.querySelectorAll) return [];
    return Array.from(card.querySelectorAll('[data-test="token"], [data-test="skill"], .air3-token, .skill, [class*="skill"]'))
      .map((node) => clean(node.innerText || node.textContent || '', 40))
      .filter((item) => item.length >= 2 && item.length <= 40)
      .filter((item, index, all) => all.findIndex((other) => other.toLowerCase() === item.toLowerCase()) === index)
      .slice(0, 16);
  }

  function rateFromListing(text) {
    const source = String(text || '');
    const hourly = source.match(/\$\s?\d+(?:\.\d+)?\s*[–\-]\s*\$?\s?\d+(?:\.\d+)?(?:\s*(?:\/\s*hr|per hour|hourly))?/i)
      || source.match(/hourly\s*:\s*\$?\s?\d+(?:\.\d+)?(?:\s*[–\-]\s*\$?\s?\d+(?:\.\d+)?)?/i);
    if (hourly) return clean(hourly[0].replace(/\s+/g, ' '), 80);
    const fixed = source.match(/\$\s?\d+(?:,\d{3})*(?:\.\d+)?\s*(?:fixed(?:[ -]?price)?)/i)
      || source.match(/fixed(?:[ -]?price)?\s*:\s*\$?\s?\d+(?:,\d{3})*(?:\.\d+)?/i);
    if (fixed) return clean(fixed[0].replace(/\s+/g, ' '), 80);
    return labeled(source, 'salary|budget|compensation|pay|rate|hourly');
  }

  function locationFromListing(text) {
    return labeled(text, 'location|based in|client location|client country');
  }

  function collectListingNodes(doc) {
    const host = hostOf(String(doc.location?.href || ''));
    const cards = Array.from(doc.querySelectorAll(listingCardSelector(host))).filter((el) => inFlow(el, true));
    const found = [];
    for (const card of cards) {
      if (card.closest?.('aside, [role="complementary"], nav, footer, [data-ad], .ad, .advertisement')) continue;
      if (found.some((item) => item.el.contains(card) || card.contains(item.el))) continue;
      const titleCandidates = [
        card.querySelector('[data-test="job-title"]'),
        card.querySelector('.role-name'),
        card.querySelector('a[href*="/jobs/"]'),
        card.querySelector('h1'),
        ...Array.from(card.querySelectorAll('h2, h3')),
      ].filter(Boolean);
      let title = '';
      for (const node of titleCandidates) {
        const candidate = clean(node.innerText || '', 160);
        if (candidate && !sectionTitle(candidate)) {
          title = candidate;
          break;
        }
      }
      const text = visibleText(card);
      if (!title || sectionTitle(title) || text.length < 24) continue;
      const marked = card.matches('[data-job-id], .job-card, [data-test="job-tile"], [data-test="JobTile"], article[data-ev-sublocation="job_tile"]');
      const listing = /(?:^|\n)\s*(?:company|client|employer|salary|budget|location|hourly|fixed)\s*:/i.test(text)
        || /\bapply\b|\bproposal\b|\bhourly\b|\bfixed[ -]?price\b/i.test(text)
        || cardSkillTags(card).length > 0;
      if (!marked && !listing) continue;
      if (found.some((item) => item.title === title)) continue;
      const link = card.querySelector('a[href*="/jobs/"], a[href*="/job/"], a[href]');
      const rect = card.getBoundingClientRect();
      found.push({
        el: card,
        id: clean(card.getAttribute('data-job-id') || card.getAttribute('data-ev-job-uid') || title, 80),
        title,
        company: labeled(text, 'company|client|employer'),
        excerpt: clean(text, 280),
        text: clean(text, MAX_TEXT),
        url: link ? String(link.href || '') : '',
        complete: listingCompleteness(text),
        truncated: isTruncatedPreview(text),
        skillTags: cardSkillTags(card),
        budget: rateFromListing(text),
        location: locationFromListing(text),
        top: rect.top,
        left: rect.left,
        selected: card.matches('[aria-selected="true"], [aria-current="true"], [data-selected="true"], [data-selected="true"]')
          || card.getAttribute('data-selected') === 'true'
          || Boolean(card.querySelector('[aria-selected="true"], [aria-current="true"], [data-selected="true"]')),
      });
      if (found.length >= 12) break;
    }
    return found;
  }

  function collectOpportunities(doc) {
    return collectListingNodes(doc).map((item) => ({
      id: item.id,
      title: item.title,
      company: item.company,
      excerpt: item.excerpt,
      text: item.text,
      url: item.url,
      complete: item.complete,
      skillTags: item.skillTags,
      budget: item.budget,
      location: item.location,
      selected: item.selected,
    }));
  }

  function visibleArea(el) {
    const view = el?.ownerDocument?.defaultView;
    const rect = el?.getBoundingClientRect?.();
    if (!rect || !view) return 0;
    const width = Math.max(0, Math.min(rect.right, view.innerWidth || 0) - Math.max(rect.left, 0));
    const height = Math.max(0, Math.min(rect.bottom, view.innerHeight || 0) - Math.max(rect.top, 0));
    return width * height;
  }

  function matchListing(listings, hints) {
    const id = clean(hints?.id || '', 80).toLowerCase();
    const title = clean(hints?.title || '', 160).toLowerCase();
    const url = String(hints?.url || '');
    const jobId = jobIdFromUrl(url) || jobIdFromUrl(hints?.pageUrl || '');
    return listings.find((item) => id && String(item.id || '').toLowerCase() === id)
      || listings.find((item) => jobId && (`${item.url} ${item.id}`.toLowerCase().includes(jobId)))
      || listings.find((item) => title && String(item.title || '').toLowerCase() === title)
      || listings.find((item) => title && String(item.title || '').toLowerCase().includes(title))
      || null;
  }

  function selectPrimaryListing(listings, doc) {
    if (!listings.length) return null;
    const tracked = doc ? trackedListing(doc) : null;
    const fromTrack = tracked ? matchListing(listings, tracked) : null;
    if (fromTrack) return fromTrack;
    const fromUrl = doc ? matchListing(listings, { pageUrl: String(doc.location?.href || '') }) : null;
    if (fromUrl && jobIdFromUrl(String(doc.location?.href || ''))) return fromUrl;
    const selected = listings.find((item) => item.selected);
    if (selected) return selected;
    return [...listings].sort((a, b) => (visibleArea(b.el) - visibleArea(a.el)) || (a.top - b.top) || (a.left - b.left))[0];
  }

  function isFeedContext(listings, detailNode) {
    if (listings.length < 2) return false;
    if (!detailNode) return true;
    const detailText = visibleText(detailNode);
    if (detailText.length < 120) return true;
    const titlesInside = listings.filter((item) => detailNode.contains(item.el)).length;
    return titlesInside >= 2 && !listingCompleteness(detailText);
  }

  function classify(url, title, text, extras) {
    const href = String(url || '').toLowerCase();
    const host = hostOf(url);
    const sample = `${title}\n${text}`.toLowerCase();
    const opportunities = extras?.opportunities || [];
    const listingSource = String(extras?.listingSource || '');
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
      /employment type|job type/i.test(sample),
      sectionEvidence(sample, 'job description|about the role|about this role') || /job posting/i.test(sample),
    ].filter(Boolean).length;
    const freelanceSections = [
      sectionEvidence(text, 'project description|scope of work|deliverables'),
      sectionEvidence(sample, 'client requirements|required skills') || /looking for|seeking a|ideal candidate/i.test(sample),
      /proposal|cover letter|\bbid\b/i.test(sample),
      /fixed[- ]price|hourly rate|project budget|\$\s?\d+/i.test(sample) || sectionEvidence(sample, 'budget|hourly'),
      /freelance|contract project|play test|part-time project/i.test(sample),
    ].filter(Boolean).length;
    const businessHits = evidenceCount(sample, [/about (?:us|the company)/, /our mission/, /what we do/, /headquarters/, /founded/, /our (?:product|platform|customers)/]);
    const completeOpportunity = (jobSections >= 2 || freelanceSections >= 2) && String(text || '').length >= 120;
    const feedPreview = (listingSource === 'feed-preview' && extras?.listingComplete === false)
      || (extras?.feedContext === true && opportunities.length >= 2 && extras?.listingComplete === false);

    if (feedPreview) {
      const pageType = /(^|\.)upwork\.com$/.test(host)
        ? 'upwork'
        : (/(^|\.)(freelancer|fiverr|peopleperhour|guru)\./.test(host) || freelanceSections >= 1 ? 'freelance' : 'job');
      return {
        pageType,
        kind: 'job',
        discarded: false,
        reason: 'feed-preview',
        status: 'Feed preview only. Open this listing or its detail panel for the full description before generating a proposal or tailored CV.',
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
    if (jobSections >= 2 || (completeOpportunity && jobSections >= 1)) {
      return { pageType: 'job', kind: 'job', discarded: false, reason: '', status: '' };
    }
    if ((jobSections === 1 || freelanceSections === 1) && String(text || '').length >= 120) {
      const pageType = /(^|\.)upwork\.com$/.test(host) ? 'upwork' : (freelanceSections >= 1 ? 'freelance' : 'job');
      return {
        pageType,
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
      return { pageType: 'general', kind: 'other', discarded: false, reason: '', status: '' };
    }
    return { pageType: 'unsupported', kind: 'job', discarded: true, reason: 'insufficient', status: 'No analyzable content found.' };
  }

  function detailHeading(node) {
    return clean(
      node?.querySelector?.('h1, [data-test="job-title"], h2')?.innerText
        || node?.querySelector?.('h1, h2')?.innerText
        || '',
      180,
    );
  }

  function findDetailRoot(doc, listings) {
    const host = hostOf(String(doc.location?.href || ''));
    const candidates = Array.from(doc.querySelectorAll(detailSelectors(host).join(',')))
      .filter((el) => inFlow(el, true) && visibleText(el).length >= 120)
      .filter((el) => !isListingCard(el) && !el.closest?.('[data-test="job-tile"], [data-job-id].job-tile, article.job-tile'));
    const ranked = candidates
      .map((el) => ({ el, text: visibleText(el), title: detailHeading(el) }))
      .filter((item) => item.text.length >= 120)
      .sort((a, b) => b.text.length - a.text.length);
    for (const item of ranked) {
      const nestedCards = listings.filter((listing) => item.el.contains(listing.el)).length;
      if (nestedCards >= 2) continue;
      if (listingCompleteness(item.text, { detail: true }) || item.text.length >= 180) return item.el;
    }
    return ranked[0]?.el || null;
  }

  function fingerprintPage(doc) {
    installListingTracker(doc);
    const pageUrl = String(doc.location?.href || '');
    const listings = collectListingNodes(doc);
    const detail = findDetailRoot(doc, listings);
    const detailTitle = detailHeading(detail);
    const primary = matchListing(listings, { title: detailTitle, pageUrl })
      || selectPrimaryListing(listings, doc);
    const rootNode = detail || primary?.el || pickRoot(doc);
    const heading = clean(
      detailTitle
        || primary?.title
        || rootNode?.querySelector?.('h1, h2, [data-test="job-title"]')?.innerText
        || doc.querySelector('h1')?.innerText
        || '',
      180,
    );
    const tracked = trackedListing(doc);
    const listingId = clean(primary?.id || tracked?.id || '', 80);
    const text = visibleText(rootNode).slice(0, 2500);
    return {
      pageUrl,
      pageTitle: clean(doc.title, 180),
      listingId,
      listingTitle: heading,
      hash: hashText(`${pageUrl}|${listingId}|${heading}|${tracked?.id || ''}|${text}`),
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

  function employmentTypeFromText(text, structuredType) {
    if (structuredType) return clean(structuredType, 80);
    const labeledType = labeled(text, 'employment type|job type');
    if (labeledType) return labeledType;
    // Freelance project wording like "part-time project" is not an employment type.
    if (/\bpart[- ]time project\b|\bproject is part[- ]time\b/i.test(text)) return '';
    const match = String(text || '').match(/\b(full[- ]time|part[- ]time|contract|temporary|internship)\b/i);
    return match ? clean(match[1], 40) : '';
  }

  function projectWorkload(text) {
    const sample = String(text || '');
    const duration = labeled(sample, 'duration|timeline|expected duration')
      || ((sample.match(/less than (?:a |1 )?month|less than 1 week|\b\d+\s*(?:week|month|day)s?\b/i) || [])[0] || '');
    const hours = labeled(sample, 'hours|hours per week|workload')
      || ((sample.match(/less than \d+\s*hours(?:\s*\/\s*week|\s*per week)?/i) || [])[0] || '');
    const partTime = /\bpart[- ]time\b/i.test(sample) ? 'Part-time project' : '';
    return clean([partTime, duration, hours].filter(Boolean).join(' · '), 160);
  }

  function inferTasksFromDescription(description) {
    const body = String(description || '');
    const tasks = [];
    const involves = body.match(/the task involves ([^.]+)\./i);
    if (involves) {
      involves[1].split(/,| and /i).map((part) => clean(part, 120)).filter(Boolean).forEach((part) => tasks.push(part));
    }
    if (/identifying bugs|identify bugs|bug/i.test(body)) tasks.push('Identify bugs');
    if (/user experience|ux feedback|providing feedback/i.test(body)) tasks.push('Provide user-experience feedback');
    if (/play test|playtest|play-test/i.test(body)) tasks.push('Play test the game');
    return tasks.filter((item, index, all) => all.findIndex((other) => other.toLowerCase() === item.toLowerCase()) === index).slice(0, 8);
  }

  function languageRequirements(text) {
    const sample = String(text || '');
    const hits = [];
    if (/russian-speaking|communicate effectively in russian|\bin russian\b|russian/i.test(sample)) hits.push('Russian');
    if (/turkish-speaking|communicate effectively in turkish|\bin turkish\b/i.test(sample)) hits.push('Turkish');
    if (/english-speaking|fluent in english|\bin english\b/i.test(sample) && /language|speak|communicat/i.test(sample)) hits.push('English');
    return hits.filter((item, index, all) => all.indexOf(item) === index);
  }

  function extractFromNode(doc, rootNode, options) {
    const pageUrl = String(doc.location?.href || '');
    const pageTitle = clean(doc.title, 180);
    const host = hostOf(pageUrl);
    const structured = options?.structured || null;
    const organization = options?.organization || null;
    const sections = headingSections(rootNode);
    const rootText = visibleText(rootNode);
    const description = isolateOpportunityText(
      (structured?.description && structured.description.length >= 80 && !options?.ignoreStructured ? structured.description : '')
        || rootText,
    );
    const heading = rootNode?.querySelector?.('h1, h2, [data-test="job-title"], a[href*="/jobs/"]') || doc.querySelector('h1');
    const title = clean(
      options?.forcedTitle
        || structured?.title
        || heading?.innerText
        || doc.querySelector('meta[property="og:title"]')?.getAttribute('content')
        || pageTitle.split('|')[0],
      180,
    );
    const company = structured?.company || labeled(description, 'company|client|organization|employer') || organization?.name || '';
    const location = options?.forcedLocation || structured?.location || locationFromListing(description);
    const budget = options?.forcedBudget || structured?.budget || rateFromListing(description);
    const employmentType = employmentTypeFromText(description, structured?.employmentType);
    const skillTags = Array.isArray(options?.skillTags) ? options.skillTags : [];
    const skillsFromText = skillList(description, sections);
    const skills = skillsFromText.length ? skillsFromText : skillTags.slice(0, 16);
    const responsibilities = sectionByLabel(sections, description, 'responsibilities|what you.?ll do|the role')
      || (inferTasksFromDescription(description).length ? inferTasksFromDescription(description).join('\n') : '');
    const qualifications = sectionByLabel(sections, description, 'qualifications|requirements|must have|what you.?ll need|ideal candidate');
    const preferred = sectionByLabel(sections, description, 'preferred qualifications|nice to have|preferred');
    const application = sectionByLabel(sections, description, 'how to apply|application instructions|application');
    const scope = sectionByLabel(sections, description, 'project description|scope of work|deliverables')
      || (description.length >= 80 ? clean(description, 1200) : '');
    const workload = projectWorkload(description);
    const languages = languageRequirements(description);
    return {
      title,
      description,
      company,
      location,
      budget,
      employmentType,
      skills,
      skillTags,
      skillsSource: skillsFromText.length ? 'description' : (skillTags.length ? 'skill-tags' : 'none'),
      responsibilities,
      qualifications,
      preferred,
      application,
      scope,
      workload,
      languages,
      sections,
      workArrangement: workArrangement(`${location}\n${description}`),
      experience: labeled(description, 'experience'),
      questions: sectionByLabel(sections, description, 'application questions|screening questions'),
      pageUrl,
      pageTitle,
      host,
    };
  }

  function extractPage(doc) {
    installListingTracker(doc);
    const pageUrl = String(doc.location?.href || '');
    const pageTitle = clean(doc.title, 180);
    const host = hostOf(pageUrl);
    if (isRestrictedUrl(pageUrl)) {
      return result({ pageUrl, pageTitle, host, discarded: true, discardReason: 'restricted', pageType: 'unsupported', status: 'No analyzable content found.' });
    }

    const structured = jsonLdJob(doc);
    const organization = jsonLdOrganization(doc);
    const listingNodes = collectListingNodes(doc);
    const opportunities = collectOpportunities(doc);
    const detailRoot = findDetailRoot(doc, listingNodes);
    const feedContext = isFeedContext(listingNodes, detailRoot);
    const detailTitle = detailHeading(detailRoot);
    const primary = matchListing(listingNodes, { title: detailTitle, pageUrl })
      || selectPrimaryListing(listingNodes, doc);
    let extracted;
    let listingSource = 'page';
    let listingComplete = true;
    let selectedListing = null;

    if (detailRoot && !feedContext) {
      listingSource = 'detail';
      const matched = listingNodes.find((item) => detailRoot.contains(item.el))
        || matchListing(listingNodes, { title: detailTitle, pageUrl })
        || primary;
      extracted = extractFromNode(doc, detailRoot, {
        structured,
        organization,
        forcedTitle: detailTitle || matched?.title || '',
        skillTags: matched?.skillTags || [],
        forcedBudget: matched && detailTitle && matched.title === detailTitle ? matched.budget : '',
        forcedLocation: matched && detailTitle && matched.title === detailTitle ? matched.location : '',
      });
      listingComplete = listingCompleteness(extracted.description, { detail: true });
      selectedListing = {
        id: matched?.id || listingKey({ title: extracted.title, url: pageUrl }),
        title: extracted.title || matched?.title || detailTitle,
        url: matched?.url || pageUrl,
        complete: listingComplete,
      };
    } else if (feedContext && primary) {
      listingSource = 'feed-preview';
      listingComplete = primary.complete;
      selectedListing = {
        id: primary.id,
        title: primary.title,
        url: primary.url,
        complete: primary.complete,
      };
      extracted = extractFromNode(doc, primary.el, {
        structured: null,
        organization: null,
        ignoreStructured: true,
        forcedTitle: primary.title,
        forcedBudget: primary.budget,
        forcedLocation: primary.location,
        skillTags: primary.skillTags,
      });
    } else if (primary && listingNodes.length === 1 && !structured) {
      listingSource = primary.complete ? 'listing' : 'feed-preview';
      listingComplete = primary.complete;
      selectedListing = {
        id: primary.id,
        title: primary.title,
        url: primary.url,
        complete: primary.complete,
      };
      extracted = extractFromNode(doc, primary.el, {
        structured: null,
        organization: null,
        ignoreStructured: true,
        forcedTitle: primary.title,
        forcedBudget: primary.budget,
        forcedLocation: primary.location,
        skillTags: primary.skillTags,
      });
    } else {
      const rootNode = pickRoot(doc);
      const preview = previewText(doc);
      const rootText = visibleText(rootNode);
      const bodyText = visibleText(doc.body);
      const fallbackNode = rootNode;
      if (preview.length >= 80 && preview.length > rootText.length) {
        const shell = doc.createElement('div');
        shell.textContent = preview;
        extracted = extractFromNode(doc, shell, { structured, organization });
      } else {
        extracted = extractFromNode(doc, fallbackNode, {
          structured,
          organization,
          ignoreStructured: !(structured?.description && structured.description.length >= 80),
        });
        if ((!extracted.description || extracted.description.length < 80) && bodyText.length >= 80) {
          const shell = doc.createElement('div');
          shell.textContent = bodyText;
          extracted = extractFromNode(doc, shell, { structured, organization });
        }
      }
      listingComplete = listingCompleteness(extracted.description, { detail: listingSource === 'detail' || /\/jobs\//i.test(pageUrl) });
      if (primary) {
        selectedListing = {
          id: primary.id,
          title: primary.title || extracted.title,
          url: primary.url,
          complete: listingComplete,
        };
      }
    }

    const title = extracted.title;
    const description = extracted.description;
    const classified = classify(pageUrl, title, description, {
      opportunities,
      listingSource,
      listingComplete,
      feedContext,
    });
    const print = fingerprintPage(doc);
    const hash = print.hash;

    return result({
      pageUrl,
      pageTitle: title || pageTitle,
      host,
      jobTitle: title,
      jobDescription: description,
      pageText: description,
      requiredSkills: extracted.skills,
      budget: extracted.budget,
      clientHistory: extracted.company,
      pageType: classified.pageType,
      kind: classified.kind,
      discarded: classified.discarded,
      discardReason: classified.reason,
      status: classified.status,
      needsSelection: false,
      listingSource,
      listingComplete,
      selectedListing,
      skillTags: extracted.skillTags,
      skillsSource: extracted.skillsSource,
      languages: extracted.languages,
      workload: extracted.workload,
      opportunities,
      structuredJob: {
        title,
        company: extracted.company,
        location: extracted.location,
        salary: extracted.budget,
        budget: extracted.budget,
        description,
        skills: extracted.skills,
        skillTags: extracted.skillTags,
        skillsSource: extracted.skillsSource,
        employmentType: extracted.employmentType,
        workArrangement: extracted.workArrangement,
        workload: extracted.workload,
        languages: extracted.languages,
        responsibilities: extracted.responsibilities,
        qualifications: extracted.qualifications,
        preferred: extracted.preferred,
        application: extracted.application,
        scope: extracted.scope,
        experience: extracted.experience,
        questions: extracted.questions,
        listingSource,
        listingComplete,
        selectedListingId: selectedListing?.id || '',
      },
      cvSections: {
        summary: sectionByLabel(extracted.sections, description, 'professional summary|summary|profile'),
        experience: sectionByLabel(extracted.sections, description, 'work experience|professional experience|experience'),
        education: sectionByLabel(extracted.sections, description, 'education'),
        skills: sectionByLabel(extracted.sections, description, 'skills|technical skills'),
        certifications: sectionByLabel(extracted.sections, description, 'certifications|certificates'),
        projects: sectionByLabel(extracted.sections, description, 'projects'),
      },
      business: {
        name: organization?.name || extracted.company || title,
        description: organization?.description || sectionByLabel(extracted.sections, description, 'about us|about the company|what we do') || '',
      },
      hash,
      listingId: selectedListing?.id || print.listingId || '',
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
      listingSource: '',
      listingComplete: false,
      selectedListing: null,
      skillTags: [],
      skillsSource: 'none',
      languages: [],
      workload: '',
      listingId: '',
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
    installListingTracker(document);
    const listings = collectListingNodes(document);
    const detail = findDetailRoot(document, listings);
    if (!isFeedContext(listings, detail)) await revealLoadedContent(document);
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
  if (typeof document !== 'undefined') installListingTracker(document);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

/**
 * Shared page-identity helpers for the Sovereign extension.
 * No chrome APIs, no network, no page reads.
 */
(function (root) {
  function pageKey(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    try {
      const parsed = new URL(raw);
      parsed.hash = parsed.hash || '';
      return `${parsed.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return raw.split('#')[0];
    }
  }

  function samePage(left, right) {
    const a = pageKey(left);
    const b = pageKey(right);
    return Boolean(a && b && a === b);
  }

  function isRestrictedUrl(url) {
    const href = String(url || '');
    return /^(chrome|edge|about|chrome-extension|moz-extension|devtools|view-source):/i.test(href)
      || /chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons/i.test(href);
  }

  function acceptAsyncResult(startedSeq, currentSeq, startedHash, currentHash) {
    return Number(startedSeq) === Number(currentSeq) && String(startedHash || '') === String(currentHash || '');
  }

  function resultBelongsToPage(result, currentUrl, currentHash) {
    if (!result || !currentUrl) return false;
    if (!samePage(result.url || result.pageUrl, currentUrl)) return false;
    if (currentHash && result.hash && result.hash !== currentHash) return false;
    return true;
  }

  function pageTypeOf(raw) {
    const type = String(raw?.pageType || '');
    if (type) return type;
    if (raw?.kind === 'cv' || raw?.contentType === 'PROFILE_CV') return 'cv';
    if (raw?.discarded && raw.discardReason === 'list') return 'unsupported';
    if (raw?.discarded) return 'unsupported';
    return 'general';
  }

  function supportFromScan(raw, tabUrl) {
    const url = String(raw?.pageUrl || tabUrl || '');
    const pageType = pageTypeOf(raw);
    if (isRestrictedUrl(url) || isRestrictedUrl(tabUrl) || raw?.discardReason === 'restricted') {
      return { state: 'unsupported', pageType: 'unsupported', reason: 'This browser page cannot be read by an extension.' };
    }
    if (raw?.pageType === 'list' || raw?.needsSelection || (raw?.discarded && raw.discardReason === 'list')) {
      return { state: 'selection', pageType: 'list', reason: 'Complete job description not found. Select one opportunity.' };
    }
    const text = String(raw?.jobDescription || raw?.pageText || '').trim();
    if (!raw || (raw.discarded && text.length < 80) || text.length < 80) {
      return {
        state: 'insufficient',
        pageType: pageType === 'unsupported' ? 'general' : pageType,
        reason: pageType === 'general'
          ? 'This page was read, but there is not enough readable text to analyze. Open a fuller page, or paste the content you want reviewed.'
          : 'The page was read, but there is not enough opportunity text. Open the actual job or project page, or refresh and read again.',
      };
    }
    if (pageType === 'cv') {
      return { state: 'extracted', pageType: 'cv', reason: '' };
    }
    if (pageType === 'business') {
      return { state: 'extracted', pageType: 'business', reason: '' };
    }
    if (pageType === 'sovereign') {
      return { state: 'extracted', pageType: 'sovereign', reason: '' };
    }
    if (pageType === 'general') {
      const readable = text.replace(/\s+/g, ' ').trim();
      if (readable.length < 120) {
        return {
          state: 'insufficient',
          pageType: 'general',
          reason: 'This page was read, but there is not enough readable text to analyze. Open a fuller page, or paste the content you want reviewed.',
        };
      }
      return {
        state: 'extracted',
        pageType: 'general',
        reason: '',
      };
    }
    if (pageType === 'job' || pageType === 'freelance' || pageType === 'upwork') {
      if (raw?.discardReason === 'feed-preview' || raw?.listingComplete === false) {
        return {
          state: 'incomplete',
          pageType,
          reason: 'Feed preview only. Open this listing or its detail panel for the full description before generating a proposal or tailored CV.',
        };
      }
      if (raw?.discardReason === 'incomplete' || raw?.status === 'Complete job description not found.') {
        return { state: 'incomplete', pageType, reason: 'Complete job description not found.' };
      }
      return { state: 'extracted', pageType, reason: '' };
    }
    return {
      state: 'general',
      pageType: 'general',
      reason: 'This page does not show enough job or project evidence. Open the actual opportunity, then read the page again.',
    };
  }

  function generationEligibility(input) {
    const scan = input?.scan;
    const cvText = String(input?.cvText || '').trim();
    const action = String(input?.action || '');
    if (!scan) {
      return { ok: false, reason: 'Read and isolate a specific listing before generating.' };
    }
    if (!['job', 'freelance', 'upwork'].includes(String(scan.pageType || ''))) {
      return { ok: false, reason: 'Generation needs a specific job or freelance listing.' };
    }
    if (!String(scan.title || '').trim()) {
      return { ok: false, reason: 'The selected listing title is missing. Open the listing and read it again.' };
    }
    if (scan.state === 'incomplete' || scan.listingComplete === false || scan.discardReason === 'feed-preview') {
      return {
        ok: false,
        reason: 'This is a feed preview. Open the individual listing or its detail panel, then read again before generating.',
      };
    }
    const description = String(scan.description || '').replace(/\s+/g, ' ').trim();
    if (description.length < 120) {
      return { ok: false, reason: 'The selected listing does not have enough description text yet.' };
    }
    if (/(?:^|\n)\s*(?:more|see more|read more)\s*$/i.test(String(scan.description || '')) || /(?:\.\.\.|…)\s*$/.test(description)) {
      return { ok: false, reason: 'The selected listing is still a truncated preview. Open the full listing before generating.' };
    }
    const words = description.split(' ').filter((word) => word.length >= 3);
    if (words.length < 18) {
      return { ok: false, reason: 'The selected listing does not contain enough distinct job or project detail yet.' };
    }
    if (!String(scan.listingId || scan.selectedListing?.id || scan.title || '').trim()) {
      return { ok: false, reason: 'The current listing identity is missing. Read the selected listing again before generating.' };
    }
    if (scan.state !== 'extracted') {
      return { ok: false, reason: scan.stateLabel || 'The selected listing is not ready for generation.' };
    }
    if (action === 'create-proposal' || action === 'create-application' || action === 'create-cv' || action === 'match-cv') {
      if (cvText.length < 50) {
        return { ok: false, reason: 'Upload a CV or read a CV page before generating a tailored proposal or CV.' };
      }
    }
    return { ok: true, reason: 'Ready: isolated listing with enough description and a CV on this device.' };
  }

  function headingSlice(text, labels) {
    const source = String(text || '');
    const block = source.match(new RegExp(`(?:^|\\n)\\s*(?:${labels})\\s*:?\\s*\\n([\\s\\S]{12,900}?)(?=\\n\\s*(?:responsibilities|qualifications|requirements|what you)\\b|$)`, 'i'));
    if (block) return block[1].replace(/\s+/g, ' ').trim().slice(0, 500);
    const inline = source.match(new RegExp(`(?:${labels})\\s*:\\s*([^\\n.]{8,400})`, 'i'));
    return inline ? inline[1].replace(/\s+/g, ' ').trim().slice(0, 500) : '';
  }

  function labeledValue(text, labels) {
    const match = String(text || '').match(new RegExp(`(?:${labels})\\s*:\\s*([^\\n]{2,160})`, 'i'));
    return match ? match[1].replace(/\s+/g, ' ').trim() : '';
  }

  function skillsFromText(text) {
    const match = String(text || '').match(/required skills\s*:\s*([^\n]{3,220})/i);
    if (!match) return [];
    return match[1]
      .split(/,|\/|\band\b/i)
      .map((item) => item.replace(/\.$/, '').trim())
      .filter((item) => item.length >= 2 && item.length <= 40)
      .slice(0, 12);
  }

  function structuredHints(text) {
    const body = String(text || '');
    const employment = body.match(/\b(full[- ]time|part[- ]time|contract|freelance|temporary|internship)\b/i);
    return {
      responsibilities: headingSlice(body, 'responsibilities|what you.?ll do|the role'),
      qualifications: headingSlice(body, 'qualifications|requirements|must have|what you.?ll need'),
      employmentType: employment ? employment[1] : '',
      company: labeledValue(body, 'company|client|organization'),
      budget: labeledValue(body, 'salary|budget|compensation|pay|rate'),
      skills: skillsFromText(body),
    };
  }

  function matchReadiness(input) {
    const opportunity = input?.opportunity;
    const cvText = String(input?.cvText || '').trim();
    if (!input?.signedIn) {
      return { ok: false, reason: 'Sign in on Sovereign before matching a CV to an opportunity.' };
    }
    if (input?.sessionExpired) {
      return { ok: false, reason: 'Session expired. Sign in on Sovereign.' };
    }
    if (!opportunity?.analysis || !opportunity?.scan) {
      return { ok: false, reason: 'Analyze an opportunity first. Matching needs a current opportunity analysis.' };
    }
    if (!['job', 'freelance', 'upwork'].includes(String(opportunity.scan.pageType || ''))) {
      return { ok: false, reason: 'The saved opportunity is not a job or project analysis.' };
    }
    if (cvText.length < 40) {
      return { ok: false, reason: 'No CV is available. Upload a CV or read a CV page before matching.' };
    }
    if (input?.entitled === false) {
      return { ok: false, reason: 'This account does not currently have access to matching. Sovereign checks access on the server.' };
    }
    return { ok: true, reason: '' };
  }

  function evidenceFromCv(required, cvText, supported) {
    const cv = String(cvText || '').toLowerCase();
    const supportedKeys = (supported || []).map((item) => String(item || '').toLowerCase());
    const partial = [];
    const missing = [];
    for (const skill of required || []) {
      const label = String(skill || '').trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (supportedKeys.some((item) => item === key || item.includes(key) || key.includes(item))) continue;
      if (cv.includes(key)) partial.push(label);
      else missing.push(label);
    }
    return { partial, missing };
  }

  function pageReadOrigins(url) {
    try {
      const parsed = new URL(String(url || ''));
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return [];
      if (/(^|\.)sovereignapp\.pro$/i.test(parsed.hostname)) return [];
      return [`${parsed.origin}/*`];
    } catch {
      return [];
    }
  }

  function decidePageRead(input) {
    const intended = input?.intended || {};
    const current = input?.current || {};
    const permission = String(input?.permission || '');
    if (!intended.tabId || !intended.url) {
      return { ok: false, reason: 'No page selected. Read the current page again.' };
    }
    if (isRestrictedUrl(intended.url)) {
      return { ok: false, reason: 'Unsupported page. This browser page cannot be read.' };
    }
    if (Number(current.tabId) !== Number(intended.tabId) || !samePage(current.url, intended.url)) {
      return { ok: false, reason: 'The active tab changed while permission was requested. Read the current page again.' };
    }
    if (permission === 'denied') {
      return { ok: false, reason: 'Permission was not granted. Sovereign cannot read this site until you allow it. The page was not read.' };
    }
    if (permission === 'needed') {
      return { ok: false, reason: 'Press Read current page again so Chrome can ask for this site. Sovereign does not read a site before you allow it.' };
    }
    if (permission === 'revoked') {
      return { ok: false, reason: 'Access to this site was removed. Sovereign cannot read it until you allow it again. The page was not read.' };
    }
    return { ok: true, reason: '' };
  }

  function permissionOutcome(input) {
    const origins = pageReadOrigins(input?.url);
    if (!origins.length) return { action: 'none', origins };
    if (input?.alreadyGranted) return { action: 'reuse', origins };
    if (input?.userGesture) return { action: 'request', origins };
    return { action: 'need-click', origins };
  }

  function splitCvBlocks(text) {
    const clean = String(text || '').replace(/\r/g, '').trim();
    if (clean.length < 80) {
      return { blocks: [], uncertain: false, reason: 'No readable CV text was found.' };
    }
    const heading = /(?:^|\n)\s*(?:curriculum vitae|résumé|resume|cv)\s*(?:[-–:]|\bof\b)?\s*([A-Z][^\n]{1,80})?\s*(?=\n)/gi;
    const candidateHeading = /(?:^|\n)\s*(?:candidate|applicant)\s*(?:\#?\d+|[:\-–]\s*[A-Z][^\n]{1,60})\s*(?=\n)/gi;
    const markers = [];
    for (const pattern of [heading, candidateHeading]) {
      pattern.lastIndex = 0;
      let match = pattern.exec(clean);
      while (match) {
        markers.push({ index: match.index + (match[0].startsWith('\n') ? 1 : 0), label: match[0].trim() });
        match = pattern.exec(clean);
      }
    }
    markers.sort((a, b) => a.index - b.index);
    const unique = [];
    for (const marker of markers) {
      if (!unique.length || marker.index - unique[unique.length - 1].index >= 80) unique.push(marker);
    }
    if (unique.length < 2) {
      return {
        blocks: [{ name: 'CV 1', text: clean.slice(0, 12000) }],
        uncertain: false,
        reason: '',
      };
    }
    const blocks = unique.map((marker, index) => {
      const end = index + 1 < unique.length ? unique[index + 1].index : clean.length;
      return {
        name: marker.label.slice(0, 80) || `CV ${index + 1}`,
        text: clean.slice(marker.index, end).trim().slice(0, 12000),
      };
    }).filter((block) => block.text.length >= 80);
    if (blocks.length < 2) {
      return {
        blocks: [{ name: 'CV 1', text: clean.slice(0, 12000) }],
        uncertain: true,
        reason: 'Possible CV boundaries were found, but they were not reliable enough to separate candidates. Review the original page or upload clearer files.',
      };
    }
    return { blocks, uncertain: false, reason: '' };
  }

  function actionsForPageType(pageType) {
    if (pageType === 'job') {
      return ['create-cv', 'create-application', 'match-cv', 'save', 'queue'];
    }
    if (pageType === 'freelance' || pageType === 'upwork') {
      return ['create-proposal', 'create-cv', 'match-cv', 'save', 'queue'];
    }
    if (pageType === 'cv') {
      return ['analyze-cv', 'improve-cv', 'optimize-cv-for-job'];
    }
    if (pageType === 'business') return ['business-overview'];
    return [];
  }

  function planLabel(planType, hasB2BAccess) {
    const raw = String(planType || '').toLowerCase();
    if (hasB2BAccess || /enterprise|agency|b2b/.test(raw)) return 'Agency';
    if (raw.includes('elite')) return 'Elite';
    if (raw === 'pro' || raw.includes('pro_')) return 'Pro';
    if (/standard|starter|single_pass/.test(raw)) return 'Standard';
    if (!raw || raw === 'free') return 'Free';
    return String(planType);
  }

  const api = {
    pageKey,
    samePage,
    isRestrictedUrl,
    resultBelongsToPage,
    acceptAsyncResult,
    pageTypeOf,
    supportFromScan,
    generationEligibility,
    splitCvBlocks,
    structuredHints,
    matchReadiness,
    evidenceFromCv,
    pageReadOrigins,
    decidePageRead,
    permissionOutcome,
    actionsForPageType,
    planLabel,
  };
  root.SovereignPageState = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

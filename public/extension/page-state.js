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

  function resultBelongsToPage(result, currentUrl, currentHash) {
    if (!result || !currentUrl) return false;
    if (!samePage(result.url || result.pageUrl, currentUrl)) return false;
    if (currentHash && result.hash && result.hash !== currentHash) return false;
    return true;
  }

  function supportFromScan(raw, tabUrl) {
    const url = String(raw?.pageUrl || tabUrl || '');
    if (isRestrictedUrl(url) || isRestrictedUrl(tabUrl)) {
      return { state: 'unsupported', reason: 'This browser page cannot be read by an extension.' };
    }
    if (raw?.discarded && raw.discardReason === 'non-job') {
      return { state: 'unsupported', reason: 'This site is not a job or freelance opportunity page.' };
    }
    if (raw?.discarded && raw.discardReason === 'list') {
      return { state: 'unsupported', reason: 'This looks like a list. Open one job or opportunity, then read the page again.' };
    }
    if (raw?.kind === 'cv' || raw?.contentType === 'PROFILE_CV') {
      return { state: 'unsupported', reason: 'This page looks like a CV or profile, not a job opportunity.' };
    }
    const text = String(raw?.jobDescription || raw?.pageText || '').trim();
    if (!raw || raw.discarded || text.length < 80) {
      return {
        state: 'insufficient',
        reason: 'The page was read, but there is not enough job text to analyze. Open the full posting, or paste the job text.',
      };
    }
    return { state: 'extracted', reason: '' };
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
    supportFromScan,
    structuredHints,
    planLabel,
  };
  root.SovereignPageState = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

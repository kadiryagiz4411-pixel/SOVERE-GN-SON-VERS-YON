/**
 * Sovereign side panel.
 * Identifies the active tab on open. Reads a page only after an explicit click.
 * Sends page text to Sovereign only when the user starts analysis or saves.
 */
const SITE = typeof API_BASE_URL === 'string' ? canonicalizeApiBase(API_BASE_URL) : 'https://sovereignapp.pro';
const PAGE = globalThis.SovereignPageState;
const STORE = {
  SETTINGS: 'sovereign.settings.v1',
  SESSION: 'sovereign.session.v1',
  DEFAULT_CV: 'sovereign.default-cv.v1',
  CANDIDATE_UPLOADS: 'sovereign.candidate-uploads.v1',
  HANDOFF: 'sovereign.handoff.v1',
};
const MAX_CANDIDATE_FILES = 25;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const state = {
  view: 'home',
  settings: {},
  email: '',
  page: null,
  scan: null,
  analysis: null,
  analyzing: false,
  saving: false,
  personalCv: null,
  candidates: [],
  screenCvs: [],
  opportunity: null,
  readSeq: 0,
  analysisSeq: 0,
  invalidated: false,
  savedItems: [],
  matching: false,
  matchShown: false,
  phase: 'IDLE',
  localAnalysis: null,
  document: null,
  generating: false,
  generationSeq: 0,
  lastGeneration: null,
  documentHidden: false,
  grantedOrigins: {},
  accountEmail: '',
};

const $ = (id) => document.getElementById(id);

function withTimeout(promise, ms, message) {
  let timer;
  const race = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message || 'timeout')), ms);
    Promise.resolve(promise).then(resolve, reject);
  });
  return race.finally(() => clearTimeout(timer));
}

async function storageGet(key, fallback) {
  try {
    const bag = await chrome.storage.local.get(key);
    if (bag?.[key] != null) return bag[key];
  } catch { /* not running as an extension */ }
  return fallback;
}

async function storageSet(key, value) {
  await chrome.storage.local.set({ [key]: value });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function clip(value, max) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function listHtml(items, empty) {
  const rows = (items || []).map((item) => String(item || '').trim()).filter(Boolean);
  if (!rows.length) return `<li>${escapeHtml(empty)}</li>`;
  return rows.map((item) => `<li>${escapeHtml(item)}</li>`).join('');
}

function setStatus(kind, text) {
  const el = $('status');
  el.classList.toggle('ok', kind === 'ok');
  el.classList.toggle('busy', kind === 'busy');
  el.classList.toggle('err', kind === 'err');
  $('statusText').textContent = text;
}

function agencyAllowed() {
  return state.settings?.hasB2BAccess === true || state.settings?.b2bAccess === true;
}

function currentUrl() {
  return String(state.page?.url || '');
}

function pageTypeLabel(type) {
  return ({
    job: 'Job listing',
    freelance: 'Freelance project',
    upwork: 'Upwork project',
    cv: 'CV or resume',
    general: 'General webpage',
    sovereign: 'Sovereign page',
    unsupported: 'Unsupported or restricted page',
    list: 'Opportunity list',
  })[type] || 'Not detected yet';
}

function listingSourceLabel(scan) {
  if (!scan) return '';
  if (scan.listingSource === 'feed-preview' || scan.state === 'incomplete') return 'Feed preview';
  if (scan.listingSource === 'detail') return 'Full listing detail';
  if (scan.listingSource === 'listing') return 'Isolated listing';
  return 'Page extraction';
}

function scanIsCurrent() {
  if (state.scan?.source === 'manual') return Boolean(state.scan.description);
  return Boolean(
    state.scan
    && state.page?.tabId
    && state.scan.tabId === state.page.tabId
    && PAGE.resultBelongsToPage(state.scan, currentUrl(), state.scan.hash)
    && PAGE.samePage(state.scan.url, currentUrl()),
  );
}

function analysisIsCurrent() {
  if (
    state.matchShown
    && state.analysis
    && state.opportunity?.scan
    && state.analysis.hash === state.opportunity.scan.hash
  ) return true;
  return Boolean(state.analysis && scanIsCurrent() && state.analysis.hash === state.scan.hash && state.analysis.tabId === state.scan.tabId && PAGE.samePage(state.analysis.url, currentUrl()));
}

function jobScanReady() {
  return scanIsCurrent() && state.scan.state === 'extracted' && ['job', 'freelance', 'upwork'].includes(state.scan.pageType);
}

function currentCvText() {
  if (state.personalCv && String(state.personalCv.text || '').trim().length >= 40) return String(state.personalCv.text);
  if (scanIsCurrent() && state.scan.pageType === 'cv' && state.scan.state === 'extracted') return String(state.scan.description || '');
  return '';
}

function clearWork(reason) {
  state.scan = null;
  state.analysis = null;
  state.localAnalysis = null;
  state.screenCvs = [];
  state.invalidated = Boolean(reason);
  state.matchShown = false;
  state.phase = reason ? 'ERROR' : 'IDLE';
  if (reason) setStatus('err', reason);
  render();
}

function requestPageAccess(url) {
  const origins = PAGE.pageReadOrigins(url);
  if (!origins.length || typeof chrome.permissions?.request !== 'function') return Promise.resolve(true);
  // Chrome shows no prompt when this origin is already granted. The call must stay in the click turn.
  return chrome.permissions.request({ origins }).catch(() => false);
}

function clearPrivateSession(reason) {
  state.generationSeq = (state.generationSeq || 0) + 1;
  state.generating = false;
  state.personalCv = null;
  state.candidates = [];
  state.screenCvs = [];
  state.document = null;
  state.localAnalysis = null;
  state.analysis = null;
  state.opportunity = null;
  state.lastGeneration = null;
  if ($('documentText')) $('documentText').value = '';
  if (reason) setStatus('err', reason);
}

async function pageAccessGranted(url) {
  const origins = PAGE.pageReadOrigins(url);
  if (!origins.length || typeof chrome.permissions?.contains !== 'function') return true;
  try {
    return await chrome.permissions.contains({ origins });
  } catch {
    return false;
  }
}

async function readActiveIdentity() {
  const reply = await withTimeout(chrome.runtime.sendMessage({ type: 'GET_ACTIVE_PAGE' }), 4000, 'Could not identify the active tab.');
  if (!reply?.success) throw new Error(reply?.error || 'Could not identify the active tab.');
  return reply.data || {};
}

function showView(view) {
  const mapped = ['page', 'analysis', 'actions'].includes(view) ? 'home' : view;
  const allowed = mapped === 'agency' ? agencyAllowed() : true;
  state.view = allowed ? mapped : 'home';
  document.querySelectorAll('[data-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.panel !== state.view;
  });
  document.querySelectorAll('#nav button').forEach((button) => {
    button.classList.toggle('on', button.dataset.view === state.view);
  });
}

function renderAccount() {
  const settings = state.settings || {};
  const signedIn = Boolean(state.email);
  $('account').textContent = signedIn ? state.email : 'Not signed in';
  $('signIn').hidden = signedIn;
  $('signOut').hidden = !signedIn;
  $('navAgency').hidden = !agencyAllowed();
  if (!signedIn) {
    $('planName').textContent = 'Not signed in';
    $('planMeta').textContent = 'Sign in on Sovereign to load the plan and credits from the server.';
    $('creditMeta').textContent = '';
    $('homeCredits').textContent = 'Sign in to load the plan and credits from Sovereign.';
    return;
  }
  const plan = PAGE.planLabel(settings.planType, settings.hasB2BAccess === true);
  const status = settings.saasExpired ? 'expired or inactive' : (settings.subscriptionStatus || 'unknown');
  $('planName').textContent = plan;
  $('planMeta').textContent = `Subscription status: ${status}. Plan and access come from Sovereign, not from this panel.`;
  const monthly = Number(settings.remainingCredits || 0);
  const pass = Number(settings.singlePassCredits || 0);
  const limit = Number(settings.monthlyCreditLimit || 0);
  $('creditMeta').textContent = `Monthly credits: ${monthly}${limit ? ` of ${limit}` : ''}. Single Pass credits: ${pass}. Generation stays unavailable here when the server says credits or plan rules do not allow it.`;
  $('homeCredits').textContent = `${plan} · ${monthly} monthly credits · ${pass} Single Pass credits`;
  $('orgName').textContent = settings.orgName || 'Organization confirmed by Sovereign';
  $('orgMeta').textContent = [
    settings.orgRole ? `Role: ${settings.orgRole}` : 'Role was not returned for this account.',
    settings.orgName ? settings.orgName : 'No organization name was returned.',
  ].join(' · ');
}

function renderPage() {
  const url = currentUrl();
  $('homeTitle').textContent = state.page?.title || 'No page selected';
  $('homeUrl').textContent = url || 'No page selected.';
  $('homeMeta').textContent = !state.page?.tabId
    ? 'No page selected. Open a job or project page, then read it.'
    : (state.page?.restricted
      ? 'Unsupported page. This browser page cannot be read.'
      : (scanIsCurrent()
        ? `${pageTypeLabel(state.scan.pageType)}. ${state.scan.stateLabel}`
        : (state.invalidated
          ? 'Page changed. The previous analysis was invalidated. Read the current page again.'
          : 'Page detected. Content has not been extracted.')));
  $('pageUrl').textContent = url;
  $('pageSite').textContent = state.page?.host ? `Website: ${state.page.host}` : '';
  $('analysisUrl').textContent = analysisIsCurrent() ? state.analysis.url : (scanIsCurrent() ? state.scan.url : url);
  if (!scanIsCurrent()) {
    $('pageTitle').textContent = state.page?.title || 'No page read yet';
    $('pageType').textContent = state.page?.restricted ? 'Page type: Unsupported or restricted page' : 'Page type: not detected yet';
    $('pageState').textContent = state.page?.restricted
      ? 'Unsupported page. This browser page cannot be read.'
      : 'Page detected. Content has not been extracted.';
    $('pageScan').textContent = 'Last scan: none for this page';
    $('pageSkills').innerHTML = '';
    $('pageExcerpt').textContent = '';
    $('pageFacts').textContent = '';
  } else {
    const scan = state.scan;
    $('pageTitle').textContent = scan.title || 'Untitled page';
    $('pageType').textContent = `Page type: ${pageTypeLabel(scan.pageType)}`;
    $('pageState').textContent = scan.stateLabel;
    $('pageScan').textContent = scan.extractedAt
      ? `Last scan: ${new Date(scan.extractedAt).toLocaleTimeString()} · fingerprint ${scan.hash}`
      : 'Last scan: completed';
    $('pageSkills').innerHTML = (scan.skills || []).slice(0, 8).map((skill) => `<span>${escapeHtml(skill)}</span>`).join('');
    $('pageExcerpt').textContent = scan.description ? scan.description.slice(0, 700) : '';
    $('pageFacts').textContent = [scan.company, scan.budget, scan.location, scan.employmentType, scan.qualifications, scan.responsibilities]
      .filter(Boolean)
      .join(' · ');
  }
  const canAnalyze = jobScanReady() && !state.analyzing;
  const cvReady = scanIsCurrent() && state.scan.state === 'extracted' && state.scan.pageType === 'cv';
  $('homeAnalyze').disabled = !canAnalyze;
  $('analyze').disabled = !canAnalyze;
  $('matchCv').disabled = !canAnalyze;
  $('saveQueue').disabled = !canAnalyze || state.saving;
  $('addQueue').disabled = !canAnalyze || state.saving;
  $('openProposal').disabled = !jobScanReady();
  $('openCover').disabled = !jobScanReady();
  $('openCv').disabled = !(jobScanReady() || cvReady);
  $('analyzeCv').disabled = !cvReady;
  $('openBuilder').disabled = false;
  $('openAnalysis').disabled = !analysisIsCurrent();
  if ($('matchOpportunity')) {
    $('matchOpportunity').disabled = state.matching || !PAGE.matchReadiness({
      signedIn: Boolean(state.email),
      opportunity: state.opportunity,
      cvText: currentCvText(),
      entitled: state.settings?.saasExpired ? false : undefined,
    }).ok;
  }
  if ($('savedList')) {
    $('savedList').innerHTML = (state.savedItems || []).map((item) => `
      <div class="row"><div><b>${escapeHtml(item.title || 'Saved opportunity')}</b><small>${escapeHtml(item.company || item.url || '')}</small></div><button type="button" data-reopen="${escapeHtml(item.url)}">Reopen</button></div>
    `).join('');
  }
}

function renderAnalysis() {
  if (!analysisIsCurrent()) {
    $('analysisTitle').textContent = state.analyzing ? 'Analysis in progress' : 'No analysis for this page';
    $('fitScore').hidden = true;
    $('analysisSummary').textContent = scanIsCurrent()
      ? 'Read the current page, then start analysis. A previous page is not reused.'
      : 'Read the current page before analysis.';
    ['analysisSkills'].forEach((id) => { $(id).innerHTML = ''; });
    $('supportedList').innerHTML = listHtml([], 'No analysis yet.');
    $('partialList').innerHTML = listHtml([], 'No analysis yet.');
    $('missingList').innerHTML = listHtml([], 'No analysis yet.');
    $('unclearList').innerHTML = listHtml([], 'No analysis yet.');
    $('gapList').innerHTML = listHtml([], 'No analysis yet.');
    $('stepList').innerHTML = listHtml([], 'No analysis yet.');
    return;
  }
  const analysis = state.analysis;
  $('analysisTitle').textContent = analysis.title || 'Analysis completed';
  if (analysis.fitScore == null) {
    $('fitScore').hidden = true;
  } else {
    $('fitScore').hidden = false;
    $('fitScore').textContent = `Fit estimate: ${analysis.fitScore}`;
  }
  $('analysisSummary').textContent = analysis.summary || 'Sovereign returned no summary for this page.';
  $('analysisSkills').innerHTML = (analysis.requiredSkills || []).map((skill) => `<span>${escapeHtml(skill)}</span>`).join('');
  $('supportedList').innerHTML = listHtml(analysis.supported, 'No saved profile evidence matched these requirements.');
  $('partialList').innerHTML = listHtml(analysis.partial, 'The analysis did not mark any requirement as partially supported.');
  $('missingList').innerHTML = listHtml(analysis.missing, 'No missing requirement was returned.');
  $('unclearList').innerHTML = listHtml(analysis.unclear, 'No unclear requirement was returned.');
  $('gapList').innerHTML = listHtml(analysis.gaps, 'No additional gap was returned.');
  $('stepList').innerHTML = listHtml(analysis.steps, 'Open the full analysis in Sovereign to continue.');
}

function renderUploads() {
  const cv = state.personalCv;
  $('uploadRows').innerHTML = cv
    ? `<div class="row"><div><b>${escapeHtml(cv.name)}</b><small>Saved on this device for the signed-in session</small></div><button type="button" data-remove-cv>Remove</button></div>`
    : '';
  $('dropTitle').textContent = cv ? 'Replace your CV' : 'Upload your CV';
  $('cvRows').innerHTML = [...state.screenCvs, ...state.candidates].map((item, index) => `
    <div class="row"><div><b>${escapeHtml(item.name)}</b><small>${String(item.text || '').length.toLocaleString()} characters read</small></div><button type="button" data-remove-agency="${index}">Remove</button></div>
  `).join('');
}

function renderAssistant() {
  const scan = scanIsCurrent() ? state.scan : null;
  const analysis = state.localAnalysis;
  const selectedTitle = scan?.title || '';
  $('detectedLabel').textContent = selectedTitle
    ? `${selectedTitle} · ${listingSourceLabel(scan)}`
    : (analysis?.heading || (state.phase === 'READING' ? 'Reading page…' : 'No page read yet'));
  $('opportunityChoices').innerHTML = '';
  if (scan?.needsSelection && Array.isArray(scan.opportunities)) {
    $('opportunityChoices').innerHTML = scan.opportunities.map((item, index) => (
      `<button type="button" class="secondary" data-opportunity="${index}">${escapeHtml(item.title || 'Opportunity')}</button>`
    )).join('');
  } else if (scan && Array.isArray(scan.opportunities) && scan.opportunities.length > 1 && scan.listingSource === 'feed-preview') {
    $('opportunityChoices').innerHTML = [
      `<p class="meta">Selected listing: <b>${escapeHtml(selectedTitle || 'Unknown')}</b> (${escapeHtml(listingSourceLabel(scan))}). Open the full listing before generating.</p>`,
      ...scan.opportunities.map((item, index) => (
        `<button type="button" class="secondary" data-opportunity="${index}">Analyze: ${escapeHtml(item.title || 'Opportunity')}</button>`
      )),
    ].join('');
  }
  $('analysisSections').innerHTML = (analysis?.sections || []).map((section) => {
    const missingOnly = /missing|not found|unclear/i.test(section.title || '');
    return `
    <div class="section${missingOnly ? ' missing' : ''}">
      <h3>${escapeHtml(section.title)}</h3>
      <ul class="plain">${listHtml(section.items, 'Not found in this listing.')}</ul>
    </div>
  `;
  }).join('');
  const actionNames = scan && ['extracted', 'incomplete'].includes(scan.state)
    ? PAGE.actionsForPageType(scan.pageType)
    : [];
  const labels = {
    'create-cv': 'Create CV for this job',
    'create-application': 'Create application / cover letter for this job',
    'create-proposal': 'Create a tailored freelance proposal',
    'match-cv': 'Match my existing CV',
    save: 'Save opportunity',
    queue: 'Add to Apply Queue',
    'analyze-cv': 'Analyze my CV',
    'improve-cv': 'Improve my CV',
    'optimize-cv-for-job': 'Optimize my CV for a job',
    'business-overview': '',
  };
  const eligibilityNotes = [];
  $('actionButtons').innerHTML = actionNames
    .filter((action) => labels[action])
    .map((action, index) => {
      const needsGeneration = ['create-cv', 'create-application', 'create-proposal', 'match-cv'].includes(action);
      const eligibility = needsGeneration
        ? PAGE.generationEligibility({ scan, cvText: currentCvText(), action })
        : { ok: scan?.state === 'extracted', reason: scan?.state === 'extracted' ? '' : (scan?.stateLabel || 'Listing is incomplete.') };
      if (needsGeneration && !eligibility.ok) eligibilityNotes.push(`${labels[action]}: ${eligibility.reason}`);
      const disabled = needsGeneration && !eligibility.ok;
      return `<button type="button" class="${index < 2 ? 'primary' : 'secondary'}" data-action="${action}" ${disabled ? 'disabled aria-disabled="true"' : ''} title="${escapeHtml(eligibility.reason || labels[action])}">${escapeHtml(labels[action])}</button>`;
    })
    .join('');
  if (eligibilityNotes.length) {
    $('actionButtons').insertAdjacentHTML('beforeend', eligibilityNotes.map((note) => `<p class="meta">${escapeHtml(note)}</p>`).join(''));
  } else if (scan && ['job', 'freelance', 'upwork'].includes(scan.pageType) && scan.state === 'extracted') {
    const ready = PAGE.generationEligibility({ scan, cvText: currentCvText(), action: 'create-proposal' });
    if (ready.ok) {
      $('actionButtons').insertAdjacentHTML('beforeend', `<p class="meta">${escapeHtml(ready.reason)}</p>`);
    }
  }
  const doc = state.document;
  $('documentPanel').hidden = !doc || state.documentHidden;
  if (doc && $('documentText').value !== doc.text && document.activeElement !== $('documentText')) {
    $('documentText').value = doc.text;
  }
}

function render() {
  renderAccount();
  renderPage();
  renderAnalysis();
  renderUploads();
  renderAssistant();
  showView(state.view);
}

async function identifyPage() {
  try {
    const reply = await withTimeout(chrome.runtime.sendMessage({ type: 'GET_ACTIVE_PAGE' }), 4000, 'Could not identify the active tab.');
    if (!reply?.success) throw new Error(reply?.error || 'Could not identify the active tab.');
    const next = reply.data || {};
    const changed = !state.page
      || state.page.tabId !== next.tabId
      || !PAGE.samePage(state.page.url, next.url)
      || String(state.page.title || '') !== String(next.title || '');
    const hadWork = Boolean(state.scan || state.analysis);
    state.page = next;
    if (changed) {
      state.scan = null;
      state.analysis = null;
      state.localAnalysis = null;
      state.screenCvs = [];
      state.document = null;
      state.documentHidden = false;
      if ($('documentText')) $('documentText').value = '';
      state.invalidated = hadWork;
    } else if (state.scan && state.scan.tabId !== next.tabId) {
      state.scan = null;
      state.analysis = null;
      state.document = null;
      state.invalidated = true;
    }
    if (!next.tabId) setStatus('err', 'No page selected.');
    else if (next.restricted) setStatus('err', 'Unsupported page. This browser page cannot be read.');
    else if (state.invalidated && !state.scan) setStatus('err', 'Page changed. The previous analysis was invalidated. Read the current page again.');
    else if (!state.scan) setStatus('', 'Page detected. Press Read current page to extract it.');
    render();
    if (state.scan && state.scan.source !== 'manual') void checkContentIdentity();
  } catch (err) {
    state.page = null;
    state.scan = null;
    state.analysis = null;
    setStatus('err', String(err?.message || err || 'No page selected.'));
    render();
  }
}

async function checkContentIdentity() {
  if (!state.scan || state.scan.source === 'manual' || state.analyzing || state.matching) return;
  try {
    const reply = await withTimeout(chrome.runtime.sendMessage({ type: 'CHECK_PAGE_IDENTITY' }), 8000, 'Could not check the current page.');
    if (!reply?.success || !reply.data) return;
    const next = reply.data;
    const listingChanged = Boolean(next.listingId && state.scan.listingId && next.listingId !== state.scan.listingId);
    if (
      next.tabId !== state.scan.tabId
      || !PAGE.samePage(next.pageUrl, state.scan.url)
      || (next.hash && next.hash !== state.scan.hash)
      || listingChanged
    ) {
      if (state.opportunity?.scan?.hash === state.scan.hash) state.opportunity = null;
      state.generationSeq = (state.generationSeq || 0) + 1;
      state.document = null;
      if ($('documentText')) $('documentText').value = '';
      clearWork('The active listing changed. Reading the newly selected listing.');
      if (await pageAccessGranted(next.pageUrl || currentUrl())) {
        void readPage({ automatic: true });
      }
    }
  } catch {
    // A failed identity check does not reuse or display a previous result.
  }
}

function buildScan(raw, source) {
  const structured = raw?.structuredJob || {};
  const description = String(raw?.jobDescription || structured.description || raw?.pageText || '').trim().slice(0, 20000);
  const hints = PAGE.structuredHints(description);
    const manualType = source === 'manual' && globalThis.SovereignExtract
      ? globalThis.SovereignExtract.classify(String(raw?.pageUrl || 'https://pasted.invalid/job'), String(raw?.pageTitle || ''), description, { opportunities: [] })
      : null;
    const support = source === 'manual'
      ? (description.length < 80
        ? { state: 'insufficient', pageType: 'general', reason: 'Paste at least a short job description before analysis.' }
        : PAGE.supportFromScan({ ...raw, pageType: manualType?.pageType, discarded: manualType?.discarded, discardReason: manualType?.reason, status: manualType?.status }, raw?.pageUrl))
      : PAGE.supportFromScan(raw, currentUrl());
  const skills = Array.isArray(raw?.requiredSkills) && raw.requiredSkills.length
    ? raw.requiredSkills
    : (Array.isArray(structured.skills) && structured.skills.length ? structured.skills : hints.skills);
  const budget = clip(raw?.budget || structured.budget || structured.salary || hints.budget, 160);
  return {
    source,
    state: support.state,
    stateLabel: support.state === 'extracted'
      ? (source === 'manual' ? 'Content extracted from pasted text.' : 'Content extracted from the current page.')
      : support.reason,
    title: clip(raw?.jobTitle || structured.title || raw?.pageTitle, 180),
    description,
    skills: skills.map((item) => clip(item, 60)).filter(Boolean).slice(0, 16),
    budget,
    company: clip(raw?.clientHistory || structured.clientInfo || structured.company || hints.company, 240),
    location: clip(structured.location, 120),
    responsibilities: structured.responsibilities || hints.responsibilities,
    qualifications: structured.qualifications || hints.qualifications,
    employmentType: structured.employmentType || hints.employmentType,
    structuredJob: structured,
    cvSections: raw?.cvSections || {},
    business: raw?.business || {},
    opportunities: Array.isArray(raw?.opportunities) ? raw.opportunities : [],
    needsSelection: raw?.needsSelection === true,
    listingSource: String(raw?.listingSource || structured.listingSource || ''),
    listingComplete: raw?.listingComplete !== false && support.state === 'extracted',
    selectedListing: raw?.selectedListing || null,
    skillTags: Array.isArray(raw?.skillTags) ? raw.skillTags : (Array.isArray(structured.skillTags) ? structured.skillTags : []),
    skillsSource: String(raw?.skillsSource || structured.skillsSource || ''),
    languages: Array.isArray(raw?.languages) ? raw.languages : (Array.isArray(structured.languages) ? structured.languages : []),
    workload: clip(raw?.workload || structured.workload, 160),
    listingId: clip(raw?.listingId || raw?.selectedListing?.id || structured.selectedListingId, 80),
    url: String(raw?.pageUrl || currentUrl()),
    hash: String(raw?.hash || `${source}|${description.length}|${raw?.pageUrl || currentUrl()}|${raw?.listingId || ''}`),
    pageText: description,
    pageType: support.pageType || PAGE.pageTypeOf(raw),
    host: clip(raw?.host || state.page?.host, 120),
    tabId: Number(raw?.tabId || state.page?.tabId || 0),
    extractedAt: Number(raw?.extractedAt || Date.now()),
    experience: clip(structured.experience, 160),
  };
}

async function readPage(options) {
  if (state.analyzing) return;
  const automatic = options?.automatic === true;
  const seq = (state.readSeq || 0) + 1;
  state.readSeq = seq;
  state.invalidated = false;
  // Start the permission request in the click turn when the panel already knows the tab.
  // The later identity check still rejects a changed tab before any page content is read.
  const clickPage = state.page?.tabId && state.page?.url
    ? { tabId: state.page.tabId, url: state.page.url }
    : null;
  const earlyAccess = !automatic && clickPage ? requestPageAccess(clickPage.url) : null;
  setStatus('busy', 'Reading page…');
  state.phase = 'READING';
  state.scan = null;
  state.analysis = null;
  state.localAnalysis = null;
  render();
  try {
    const intended = await readActiveIdentity();
    state.page = intended;
    if (!intended.tabId) throw new Error('No page selected.');
    if (intended.restricted) throw new Error('Unsupported page. This browser page cannot be read.');
    if (clickPage && (Number(clickPage.tabId) !== Number(intended.tabId) || !PAGE.samePage(clickPage.url, intended.url))) {
      throw new Error('The active tab changed before the page could be read. Read the current page again.');
    }
    let granted = false;
    if (earlyAccess) granted = await earlyAccess;
    else if (await pageAccessGranted(intended.url)) granted = true;
    else if (automatic) {
      throw new Error('The active listing changed. Press Read current page to extract the newly selected listing.');
    } else {
      const decisionNeeded = PAGE.decidePageRead({ intended, current: intended, permission: 'needed' });
      throw new Error(decisionNeeded.reason);
    }
    const current = await readActiveIdentity();
    state.page = current;
    const originKey = PAGE.pageReadOrigins(intended.url)[0] || '';
    const previouslyGranted = Boolean(originKey && state.grantedOrigins[originKey]);
    if (granted && originKey) state.grantedOrigins[originKey] = true;
    if (!granted && originKey) delete state.grantedOrigins[originKey];
    const decision = PAGE.decidePageRead({
      intended,
      current,
      permission: granted ? 'granted' : (previouslyGranted ? 'revoked' : 'denied'),
    });
    if (!decision.ok) throw new Error(decision.reason);
    const reply = await withTimeout(
      chrome.runtime.sendMessage({ type: 'SCRAPE_ACTIVE_TAB' }),
      20000,
      'The page took too long to read. Try again.',
    );
    if (seq !== state.readSeq) return;
    if (!reply?.success || !reply.data) throw new Error(reply?.error || 'Could not read this page.');
    if (!reply.data.pageUrl || !PAGE.samePage(intended.url, reply.data.pageUrl)) {
      throw new Error('The active page changed during the read. Read it again.');
    }
    if (reply.data.tabId && Number(reply.data.tabId) !== Number(intended.tabId)) {
      throw new Error('The active tab changed during the read. Read it again.');
    }
    const scan = buildScan(reply.data, 'page');
    if (!scan.url || !PAGE.samePage(intended.url, scan.url)) {
      throw new Error('The extracted page does not match the active tab.');
    }
    if (seq !== state.readSeq) return;
    state.scan = scan;
    state.localAnalysis = globalThis.SovereignAnalysis.analyzeScan(scan);
    state.phase = scan.state === 'extracted' ? 'ANALYSIS_READY' : (scan.state === 'selection' ? 'CONTENT_DETECTED' : 'CONTENT_NOT_FOUND');
    if (scan.state === 'extracted' && ['job', 'freelance', 'upwork'].includes(scan.pageType)) {
      setStatus('ok', state.localAnalysis.heading);
    } else if (scan.state === 'extracted') {
      setStatus('ok', state.localAnalysis.heading);
    } else setStatus('err', scan.stateLabel);
    showView('home');
    render();
  } catch (err) {
    if (seq !== state.readSeq) return;
    state.scan = null;
    state.analysis = null;
    setStatus('err', String(err?.message || err || 'The page could not be read.'));
    render();
  }
}

function useManualText() {
  const text = String($('manualText').value || '').trim();
  const fields = globalThis.SovereignExtract?.fieldsFromText ? globalThis.SovereignExtract.fieldsFromText(text) : null;
  const scan = buildScan({
    pageUrl: currentUrl() || 'manual:pasted-text',
    pageTitle: fields?.title || 'Pasted job text',
    jobTitle: fields?.title || 'Pasted job text',
    jobDescription: fields?.description || text,
    pageText: fields?.description || text,
    requiredSkills: fields?.skills || [],
    budget: fields?.budget || '',
    clientHistory: fields?.company || '',
    structuredJob: fields || {},
    hash: `manual|${text.length}|${currentUrl()}`,
  }, 'manual');
  state.scan = scan;
  state.analysis = null;
  state.localAnalysis = globalThis.SovereignAnalysis.analyzeScan(scan);
  state.phase = scan.state === 'extracted' ? 'ANALYSIS_READY' : 'CONTENT_NOT_FOUND';
  setStatus(scan.state === 'extracted' ? 'ok' : 'err', scan.stateLabel);
  render();
}

function generatedText(data, keys) {
  for (const key of keys) {
    const value = String(data?.[key] || '').trim();
    if (value.length >= 40) return value;
  }
  return '';
}

async function generateDocument(action) {
  if (state.generating) return;
  const scan = state.scan || {};
  const cvText = currentCvText();
  if (action !== 'improve-cv') {
    if (!scanIsCurrent()) {
      setStatus('err', 'The active listing changed. Read the current listing again before generating.');
      return;
    }
    const eligibility = PAGE.generationEligibility({ scan, cvText, action });
    if (!eligibility.ok) {
      setStatus('err', eligibility.reason);
      return;
    }
  } else if (!cvText || cvText.trim().length < 50) {
    setStatus('err', 'A candidate CV is needed before generating a tailored document. Upload a CV or read a CV page first.');
    return;
  }
  await loadAccount({ refresh: true });
  const blocked = generationBlocked();
  if (blocked) {
    setStatus('err', blocked);
    return;
  }
  const seq = (state.generationSeq || 0) + 1;
  state.generationSeq = seq;
  const startedAccount = state.accountEmail || state.email;
  state.generating = true;
  state.phase = 'GENERATING';
  setStatus('busy', 'Generating… Sovereign checks credits and plan access on the server.');
  render();
  try {
    let text = '';
    const generation = globalThis.SovereignGeneration;
    let prepared = null;
    if (action === 'create-proposal' || action === 'create-application') {
      prepared = generation.buildProposalPayload({
        title: scan.title,
        company: scan.company,
        location: scan.location,
        budget: scan.budget,
        jobDescription: scan.description,
        cvText,
        pageUrl: scan.url,
        skills: profilePayload().skills,
        experience: profilePayload().experience,
        hourlyRate: profilePayload().hourlyRate,
        deliverables: String(scan.structuredJob?.scope || '').split('\n').map((item) => item.trim()).filter((item) => item.length >= 8).slice(0, 5),
      });
      const reply = await withTimeout(chrome.runtime.sendMessage({
        type: 'GENERATE_PROPOSAL',
        payload: prepared.payload,
      }), 55000, 'Proposal generation timed out. Try again.');
      const interpreted = generation.interpretGenerationReply(reply, ['proposal', 'proposalText', 'coverLetter', 'text']);
      if (!interpreted.ok) throw new Error(interpreted.error);
      text = interpreted.text;
    } else {
      prepared = generation.buildCvPayload({
        action,
        targetRole: scan.title,
        targetCompany: scan.company,
        jobDescription: scan.description,
        cvText,
      });
      const reply = await withTimeout(chrome.runtime.sendMessage({
        type: 'GENERATE_CV',
        payload: prepared.payload,
      }), 65000, 'CV generation timed out. Try again.');
      const interpreted = generation.interpretGenerationReply(reply, ['cv', 'proposal', 'proposalText']);
      if (!interpreted.ok) throw new Error(interpreted.error);
      text = interpreted.text;
    }
    if (!generation.generationStillCurrent(seq, state.generationSeq, startedAccount, state.accountEmail || state.email)) return;
    state.document = { kind: action, text, at: Date.now(), truncated: prepared?.truncated === true };
    state.documentHidden = false;
    state.lastGeneration = action;
    state.phase = 'DOCUMENT_READY';
    $('documentText').value = text;
    setStatus('ok', prepared?.truncated
      ? 'Document ready. Some source text was shortened to the server limit before generation. Review it before you use it.'
      : 'Document ready. Review it before you use it.');
    await loadAccount({ refresh: true });
  } catch (err) {
    if (!globalThis.SovereignGeneration.generationStillCurrent(seq, state.generationSeq, startedAccount, state.accountEmail || state.email)) return;
    state.phase = 'ERROR';
    setStatus('err', globalThis.SovereignGeneration.classifyGenerationError(err?.message || err || 'Generation failed.'));
  } finally {
    state.generating = false;
    render();
  }
}

async function exportDocument(format) {
  const text = String($('documentText').value || state.document?.text || '').trim();
  if (!text) {
    setStatus('err', 'Generate a document before exporting.');
    return;
  }
  let watermarkFree = false;
  try {
    const reply = await chrome.runtime.sendMessage({ type: 'AUTHORIZE_DOWNLOAD' });
    watermarkFree = reply?.data?.watermarkFree === true;
  } catch {
    watermarkFree = false;
  }
  const writer = globalThis.SovereignDocumentExport;
  try {
    if (format === 'pdf') {
      const pdf = await writer.buildPdf(text, { watermark: !watermarkFree });
      writer.downloadBytes(pdf, 'sovereign-document.pdf', 'application/pdf');
    } else {
      writer.downloadBytes(writer.buildDocx(text, { watermark: !watermarkFree }), 'sovereign-document.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    }
    setStatus('ok', watermarkFree ? 'Download started.' : 'Download started with the Sovereign mark. The server decides watermark-free access.');
  } catch (err) {
    setStatus('err', String(err?.message || err || 'The document could not be exported.'));
  }
}

async function runPanelAction(action) {
  if (action === 'save') return saveOpportunity();
  if (action === 'queue') return addToApplyQueue();
  if (action === 'match-cv') return analyze(true);
  if (action === 'analyze-cv') {
    if (!scanIsCurrent() || state.scan.pageType !== 'cv') {
      setStatus('err', 'CV not found.');
      return;
    }
    state.localAnalysis = globalThis.SovereignAnalysis.analyzeScan(state.scan);
    state.phase = 'ANALYSIS_READY';
    setStatus('ok', 'CV analysis ready.');
    render();
    return;
  }
  if (action === 'optimize-cv-for-job') {
    if (!state.opportunity?.scan) {
      setStatus('err', 'Read and analyze a job first, then optimize the CV for that job.');
      return;
    }
    state.scan = state.opportunity.scan;
    return generateDocument('create-cv');
  }
  if (['create-cv', 'create-application', 'create-proposal', 'improve-cv'].includes(action)) {
    return generateDocument(action);
  }
}

function profilePayload() {
  const settings = state.settings || {};
  const skills = String(settings.skills || '').split(/[,|\n]+/).map((item) => item.trim()).filter((item) => item.length >= 2).slice(0, 24);
  return {
    skills,
    experience: settings.experience || settings.pastWins || '',
    profession: settings.profession || '',
    hourlyRate: settings.hourlyRate || '',
    portfolio: settings.portfolio || '',
    pastWins: settings.pastWins || '',
  };
}

function analysisFromResponses(scan, parsed, matched) {
  const required = []
    .concat(parsed?.requiredSkills || [])
    .concat(matched?.jobParsing?.requiredSkills || [])
    .map((item) => clip(item, 60))
    .filter(Boolean)
    .filter((item, index, all) => all.indexOf(item) === index)
    .slice(0, 12);
  const supported = (parsed?.matchedSkills || []).map((item) => clip(item, 80)).filter(Boolean);
  const missing = (parsed?.missingSkills || []).map((item) => clip(item, 80)).filter(Boolean);
  const gaps = []
    .concat(parsed?.gaps || [])
    .concat((matched?.gapAnalysis?.gaps || []).map((item) => item?.area || item?.detail || item))
    .map((item) => clip(item, 160))
    .filter(Boolean);
  const steps = (matched?.applicationTips || []).map((item) => clip(item, 180)).filter(Boolean);
  const unclear = [];
    if (!scan.budget) unclear.push('Compensation was not present on the extracted page.');
  if (!scan.company) unclear.push('Company or client was not present on the extracted page.');
  if (!scan.responsibilities) unclear.push('Responsibilities were not stated as a separate section.');
  if (!scan.qualifications) unclear.push('Qualifications were not stated as a separate section.');
  if (!required.length) unclear.push('The page did not state a clear required-skill list.');
  if (parsed?.onboardingRequired) unclear.push('A fit estimate needs skills saved on the Sovereign profile.');
  const score = parsed?.match_score ?? parsed?.matchScore ?? matched?.matchScore;
  const fitScore = parsed?.onboardingRequired || matched?.onboardingRequired || !Number.isFinite(Number(score))
    ? null
    : Number(score);
  return {
    url: scan.url,
    hash: scan.hash,
    tabId: scan.tabId,
    title: scan.title || parsed?.jobTitle || 'Analysis completed',
    summary: clip(parsed?.matchNarrative || parsed?.matchMessage || matched?.matchNarrative || scan.description, 500),
    requiredSkills: required,
    supported,
    partial: [],
    missing,
    unclear,
    gaps,
    steps: steps.length ? steps : ['Review the extracted requirements against your saved CV.', 'Open the full analysis in Sovereign before writing.'],
    fitScore,
  };
}

async function analyze(matchOnly) {
  if (state.analyzing) return;
  if (!jobScanReady()) {
    setStatus('err', state.scan?.pageType === 'cv'
      ? 'This page is a CV. Use Analyze CV or Match Against Opportunity. Opportunity analysis needs a job or project page.'
      : (state.scan?.stateLabel || 'Read the current page before analysis. A previous result is not reused.'));
    return;
  }
  if (matchOnly && !currentCvText() && !profilePayload().skills.length && !profilePayload().experience) {
    setStatus('err', 'No CV is available. Upload a CV or read a CV page before matching.');
    return;
  }
  const scan = state.scan;
  const seq = (state.analysisSeq || 0) + 1;
  state.analysisSeq = seq;
  state.analyzing = true;
  state.analysis = null;
  setStatus('busy', matchOnly ? 'Matching in progress…' : 'Analyzing opportunity…');
  showView('analysis');
  render();
  try {
    const profile = profilePayload();
    const parsedReply = await withTimeout(chrome.runtime.sendMessage({
      type: 'PARSE_DOM',
      payload: {
        pageText: scan.pageText,
        pageTitle: scan.title,
        pageUrl: scan.url,
        jobTitle: scan.title,
        jobDescription: scan.description,
        requiredSkills: scan.skills,
        budget: scan.budget,
        clientHistory: scan.company,
        structuredJob: {
          title: scan.title,
          description: scan.description,
          skills: scan.skills,
          budget: scan.budget,
          clientInfo: scan.company,
        },
        scoreOnly: true,
        ...profile,
      },
    }), 35000, 'Analysis timed out. Try again.');
    if (!parsedReply?.success) throw new Error(parsedReply?.error || 'Analysis failed.');
    if (parsedReply.data?.discarded) throw new Error(parsedReply.data.matchNarrative || 'This page could not be analyzed.');
    if (!PAGE.samePage(scan.url, currentUrl()) && scan.source !== 'manual') {
      throw new Error('The page changed during analysis. Read the current page again.');
    }
    let matched = null;
    const matchReply = await withTimeout(chrome.runtime.sendMessage({
      type: 'SMART_MATCH',
      payload: {
        jobDescription: scan.description,
        jobTitle: scan.title,
        requiredSkills: scan.skills,
        budget: scan.budget,
        clientHistory: scan.company,
        cvText: currentCvText(),
        ...profile,
      },
    }), 50000, 'Profile match timed out. Try again.');
    if (matchReply?.success) matched = matchReply.data;
    else if (matchOnly) throw new Error(matchReply?.error || 'Profile match failed.');
    if (!PAGE.acceptAsyncResult(seq, state.analysisSeq, scan.hash, state.scan?.hash) || !PAGE.samePage(scan.url, state.scan?.url)) {
      throw new Error('The page changed during analysis. The earlier result was discarded.');
    }
    state.analysis = analysisFromResponses(scan, parsedReply.data || {}, matched);
    state.opportunity = { scan: { ...scan }, analysis: { ...state.analysis } };
    state.matchShown = false;
    setStatus('ok', 'Analysis complete for the current page.');
    await loadAccount({ refresh: true });
  } catch (err) {
    if (seq === state.analysisSeq) state.analysis = null;
    const message = String(err?.message || err || 'Analysis failed.');
    setStatus('err', /session expired|sign in/i.test(message) ? 'Session expired. Sign in on Sovereign.' : message);
  } finally {
    state.analyzing = false;
    render();
  }
}

async function matchOpportunity() {
  const ready = PAGE.matchReadiness({
    signedIn: Boolean(state.email),
    opportunity: state.opportunity,
    cvText: currentCvText(),
    entitled: state.settings?.saasExpired ? false : undefined,
  });
  if (!ready.ok) {
    $('actionMsg').textContent = ready.reason;
    $('actionMsg').className = 'msg err';
    setStatus('err', ready.reason);
    return;
  }
  const opportunity = state.opportunity;
  const cvText = currentCvText();
  const seq = (state.analysisSeq || 0) + 1;
  state.analysisSeq = seq;
  state.matching = true;
  setStatus('busy', 'Matching in progress…');
  showView('analysis');
  render();
  try {
    const matchReply = await withTimeout(chrome.runtime.sendMessage({
      type: 'SMART_MATCH',
      payload: {
        jobDescription: opportunity.scan.description,
        jobTitle: opportunity.scan.title,
        requiredSkills: opportunity.scan.skills,
        budget: opportunity.scan.budget,
        clientHistory: opportunity.scan.company,
        cvText,
        ...profilePayload(),
      },
    }), 50000, 'Profile match timed out. Try again.');
    if (!matchReply?.success) throw new Error(matchReply?.error || 'Profile match failed.');
    if (seq !== state.analysisSeq || state.opportunity?.scan?.hash !== opportunity.scan.hash) {
      throw new Error('The opportunity changed during matching. The earlier result was discarded.');
    }
    const analysis = analysisFromResponses(opportunity.scan, {}, matchReply.data || {});
    const evidence = PAGE.evidenceFromCv(analysis.requiredSkills, cvText, analysis.supported);
    analysis.partial = evidence.partial;
    if (!analysis.missing.length) analysis.missing = evidence.missing;
    analysis.steps = [
      'Review supported, partial, and missing evidence against the CV you selected.',
      'Fit Score is an estimate of documented experience against the job requirements. It is not a hiring probability or a guarantee.',
    ];
    state.analysis = analysis;
    state.matchShown = true;
    setStatus('ok', 'CV match complete. Fit Score is an estimate, not a hiring decision.');
    await loadAccount({ refresh: true });
  } catch (err) {
    const message = String(err?.message || err || 'Matching failed.');
    $('actionMsg').textContent = message;
    $('actionMsg').className = 'msg err';
    setStatus('err', /credit|entitle|plan|access/i.test(message)
      ? 'Insufficient credits or entitlement. Sovereign checks access on the server.'
      : (/session expired|sign in/i.test(message) ? 'Session expired. Sign in on Sovereign.' : message));
  } finally {
    state.matching = false;
    render();
  }
}

async function handOff(payload, path) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await storageSet(STORE.HANDOFF, { id, at: Date.now(), ...payload });
  const url = `${SITE}${path}?handoff=${encodeURIComponent(id)}`;
  try {
    await chrome.tabs.create({ url });
  } catch {
    window.open(url, '_blank', 'noopener');
  }
}

function jobPayload() {
  const scan = state.scan;
  return {
    title: scan.title,
    description: scan.description,
    skills: scan.skills,
    budget: scan.budget,
    client: scan.company,
    location: scan.location,
    url: scan.url,
  };
}

function generationBlocked() {
  if (!state.email) return 'Sign in on Sovereign before a paid writing action.';
  if (state.settings?.saasExpired) return 'This subscription is expired or inactive. Open billing in Sovereign.';
  return '';
}

async function openJob(intent, path) {
  if (!jobScanReady()) {
    setStatus('err', 'Read a job or project page before opening it in Sovereign.');
    return;
  }
  if (intent === 'proposal' || intent === 'cover-letter' || intent === 'optimize-cv') {
    await loadAccount({ refresh: true });
    const blocked = generationBlocked();
    if (blocked) {
      $('actionMsg').textContent = `${blocked} Expected cost: 20 credits. Sovereign checks the balance on the server.`;
      $('actionMsg').className = 'msg err';
      setStatus('err', blocked);
      return;
    }
    $('actionMsg').textContent = state.settings?.canGenerate === false
      ? 'Expected cost: 20 credits. Sovereign reports this account may not be able to generate. The server makes the final credit and plan check.'
      : 'Expected cost: 20 credits. Sovereign checks the balance and applies the charge on the server.';
    $('actionMsg').className = 'msg';
  }
  await handOff({
    kind: 'job',
    intent,
    job: jobPayload(),
    cv: state.personalCv ? { name: state.personalCv.name, text: state.personalCv.text } : null,
  }, path);
  setStatus('ok', 'Opened in Sovereign with this page.');
}

async function openCvAction(intent, path) {
  if (!scanIsCurrent() || state.scan.pageType !== 'cv' || state.scan.state !== 'extracted') {
    setStatus('err', 'Read a CV page before using this action.');
    return;
  }
  if (intent === 'improve') {
    await loadAccount({ refresh: true });
    const blocked = generationBlocked();
    if (blocked) {
      setStatus('err', blocked);
      return;
    }
  }
  await handOff({
    kind: 'cv',
    intent,
    cv: { name: state.scan.title || 'CV page', text: state.scan.description },
  }, path);
  setStatus('ok', 'Opened in Sovereign with this CV.');
}

function opportunityWritePayload() {
  const description = String(state.scan.description || '').trim().slice(0, 8000);
  return {
    pageUrl: state.scan.url,
    pageTitle: state.scan.title,
    jobDescription: description,
    skills: state.scan.skills,
    company: state.scan.company,
    budget: state.scan.budget,
  };
}

async function loadSavedOpportunities() {
  if (!state.email) {
    state.savedItems = [];
    return;
  }
  try {
    const reply = await withTimeout(chrome.runtime.sendMessage({ type: 'LIST_SAVED_OPPORTUNITIES' }), 15000, 'Saved opportunities could not be loaded.');
    state.savedItems = reply?.success && Array.isArray(reply.data?.items) ? reply.data.items : [];
  } catch {
    state.savedItems = [];
  }
}

async function saveOpportunity() {
  if (state.saving) return;
  if (!jobScanReady()) {
    setStatus('err', 'Read a job or project page before saving it.');
    return;
  }
  if (!state.email) {
    $('queueMsg').textContent = 'Authentication required. Sign in on Sovereign before saving an opportunity.';
    $('queueMsg').className = 'msg err';
    setStatus('err', 'Authentication required.');
    return;
  }
  state.saving = true;
  render();
  try {
    const reply = await withTimeout(chrome.runtime.sendMessage({
      type: 'SAVE_OPPORTUNITY',
      payload: opportunityWritePayload(),
    }), 25000, 'Saving timed out. Try again.');
    if (!reply?.success) throw new Error(reply?.error || 'Sovereign did not save this opportunity.');
    if (!reply.data?.saved) {
      $('queueMsg').textContent = reply.data?.message || 'Sovereign did not confirm that this opportunity was saved.';
      $('queueMsg').className = 'msg err';
      setStatus('err', 'The opportunity was not saved.');
    } else {
      $('queueMsg').textContent = reply.data.message || 'Saved to your application pipeline. This was not added to the Apply Queue.';
      $('queueMsg').className = 'msg ok';
      setStatus('ok', 'Opportunity saved to the application pipeline.');
      await loadSavedOpportunities();
    }
  } catch (err) {
    const message = String(err?.message || err);
    $('queueMsg').textContent = /session expired|sign in/i.test(message) ? 'Session expired. Sign in on Sovereign.' : message;
    $('queueMsg').className = 'msg err';
  } finally {
    state.saving = false;
    render();
  }
}

async function addToApplyQueue() {
  if (state.saving) return;
  if (!jobScanReady()) {
    setStatus('err', 'Read a job or project page before adding it to the Apply Queue.');
    return;
  }
  if (!state.email) {
    $('queueMsg').textContent = 'Authentication required. Sign in on Sovereign before using the Apply Queue.';
    $('queueMsg').className = 'msg err';
    setStatus('err', 'Authentication required.');
    return;
  }
  state.saving = true;
  render();
  try {
    const reply = await withTimeout(chrome.runtime.sendMessage({
      type: 'ADD_APPLY_QUEUE',
      payload: opportunityWritePayload(),
    }), 25000, 'Apply Queue timed out. Try again.');
    if (!reply?.success) throw new Error(reply?.error || 'Sovereign did not add this opportunity to the Apply Queue.');
    if (!reply.data?.queued) {
      $('queueMsg').textContent = reply.data?.message || 'Sovereign did not confirm the Apply Queue entry.';
      $('queueMsg').className = 'msg err';
      setStatus('err', 'The opportunity was not added to the Apply Queue.');
    } else {
      const status = String(reply.data.status || 'pending');
      $('queueMsg').textContent = `${reply.data.message || 'Added to the Apply Queue.'} Status: ${status}. No application was submitted.`;
      $('queueMsg').className = 'msg ok';
      setStatus('ok', `Apply Queue status: ${status}.`);
    }
  } catch (err) {
    const message = String(err?.message || err);
    $('queueMsg').textContent = /session expired|sign in/i.test(message) ? 'Session expired. Sign in on Sovereign.' : message;
    $('queueMsg').className = 'msg err';
  } finally {
    state.saving = false;
    render();
  }
}

function allowedFile(file) {
  const ext = String(file?.name || '').split('.').pop()?.toLowerCase() || '';
  return ['pdf', 'docx'].includes(ext);
}

async function readCv(file) {
  if (!allowedFile(file)) throw new Error(`${file.name}: use a PDF or DOCX file.`);
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name}: larger than 10 MB.`);
  const text = await withTimeout(extractDroppedFile(file), 15000, `${file.name} took too long to read.`);
  if (String(text || '').trim().length < 40) throw new Error(`${file.name}: no readable text found.`);
  return String(text).trim().slice(0, 12000);
}

async function handlePersonalFiles(fileList) {
  const file = Array.from(fileList || [])[0];
  if (!file) return;
  $('uploadMsg').textContent = `Reading ${file.name}…`;
  try {
    const text = await readCv(file);
    state.personalCv = { name: file.name, text, at: Date.now() };
    await storageSet(STORE.DEFAULT_CV, state.personalCv);
    $('uploadMsg').textContent = 'CV saved on this device.';
    $('uploadMsg').className = 'msg ok';
  } catch (err) {
    $('uploadMsg').textContent = String(err?.message || err);
    $('uploadMsg').className = 'msg err';
  }
  render();
}

async function handleAgencyFiles(fileList) {
  if (!agencyAllowed()) return;
  const files = Array.from(fileList || []).slice(0, MAX_CANDIDATE_FILES);
  const errors = [];
  for (const file of files) {
    try {
      const text = await readCv(file);
      state.candidates.push({ name: file.name, size: file.size, text });
    } catch (err) {
      errors.push(String(err?.message || err));
    }
  }
  await storageSet(STORE.CANDIDATE_UPLOADS, state.candidates);
  $('agencyMsg').textContent = errors.length ? errors.join(' ') : `${state.candidates.length} CV file${state.candidates.length === 1 ? '' : 's'} ready.`;
  $('agencyMsg').className = errors.length ? 'msg err' : 'msg ok';
  render();
}

function splitCvBlocks(text) {
  return PAGE.splitCvBlocks(text);
}

async function readCvs() {
  if (!agencyAllowed()) {
    setStatus('err', 'Agency access is not available for this account.');
    return;
  }
  setStatus('busy', 'Reading CVs on the current page…');
  try {
    const reply = await withTimeout(chrome.runtime.sendMessage({ type: 'SCRAPE_ACTIVE_TAB' }), 12000, 'The page took too long to read.');
    if (!reply?.success || !reply.data) throw new Error(reply?.error || 'Could not read this page.');
    const text = String(reply.data.pageText || reply.data.jobDescription || '');
    const split = splitCvBlocks(text);
    const blocks = Array.isArray(split?.blocks) ? split.blocks : [];
    if (!blocks.length) throw new Error(split?.reason || 'No readable CV text on this page.');
    state.screenCvs = blocks.map((block, index) => ({ name: block.name || `CV ${index + 1}`, text: block.text }));
    if (split.uncertain) {
      setStatus('err', split.reason || 'CV boundaries were unclear. Select or upload the intended CV before review.');
    } else {
      setStatus('ok', blocks.length > 1
        ? `${blocks.length} CV candidates were separated. Review stays in Sovereign.`
        : 'CV text read from the current page. Review stays in Sovereign.');
    }
  } catch (err) {
    state.screenCvs = [];
    setStatus('err', String(err?.message || err));
  }
  render();
}

async function openCvs() {
  if (!agencyAllowed()) return;
  const candidates = [...state.screenCvs, ...state.candidates].filter((item) => String(item.text || '').trim().length >= 40);
  if (!candidates.length) {
    setStatus('err', 'Read a CV page or upload candidate CVs first.');
    return;
  }
  await handOff({ kind: 'candidates', candidates }, '/dashboard/evaluator');
  setStatus('ok', 'Opened CV review in Sovereign.');
}

async function loadAccount({ refresh = false } = {}) {
  const [settings, session] = await Promise.all([
    storageGet(STORE.SETTINGS, {}),
    storageGet(STORE.SESSION, null),
  ]);
  state.settings = settings || {};
  state.email = String(session?.email || '').trim().toLowerCase();
  if (state.accountEmail && state.email && state.accountEmail !== state.email) clearPrivateSession('Account changed. Saved CV and generated documents were cleared.');
  state.accountEmail = state.email;
  if (refresh && session?.accessToken) {
    try {
      const reply = await withTimeout(
        chrome.runtime.sendMessage({ type: 'FETCH_ME', accessToken: session.accessToken }),
        8000,
        'Could not refresh the account.',
      );
      if (!reply?.success) throw new Error(reply?.error || 'Could not refresh the account.');
      state.settings = await storageGet(STORE.SETTINGS, {});
      state.email = String(reply.data?.email || state.email).trim().toLowerCase();
    } catch (err) {
      if (/sign in|session expired/i.test(String(err?.message || err))) {
        state.email = '';
        state.settings = {};
        clearPrivateSession('Session expired. Sign in on Sovereign.');
      }
    }
  }
  if (!agencyAllowed() && state.view === 'agency') state.view = 'home';
  render();
}

async function signOut() {
  await chrome.runtime.sendMessage({ type: 'LOGOUT' });
  state.email = '';
  state.settings = {};
  clearPrivateSession();
  state.analysis = null;
  state.localAnalysis = null;
  state.document = null;
  state.opportunity = null;
  setStatus('ok', 'Signed out of the extension. Sign out on Sovereign as well if that site is still open.');
  render();
}

function bindDrop(dropId, inputId, handler) {
  const drop = $(dropId);
  const input = $(inputId);
  drop.addEventListener('click', () => input.click());
  drop.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      input.click();
    }
  });
  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    drop.classList.remove('over');
    void handler(event.dataTransfer?.files);
  });
  input.addEventListener('change', () => {
    const files = input.files;
    void Promise.resolve(handler(files)).finally(() => { input.value = ''; });
  });
}

async function boot() {
  $('nav').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-view]');
    if (button) showView(button.dataset.view);
  });
  $('homeRead').addEventListener('click', () => { void readPage(); });
  $('scan').addEventListener('click', () => { void readPage(); });
  $('homeAnalyze').addEventListener('click', () => { void analyze(false); });
  $('analyze').addEventListener('click', () => { void analyze(false); });
  $('matchCv').addEventListener('click', () => { void analyze(true); });
  $('useManual').addEventListener('click', useManualText);
  $('openProposal').addEventListener('click', () => { void openJob('proposal', '/dashboard'); });
  $('openCover').addEventListener('click', () => { void openJob('cover-letter', '/dashboard'); });
  $('openAnalysis').addEventListener('click', () => { void openJob('analysis', '/dashboard'); });
  $('openCv').addEventListener('click', () => {
    if (scanIsCurrent() && state.scan.pageType === 'cv') void openCvAction('improve', '/cv-builder');
    else void openJob('optimize-cv', '/cv-builder');
  });
  $('analyzeCv').addEventListener('click', () => { void openCvAction('analyze', '/cv-analyzer'); });
  $('matchOpportunity').addEventListener('click', () => { void matchOpportunity(); });
  $('openBuilder').addEventListener('click', () => {
    void chrome.tabs.create({ url: `${SITE}/cv-builder` }).catch(() => window.open(`${SITE}/cv-builder`, '_blank', 'noopener'));
  });
  $('saveQueue').addEventListener('click', () => { void saveOpportunity(); });
  $('addQueue').addEventListener('click', () => { void addToApplyQueue(); });
  $('actionButtons').addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (button) void runPanelAction(button.getAttribute('data-action'));
  });
  $('opportunityChoices').addEventListener('click', (event) => {
    const button = event.target.closest('[data-opportunity]');
    if (!button || !state.scan?.opportunities) return;
    const item = state.scan.opportunities[Number(button.getAttribute('data-opportunity'))];
    if (!item) return;
    const previewText = String(item.text || item.excerpt || '').trim();
    if (previewText.length >= 40) {
      state.generationSeq = (state.generationSeq || 0) + 1;
      state.document = null;
      state.analysis = null;
      if ($('documentText')) $('documentText').value = '';
      void chrome.runtime.sendMessage({
        type: 'SET_ACTIVE_LISTING',
        listing: { id: item.id, title: item.title, url: item.url || '' },
      }).catch(() => {});
      const raw = {
        pageUrl: state.scan.url,
        pageTitle: item.title,
        jobTitle: item.title,
        jobDescription: previewText,
        pageText: previewText,
        requiredSkills: item.skillTags || [],
        budget: item.budget || '',
        clientHistory: item.company || '',
        host: state.scan.host,
        tabId: state.scan.tabId,
        pageType: state.scan.pageType,
        listingSource: item.complete ? 'listing' : 'feed-preview',
        listingComplete: item.complete === true,
        selectedListing: { id: item.id, title: item.title, url: item.url || '', complete: item.complete === true },
        skillTags: item.skillTags || [],
        skillsSource: (item.skillTags || []).length ? 'skill-tags' : 'none',
        listingId: item.id,
        hash: `${state.scan.url}|${item.id}|${item.title}|${previewText.slice(0, 400)}`,
        extractedAt: Date.now(),
        structuredJob: {
          title: item.title,
          company: item.company || '',
          location: item.location || '',
          budget: item.budget || '',
          description: previewText,
          skills: item.skillTags || [],
          skillTags: item.skillTags || [],
          skillsSource: (item.skillTags || []).length ? 'skill-tags' : 'none',
          listingSource: item.complete ? 'listing' : 'feed-preview',
          listingComplete: item.complete === true,
          selectedListingId: item.id,
        },
        opportunities: state.scan.opportunities,
        needsSelection: false,
      };
      state.scan = buildScan(raw, 'page');
      state.localAnalysis = globalThis.SovereignAnalysis.analyzeScan(state.scan);
      state.phase = state.scan.state === 'extracted' ? 'ANALYSIS_READY' : 'CONTENT_DETECTED';
      setStatus(state.scan.state === 'extracted' ? 'ok' : '', `Selected listing: ${item.title}. ${state.scan.stateLabel || ''}`.trim());
      render();
      return;
    }
    if (item.url && /^https?:\/\//i.test(item.url)) {
      void chrome.tabs.create({ url: item.url }).catch(() => window.open(item.url, '_blank', 'noopener'));
      setStatus('', 'Open the selected opportunity, then read that page.');
      return;
    }
    setStatus('err', 'Complete job description not found. Open the selected opportunity, then read that page.');
  });
  $('copyDocument').addEventListener('click', async () => {
    const text = String($('documentText').value || '');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setStatus('ok', 'Document copied.');
    } catch {
      setStatus('err', 'The document could not be copied.');
    }
  });
  $('documentText').addEventListener('input', () => {
    if (state.document) state.document.text = $('documentText').value;
  });
  $('regenerateDocument').addEventListener('click', () => {
    if (state.lastGeneration) void generateDocument(state.lastGeneration);
  });
  $('exportPdf').addEventListener('click', () => { void exportDocument('pdf'); });
  $('exportDocx').addEventListener('click', () => { void exportDocument('docx'); });
  $('backToAnalysis').addEventListener('click', () => {
    state.documentHidden = true;
    state.phase = state.localAnalysis ? 'ANALYSIS_READY' : 'IDLE';
    render();
  });
  $('savedList').addEventListener('click', (event) => {
    const button = event.target.closest('[data-reopen]');
    const url = button?.getAttribute('data-reopen') || '';
    if (!/^https?:\/\//i.test(url)) return;
    void chrome.tabs.create({ url }).catch(() => window.open(url, '_blank', 'noopener'));
  });
  $('refreshAccount').addEventListener('click', () => { void loadAccount({ refresh: true }); });
  $('settingsRefresh').addEventListener('click', () => { void loadAccount({ refresh: true }); });
  $('signOut').addEventListener('click', () => { void signOut(); });
  $('scanCvs').addEventListener('click', () => { void readCvs(); });
  $('openCvs').addEventListener('click', () => { void openCvs(); });
  $('uploadRows').addEventListener('click', async (event) => {
    if (!event.target.closest('[data-remove-cv]')) return;
    state.personalCv = null;
    await storageSet(STORE.DEFAULT_CV, null);
    render();
  });
  $('cvRows').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-remove-agency]');
    if (!button) return;
    const index = Number(button.getAttribute('data-remove-agency'));
    const combined = [...state.screenCvs, ...state.candidates];
    combined.splice(index, 1);
    state.screenCvs = [];
    state.candidates = combined;
    await storageSet(STORE.CANDIDATE_UPLOADS, state.candidates);
    render();
  });
  bindDrop('drop', 'file', handlePersonalFiles);
  bindDrop('agencyDrop', 'agencyFile', handleAgencyFiles);

  const savedCv = await storageGet(STORE.DEFAULT_CV, null);
  if (savedCv && String(savedCv.text || '').trim().length >= 20) {
    state.personalCv = { name: savedCv.name || 'Saved CV', text: savedCv.text, at: savedCv.at };
  }
  const savedCandidates = await storageGet(STORE.CANDIDATE_UPLOADS, []);
  state.candidates = Array.isArray(savedCandidates) ? savedCandidates.filter((item) => item?.text) : [];
  $('versionMeta').textContent = `Extension ${typeof EXTENSION_VERSION === 'string' ? EXTENSION_VERSION : '1.10.0'}`;

  await loadAccount({ refresh: true });
  await loadSavedOpportunities();
  await identifyPage();

  try {
    chrome.tabs.onActivated.addListener(() => { void identifyPage(); });
    chrome.tabs.onUpdated.addListener((_id, info) => {
      if (info.url || info.status === 'complete') void identifyPage();
    });
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === 'PAGE_IDENTITY_CHANGED') void identifyPage();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[STORE.DEFAULT_CV]) {
        const next = changes[STORE.DEFAULT_CV].newValue;
        state.personalCv = next && String(next.text || '').trim().length >= 20 ? next : null;
      }
      if (changes[STORE.CANDIDATE_UPLOADS]) {
        const next = changes[STORE.CANDIDATE_UPLOADS].newValue;
        state.candidates = Array.isArray(next) ? next.filter((item) => item?.text) : [];
      }
      if (changes[STORE.SESSION]) {
        const previous = String(changes[STORE.SESSION].oldValue?.email || state.accountEmail || '').trim().toLowerCase();
        const next = String(changes[STORE.SESSION].newValue?.email || '').trim().toLowerCase();
        if (!next || (previous && next && previous !== next)) clearPrivateSession('Account changed. Saved CV and generated documents were cleared.');
        state.accountEmail = next;
      }
      if (changes[STORE.DEFAULT_CV] && !changes[STORE.DEFAULT_CV].newValue) state.personalCv = null;
      if (changes[STORE.SETTINGS] || changes[STORE.SESSION] || changes[STORE.DEFAULT_CV] || changes[STORE.CANDIDATE_UPLOADS]) {
        void loadAccount();
      }
    });
    window.addEventListener('focus', () => { void loadAccount({ refresh: true }); void identifyPage(); });
    window.setInterval(() => { void identifyPage(); }, 1500);
    chrome.tabs.onRemoved.addListener(() => { void identifyPage(); });
  } catch { /* not running as an extension */ }
}

void boot();

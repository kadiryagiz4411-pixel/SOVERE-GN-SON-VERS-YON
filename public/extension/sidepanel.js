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

function scanIsCurrent() {
  return Boolean(state.scan && PAGE.resultBelongsToPage(state.scan, currentUrl(), state.scan.hash) && PAGE.samePage(state.scan.url, currentUrl()));
}

function analysisIsCurrent() {
  return Boolean(state.analysis && scanIsCurrent() && state.analysis.hash === state.scan.hash && PAGE.samePage(state.analysis.url, currentUrl()));
}

function clearWork(reason) {
  state.scan = null;
  state.analysis = null;
  state.screenCvs = [];
  if (reason) setStatus('', reason);
  render();
}

function showView(view) {
  const allowed = view === 'agency' ? agencyAllowed() : true;
  state.view = allowed ? view : 'home';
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
  $('orgName').textContent = settings.orgName || 'Organization confirmed by Sovereign';
  $('orgMeta').textContent = [
    settings.orgRole ? `Role: ${settings.orgRole}` : 'Role was not returned for this account.',
    settings.orgName ? settings.orgName : 'No organization name was returned.',
  ].join(' · ');
}

function renderPage() {
  const url = currentUrl();
  $('homeUrl').textContent = url || 'No readable page is active.';
  $('pageUrl').textContent = url;
  $('analysisUrl').textContent = analysisIsCurrent() ? state.analysis.url : (scanIsCurrent() ? state.scan.url : url);
  if (!scanIsCurrent()) {
    $('pageTitle').textContent = state.page?.title || 'No page read yet';
    $('pageState').textContent = state.page?.restricted
      ? 'Unsupported page. This browser page cannot be read.'
      : 'Page detected. Content has not been extracted.';
    $('pageSkills').innerHTML = '';
    $('pageExcerpt').textContent = '';
    $('pageFacts').textContent = '';
  } else {
    const scan = state.scan;
    $('pageTitle').textContent = scan.title || 'Untitled page';
    $('pageState').textContent = scan.stateLabel;
    $('pageSkills').innerHTML = (scan.skills || []).slice(0, 8).map((skill) => `<span>${escapeHtml(skill)}</span>`).join('');
    $('pageExcerpt').textContent = scan.description ? scan.description.slice(0, 700) : '';
    $('pageFacts').textContent = [scan.company, scan.budget, scan.location, scan.employmentType, scan.qualifications, scan.responsibilities]
      .filter(Boolean)
      .join(' · ');
  }
  const canAnalyze = scanIsCurrent() && state.scan.state === 'extracted' && !state.analyzing;
  $('homeAnalyze').disabled = !canAnalyze;
  $('analyze').disabled = !canAnalyze;
  $('matchCv').disabled = !canAnalyze;
  $('saveQueue').disabled = !canAnalyze || state.saving;
  $('addQueue').disabled = !canAnalyze || state.saving;
  $('openProposal').disabled = !scanIsCurrent();
  $('openCover').disabled = !scanIsCurrent();
  $('openCv').disabled = !scanIsCurrent();
  $('openAnalysis').disabled = !analysisIsCurrent();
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

function render() {
  renderAccount();
  renderPage();
  renderAnalysis();
  renderUploads();
  showView(state.view);
}

async function identifyPage() {
  try {
    const reply = await withTimeout(chrome.runtime.sendMessage({ type: 'GET_ACTIVE_PAGE' }), 4000, 'Could not identify the active tab.');
    if (!reply?.success) throw new Error(reply?.error || 'Could not identify the active tab.');
    const next = reply.data || {};
    const changed = !state.page || !PAGE.samePage(state.page.url, next.url);
    state.page = next;
    if (changed) {
      state.scan = null;
      state.analysis = null;
      state.screenCvs = [];
    }
    if (next.restricted) setStatus('err', 'Unsupported page. This browser page cannot be read.');
    else if (!state.scan) setStatus('', 'Page detected. Press Read current page to extract it.');
    render();
  } catch (err) {
    setStatus('err', String(err?.message || err));
  }
}

function buildScan(raw, source) {
  const structured = raw?.structuredJob || {};
  const description = String(raw?.jobDescription || structured.description || raw?.pageText || '').trim().slice(0, 12000);
  const hints = PAGE.structuredHints(description);
  const support = source === 'manual'
    ? (description.length >= 80
      ? { state: 'extracted', reason: '' }
      : { state: 'insufficient', reason: 'Paste at least a short job description before analysis.' })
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
    responsibilities: hints.responsibilities,
    qualifications: hints.qualifications,
    employmentType: hints.employmentType,
    url: String(raw?.pageUrl || currentUrl()),
    hash: String(raw?.hash || `${source}|${description.length}|${raw?.pageUrl || currentUrl()}`),
    pageText: description,
  };
}

async function readPage() {
  if (state.analyzing) return;
  setStatus('busy', 'Reading the current page…');
  state.scan = null;
  state.analysis = null;
  render();
  try {
    await identifyPage();
    if (state.page?.restricted) throw new Error('Unsupported page. This browser page cannot be read.');
    const reply = await withTimeout(
      chrome.runtime.sendMessage({ type: 'SCRAPE_ACTIVE_TAB' }),
      12000,
      'The page took too long to read. Try again.',
    );
    if (!reply?.success || !reply.data) throw new Error(reply?.error || 'Could not read this page.');
    if (state.page?.url && reply.data.pageUrl && !PAGE.samePage(state.page.url, reply.data.pageUrl)) {
      throw new Error('The active page changed during the read. Read it again.');
    }
    const scan = buildScan(reply.data, 'page');
    if (state.page?.url && !PAGE.samePage(state.page.url, scan.url)) {
      throw new Error('The extracted page does not match the active tab.');
    }
    state.scan = scan;
    if (scan.state === 'extracted') setStatus('ok', 'Content extracted from the current page.');
    else setStatus('err', scan.stateLabel);
    showView('page');
    render();
  } catch (err) {
    state.scan = null;
    state.analysis = null;
    setStatus('err', String(err?.message || err || 'The page could not be read.'));
    render();
  }
}

function useManualText() {
  const text = String($('manualText').value || '').trim();
  const scan = buildScan({
    pageUrl: currentUrl() || 'manual:pasted-text',
    pageTitle: 'Pasted job text',
    jobTitle: 'Pasted job text',
    jobDescription: text,
    pageText: text,
    hash: `manual|${text.length}|${currentUrl()}`,
  }, 'manual');
  state.scan = scan;
  state.analysis = null;
  setStatus(scan.state === 'extracted' ? 'ok' : 'err', scan.stateLabel);
  render();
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
  if (!required.length) unclear.push('The page did not state a clear required-skill list.');
  if (parsed?.onboardingRequired) unclear.push('A fit estimate needs skills saved on the Sovereign profile.');
  const score = parsed?.match_score ?? parsed?.matchScore ?? matched?.matchScore;
  const fitScore = parsed?.onboardingRequired || matched?.onboardingRequired || !Number.isFinite(Number(score))
    ? null
    : Number(score);
  return {
    url: scan.url,
    hash: scan.hash,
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
  if (!scanIsCurrent() || state.scan.state !== 'extracted') {
    setStatus('err', 'Read the current page before analysis. A previous result is not reused.');
    return;
  }
  const scan = state.scan;
  state.analyzing = true;
  state.analysis = null;
  setStatus('busy', matchOnly ? 'Matching your saved profile…' : 'Analysis in progress…');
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
        cvText: state.personalCv?.text || '',
        ...profile,
      },
    }), 50000, 'Profile match timed out. Try again.');
    if (matchReply?.success) matched = matchReply.data;
    else if (matchOnly) throw new Error(matchReply?.error || 'Profile match failed.');
    if (!PAGE.samePage(scan.url, state.scan?.url) || state.scan?.hash !== scan.hash) {
      throw new Error('The page changed during analysis. The earlier result was discarded.');
    }
    state.analysis = analysisFromResponses(scan, parsedReply.data || {}, matched);
    setStatus('ok', 'Analysis completed for the current page.');
    await loadAccount({ refresh: true });
  } catch (err) {
    state.analysis = null;
    setStatus('err', String(err?.message || err || 'Analysis failed.'));
  } finally {
    state.analyzing = false;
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

async function openJob(intent, path) {
  if (!scanIsCurrent() || state.scan.state !== 'extracted') {
    setStatus('err', 'Read the current page before opening it in Sovereign.');
    return;
  }
  await handOff({
    kind: 'job',
    intent,
    job: jobPayload(),
    cv: state.personalCv ? { name: state.personalCv.name, text: state.personalCv.text } : null,
  }, path);
  setStatus('ok', 'Opened in Sovereign with this page.');
}

async function saveOpportunity() {
  if (state.saving) return;
  if (!scanIsCurrent() || state.scan.state !== 'extracted') {
    setStatus('err', 'Read the current page before saving it.');
    return;
  }
  if (!state.email) {
    $('queueMsg').textContent = 'Sign in on Sovereign before saving to Apply Queue.';
    $('queueMsg').className = 'msg err';
    return;
  }
  state.saving = true;
  render();
  try {
    const reply = await withTimeout(chrome.runtime.sendMessage({
      type: 'SAVE_OPPORTUNITY',
      payload: {
        pageUrl: state.scan.url,
        pageTitle: state.scan.title,
        pageText: state.scan.description,
        skills: state.scan.skills,
      },
    }), 25000, 'Saving timed out. Try again.');
    if (!reply?.success) throw new Error(reply?.error || 'Sovereign did not save this opportunity.');
    const persisted = Number(reply.data?.persisted || 0);
    if (persisted < 1) {
      $('queueMsg').textContent = reply.data?.upgradeHint || reply.data?.searchMessage || 'Sovereign did not confirm that this opportunity was saved.';
      $('queueMsg').className = 'msg err';
      setStatus('err', 'The opportunity was not saved.');
    } else {
      $('queueMsg').textContent = 'Saved to your Sovereign Apply Queue.';
      $('queueMsg').className = 'msg ok';
      setStatus('ok', 'Saved to Apply Queue.');
    }
  } catch (err) {
    $('queueMsg').textContent = String(err?.message || err);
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
  const clean = String(text || '').replace(/\r/g, '').trim();
  if (clean.length < 80) return [];
  return [clean.slice(0, 12000)];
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
    const blocks = splitCvBlocks(text);
    if (!blocks.length) throw new Error('No readable CV text on this page.');
    state.screenCvs = blocks.map((block, index) => ({ name: `CV ${index + 1}`, text: block }));
    setStatus('ok', 'CV text read from the current page. Review stays in Sovereign.');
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
        setStatus('err', 'Session expired. Sign in on Sovereign.');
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
  state.personalCv = null;
  state.candidates = [];
  state.screenCvs = [];
  state.analysis = null;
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
  $('openCv').addEventListener('click', () => { void openJob('optimize-cv', '/cv-builder'); });
  $('saveQueue').addEventListener('click', () => { void saveOpportunity(); });
  $('addQueue').addEventListener('click', () => { void saveOpportunity(); });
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
  $('versionMeta').textContent = `Extension ${typeof EXTENSION_VERSION === 'string' ? EXTENSION_VERSION : '1.9.0'}`;

  await loadAccount({ refresh: true });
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
      if (changes[STORE.SETTINGS] || changes[STORE.SESSION] || changes[STORE.DEFAULT_CV] || changes[STORE.CANDIDATE_UPLOADS]) {
        void loadAccount();
      }
    });
    window.addEventListener('focus', () => { void loadAccount({ refresh: true }); void identifyPage(); });
  } catch { /* not running as an extension */ }
}

void boot();

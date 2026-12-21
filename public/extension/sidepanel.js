/**
 * Sovereign side panel: scan the active screen and keep CVs ready.
 * Proposals and CV reviews are written in the web app, never here.
 * Nothing on the host page is filled in or submitted.
 */
const SITE = typeof API_BASE_URL === 'string' ? canonicalizeApiBase(API_BASE_URL) : 'https://sovereignapp.pro';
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
  settings: {},
  email: '',
  mode: 'b2c',
  scanning: false,
  job: null,
  screenCvs: [],
  personalCv: null,
  candidates: [],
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
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return fallback;
}

async function storageSet(key, value) {
  try {
    await chrome.storage.local.set({ [key]: value });
    return;
  } catch { /* fall through */ }
  localStorage.setItem(key, JSON.stringify(value));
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

function canUseAgency() {
  const s = state.settings || {};
  const allow = typeof ADMIN_EMAILS !== 'undefined' ? ADMIN_EMAILS : [];
  if (s.isAdmin === true || allow.includes(state.email)) return true;
  if (s.b2bAccess === true || s.b2bAccessState === 'granted') return true;
  const plan = `${s.planType || ''} ${s.workspace || ''}`.toLowerCase();
  return /enterprise|agency|b2b/.test(plan);
}

function setStatus(kind, text) {
  const el = $('status');
  el.classList.toggle('ok', kind === 'ok');
  el.classList.toggle('busy', kind === 'busy');
  el.classList.toggle('err', kind === 'err');
  $('statusText').textContent = text;
}

function setSteps(active) {
  const order = ['read', 'extract', 'check'];
  const list = $('steps');
  list.hidden = active === null;
  const at = order.indexOf(active);
  list.querySelectorAll('li').forEach((li) => {
    const idx = order.indexOf(li.dataset.step);
    li.classList.toggle('done', active === 'done' || (at >= 0 && idx < at));
    li.classList.toggle('active', idx === at);
  });
}

function setUploadMsg(kind, text) {
  const el = $('uploadMsg');
  el.textContent = text || '';
  el.classList.toggle('ok', kind === 'ok');
  el.classList.toggle('err', kind === 'err');
}

/* ── Workspace ───────────────────────────────────────────────────────────── */

function applyMode() {
  const agency = canUseAgency();
  if (!agency) state.mode = 'b2c';
  const b2b = state.mode === 'b2b';
  const switchEl = $('workspaceSwitch');
  switchEl.querySelector('[data-mode="b2b"]').hidden = !agency;
  switchEl.hidden = !agency;
  switchEl.querySelectorAll('button').forEach((btn) => {
    const on = btn.dataset.mode === state.mode;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $('lead').textContent = b2b ? 'Scan CVs on screen.' : 'Scan an Upwork job.';
  $('leadSub').textContent = b2b
    ? 'Sovereign reads every CV it can see. Each CV opens as a document report in your workspace.'
    : 'Sovereign reads the page. You write the proposal in your workspace.';
  $('uploadLabel').textContent = b2b ? 'Candidate CVs' : 'Your CV';
  $('dropTitle').textContent = b2b ? 'Upload candidate CVs' : (state.personalCv ? 'Replace your CV' : 'Upload your CV');
  $('file').multiple = b2b;
  $('jobResult').hidden = b2b || !state.job;
  $('cvResult').hidden = !b2b || !state.screenCvs.length;
  setUploadMsg('', '');
  renderUploads();
  void describeActiveTab();
}

async function setMode(mode) {
  const next = mode === 'b2b' && canUseAgency() ? 'b2b' : 'b2c';
  state.mode = next;
  const settings = await storageGet(STORE.SETTINGS, {});
  await storageSet(STORE.SETTINGS, { ...settings, workspaceMode: next });
  applyMode();
}

/* ── Active tab ──────────────────────────────────────────────────────────── */

async function activeTab() {
  try {
    const focused = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (focused?.[0]) return focused[0];
    const current = await chrome.tabs.query({ active: true, currentWindow: true });
    return current?.[0] || null;
  } catch {
    return null;
  }
}

function isRestricted(url) {
  return !url || /^(chrome|edge|about|chrome-extension|moz-extension|devtools):/i.test(url)
    || /chromewebstore\.google\.com|chrome\.google\.com\/webstore/i.test(url);
}

function isUpworkJob(url) {
  return /upwork\.com\/(jobs|freelance-jobs|nx\/(find-work|search\/jobs|jobs|proposals)|ab\/proposals)/i.test(String(url || ''))
    || /upwork\.com\/.*~0[0-9a-z]{10,}/i.test(String(url || ''));
}

async function describeActiveTab() {
  if (state.scanning) return;
  const tab = await activeTab();
  const url = String(tab?.url || '');
  if (state.mode === 'b2b') {
    if (isRestricted(url)) setStatus('', 'Open a CV, a candidate profile, or a candidate list.');
    else setStatus('ok', 'Ready to scan this page for CVs.');
    return;
  }
  if (isRestricted(url)) setStatus('', 'Open an Upwork job page.');
  else if (isUpworkJob(url)) setStatus('ok', 'Upwork job detected.');
  else if (/upwork\.com/i.test(url)) setStatus('', 'Open a single Upwork job to scan it.');
  else setStatus('', 'This is not an Upwork job. You can still scan it.');
}

/* ── Scan ────────────────────────────────────────────────────────────────── */

function splitCvBlocks(text) {
  const clean = String(text || '').replace(/\r/g, '').trim();
  if (clean.length < 80) return [];
  const headed = clean
    .split(/\n(?=(?:curriculum vitae|resume|résumé)\b)/i)
    .map((part) => part.trim())
    .filter((part) => part.length >= 120);
  if (headed.length > 1) return headed.slice(0, MAX_CANDIDATE_FILES);
  const chunks = clean
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 240 && /experience|education|skills|@|\b(19|20)\d{2}\b/i.test(part));
  if (chunks.length > 1) return chunks.slice(0, MAX_CANDIDATE_FILES);
  return [clean.slice(0, 12000)];
}

function cvName(text, index) {
  const first = String(text || '').split('\n').map((line) => line.trim()).find((line) => line.length > 2 && line.length < 80);
  return first || `CV ${index + 1}`;
}

function buildJob(raw) {
  const structured = raw?.structuredJob || {};
  const description = String(raw?.jobDescription || structured.description || raw?.pageText || '').trim().slice(0, 12000);
  const skills = Array.isArray(raw?.requiredSkills) && raw.requiredSkills.length
    ? raw.requiredSkills
    : (Array.isArray(structured.skills) ? structured.skills : []);
  return {
    title: clip(raw?.jobTitle || structured.title || raw?.pageTitle, 180),
    description,
    skills: skills.map((item) => clip(item, 60)).filter(Boolean).slice(0, 16),
    budget: clip(raw?.budget || structured.budget || structured.salary, 160),
    client: clip(raw?.clientHistory || structured.clientInfo || structured.company, 500),
    location: clip(structured.location, 120),
    platform: clip(structured.platform || (/upwork\.com/i.test(raw?.pageUrl || '') ? 'Upwork' : ''), 40),
    url: String(raw?.pageUrl || ''),
  };
}

function renderJob() {
  const job = state.job;
  $('jobResult').hidden = !job || state.mode === 'b2b';
  if (!job) return;
  $('jobTitle').textContent = job.title || 'Untitled job';
  $('jobMeta').textContent = [job.platform, job.budget, job.location].filter(Boolean).join(' · ') || 'No budget or client details on the page.';
  $('jobSkills').innerHTML = job.skills.slice(0, 8).map((skill) => `<span>${escapeHtml(skill)}</span>`).join('');
  $('jobExcerpt').textContent = job.description.slice(0, 320) + (job.description.length > 320 ? '…' : '');
  const checks = [
    ['Title', Boolean(job.title)],
    ['Description', job.description.length >= 120],
    ['Requirements', job.skills.length > 0],
    ['Budget', Boolean(job.budget)],
    ['Client info', Boolean(job.client)],
    ['Your CV', Boolean(state.personalCv)],
  ];
  $('jobChecks').innerHTML = checks
    .map(([label, ok]) => `<li class="${ok ? 'ok' : ''}">${escapeHtml(label)}</li>`)
    .join('');
}

function renderScreenCvs() {
  $('cvResult').hidden = state.mode !== 'b2b' || !state.screenCvs.length;
  $('cvRows').innerHTML = state.screenCvs.map((cv) => `
    <div class="row">
      <div><b>${escapeHtml(cv.name)}</b><small>${cv.text.length.toLocaleString()} characters read</small></div>
    </div>
  `).join('');
}

async function scan() {
  if (state.scanning) return;
  state.scanning = true;
  $('scan').disabled = true;
  $('scan').textContent = 'Scanning…';
  setStatus('busy', 'Scanning the active screen…');
  setSteps('read');
  try {
    const tab = await activeTab();
    if (isRestricted(String(tab?.url || ''))) {
      throw new Error(state.mode === 'b2b' ? 'Open a CV or candidate page first.' : 'Open an Upwork job page first.');
    }
    const reply = await withTimeout(
      chrome.runtime.sendMessage({ type: 'SCRAPE_ACTIVE_TAB' }),
      12000,
      'The page took too long to read. Try again.',
    );
    if (!reply?.success || !reply.data) throw new Error(reply?.error || 'Could not read this page.');
    setSteps('extract');
    const raw = reply.data;

    if (state.mode === 'b2b') {
      const text = String(raw.kind === 'list' ? raw.pageText : (raw.jobDescription || raw.pageText) || '');
      const blocks = splitCvBlocks(text);
      setSteps('check');
      if (!blocks.length) throw new Error('No readable CV text on this screen.');
      state.screenCvs = blocks.map((block, index) => ({ name: cvName(block, index), text: block.slice(0, 12000) }));
      renderScreenCvs();
      setSteps('done');
      setStatus('ok', blocks.length > 1 ? `${blocks.length} CVs read from this screen.` : '1 CV read from this screen.');
      return;
    }

    if (raw.discarded && raw.discardReason === 'list') {
      throw new Error('This looks like a list of jobs. Open one job, then scan.');
    }
    const job = buildJob(raw);
    setSteps('check');
    if (job.description.length < 80) throw new Error('No job description found. Open the full job page, then scan.');
    state.job = job;
    renderJob();
    setSteps('done');
    setStatus('ok', job.platform === 'Upwork' ? 'Upwork job scanned.' : 'Page scanned.');
  } catch (err) {
    setSteps(null);
    setStatus('err', String(err?.message || err || 'Scan failed. Try again.'));
  } finally {
    state.scanning = false;
    $('scan').disabled = false;
    $('scan').textContent = 'Scan active screen';
  }
}

/* ── Send to the web app ─────────────────────────────────────────────────── */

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

async function openJob() {
  if (!state.job) return;
  await handOff({
    kind: 'job',
    job: state.job,
    cv: state.personalCv ? { name: state.personalCv.name, text: state.personalCv.text } : null,
  }, '/dashboard');
  setStatus('ok', 'Opened in Sovereign. Review and write the proposal there.');
}

async function openCvs() {
  const candidates = [
    ...state.screenCvs,
    ...state.candidates.map((item) => ({ name: item.name, text: item.text })),
  ].filter((item) => String(item.text || '').trim().length >= 40);
  if (!candidates.length) {
    setStatus('err', 'Scan a screen or upload candidate CVs first.');
    return;
  }
  await handOff({ kind: 'candidates', candidates }, '/dashboard/evaluator');
  setStatus('ok', `Opened ${candidates.length} CV${candidates.length === 1 ? '' : 's'} in CV review.`);
}

/* ── Uploads ─────────────────────────────────────────────────────────────── */

function renderUploads() {
  const rows = $('uploadRows');
  if (state.mode === 'b2b') {
    rows.innerHTML = state.candidates.map((item, index) => `
      <div class="row">
        <div><b>${escapeHtml(item.name)}</b><small>Ready for CV review</small></div>
        <button type="button" data-remove="${index}">Remove</button>
      </div>
    `).join('');
    if (state.candidates.length && !state.screenCvs.length) {
      $('cvResult').hidden = false;
      $('cvRows').innerHTML = '';
    }
    return;
  }
  const cv = state.personalCv;
  rows.innerHTML = cv
    ? `<div class="row">
        <div><b>${escapeHtml(cv.name)}</b><small>Saved ${escapeHtml(new Date(cv.at || Date.now()).toLocaleDateString())} · sent with every scanned job</small></div>
        <button type="button" data-remove-cv>Remove</button>
      </div>`
    : '';
  $('dropTitle').textContent = cv ? 'Replace your CV' : 'Upload your CV';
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

async function handleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  if (state.mode !== 'b2b') {
    const file = files[0];
    setUploadMsg('', `Reading ${file.name}…`);
    try {
      const text = await readCv(file);
      state.personalCv = { name: file.name, text, at: Date.now() };
      await storageSet(STORE.DEFAULT_CV, state.personalCv);
      renderUploads();
      renderJob();
      setUploadMsg('ok', 'CV saved. It goes with each job you open in Sovereign.');
    } catch (err) {
      setUploadMsg('err', String(err?.message || err));
    }
    return;
  }
  const room = Math.max(0, MAX_CANDIDATE_FILES - state.candidates.length);
  const queued = files.slice(0, room);
  if (!queued.length) {
    setUploadMsg('err', `Up to ${MAX_CANDIDATE_FILES} CVs at a time.`);
    return;
  }
  setUploadMsg('', `Reading ${queued.length} file${queued.length === 1 ? '' : 's'}…`);
  const errors = [];
  for (const file of queued) {
    if (state.candidates.some((item) => item.name === file.name && item.size === file.size)) continue;
    try {
      const text = await readCv(file);
      state.candidates.push({ name: file.name, size: file.size, text });
    } catch (err) {
      errors.push(String(err?.message || err));
    }
  }
  await storageSet(STORE.CANDIDATE_UPLOADS, state.candidates);
  renderUploads();
  if (errors.length) setUploadMsg('err', errors.join(' '));
  else setUploadMsg('ok', `${state.candidates.length} CV${state.candidates.length === 1 ? '' : 's'} ready for CV review.`);
}

function bindUploads() {
  const drop = $('drop');
  const input = $('file');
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
    void handleFiles(event.dataTransfer?.files);
  });
  input.addEventListener('change', () => {
    const files = input.files;
    void handleFiles(files).finally(() => { input.value = ''; });
  });
  $('uploadRows').addEventListener('click', async (event) => {
    const removeIndex = event.target.closest('[data-remove]')?.getAttribute('data-remove');
    if (removeIndex != null) {
      state.candidates.splice(Number(removeIndex), 1);
      await storageSet(STORE.CANDIDATE_UPLOADS, state.candidates);
      renderUploads();
      if (!state.candidates.length && !state.screenCvs.length) $('cvResult').hidden = true;
      return;
    }
    if (event.target.closest('[data-remove-cv]')) {
      state.personalCv = null;
      await storageSet(STORE.DEFAULT_CV, null);
      renderUploads();
      renderJob();
      setUploadMsg('', 'CV removed from this device.');
    }
  });
}

/* ── Boot ────────────────────────────────────────────────────────────────── */

async function loadAccount({ refresh = false } = {}) {
  const [settings, session] = await Promise.all([
    storageGet(STORE.SETTINGS, {}),
    storageGet(STORE.SESSION, null),
  ]);
  state.settings = settings || {};
  state.email = String(session?.email || state.settings.accountEmail || '').trim().toLowerCase();
  $('account').textContent = state.email || 'Not signed in';
  $('signIn').hidden = Boolean(state.email);
  state.mode = state.settings.workspaceMode === 'b2b' ? 'b2b' : 'b2c';
  if (refresh && session?.accessToken) {
    try {
      await withTimeout(chrome.runtime.sendMessage({ type: 'FETCH_ME', accessToken: session.accessToken }), 5000);
      state.settings = await storageGet(STORE.SETTINGS, state.settings);
    } catch { /* keep the cached plan */ }
  }
}

async function boot() {
  $('scan').addEventListener('click', () => { void scan(); });
  $('openJob').addEventListener('click', () => { void openJob(); });
  $('openCvs').addEventListener('click', () => { void openCvs(); });
  $('workspaceSwitch').addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-mode]');
    if (btn) void setMode(btn.dataset.mode);
  });
  bindUploads();

  const savedCv = await storageGet(STORE.DEFAULT_CV, null);
  if (savedCv && String(savedCv.text || '').trim().length >= 20) {
    state.personalCv = { name: savedCv.name || 'Saved CV', text: savedCv.text, at: savedCv.at };
  }
  const savedCandidates = await storageGet(STORE.CANDIDATE_UPLOADS, []);
  state.candidates = Array.isArray(savedCandidates) ? savedCandidates.filter((item) => item?.text) : [];

  await loadAccount({ refresh: true });
  applyMode();

  try {
    chrome.tabs.onActivated.addListener(() => { void describeActiveTab(); });
    chrome.tabs.onUpdated.addListener((_id, info) => { if (info.url || info.status === 'complete') void describeActiveTab(); });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[STORE.SETTINGS] || changes[STORE.SESSION]) {
        void loadAccount().then(applyMode);
      }
    });
  } catch { /* not running as an extension */ }
}

void boot();

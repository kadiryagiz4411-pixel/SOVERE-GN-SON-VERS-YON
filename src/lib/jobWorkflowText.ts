/**
 * Concise, localized copy and real-stage live processing statuses for the
 * individual Job URL -> Tailored CV and Job URL -> Proposal workflows.
 * Mirrors the 4 active Sovereign interface languages: en, tr, de, fr.
 */

export type WorkflowUiLang = 'en' | 'tr' | 'de' | 'fr';

export type CvLivePhase =
  | 'idle'
  | 'reading_cv'
  | 'fetching_job'
  | 'analyzing_job'
  | 'tailoring_cv'
  | 'exporting';

export type ProposalLivePhase =
  | 'idle'
  | 'fetching_job'
  | 'analyzing_job'
  | 'generating_proposal'
  | 'refining'
  | 'exporting';

export interface CvWorkflowCopy {
  heading: string;
  backToAnalysis: string;
  editCvOrUrl: string;
  cvLabel: string;
  reviewCvText: string;
  hideCvText: string;
  saveOriginalCv: string;
  savedCvsHeading: string;
  tailoredBadge: string;
  originalBadge: string;
  cvReady: string;
  wordsExtracted: (count: number) => string;
  replace: string;
  remove: string;
  dropzoneIdle: string;
  dropzoneReading: string;
  dropzoneHint: string;
  chooseFile: string;
  pasteCvPlaceholder: string;
  jobUrlLabel: string;
  analyzeJob: string;
  analyzing: string;
  fallbackTitle: string;
  fallbackDefaultReason: string;
  fallbackPlaceholder: string;
  analyzePastedJob: string;
  extractedFromUrl: string;
  manualJobText: string;
  experienceLabel: string;
  educationLabel: string;
  fitScoreHeading: string;
  matchingSkillsHeading: string;
  limitedOverlap: string;
  missingKeywordsHeading: string;
  weakTag: string;
  allKeywordsPresent: string;
  truthfulnessNote: string;
  improvementsHeading: string;
  keyRequirementsHeading: string;
  requirementsFallbackNote: string;
  retry: string;
  allowanceNote: string;
  createTailoredCv: string;
  creatingTailoredCv: string;
  preview: string;
  editCv: string;
  compareOriginal: string;
  savedSeparately: string;
  saveNewCv: string;
  exportPdf: string;
  exportDocx: string;
  tailoredFor: (role: string) => string;
  phaseStatus: Record<Exclude<CvLivePhase, 'idle'>, string>;
  errUnsupportedFormat: string;
  errReadFile: string;
  errCvRequired: string;
  errDescriptionShort: string;
  errAnalyzeBeforeGenerate: string;
  errSignInToSave: string;
  toastCvLoaded: (name: string) => string;
  toastOriginalSaved: string;
  toastTailoredReady: string;
  toastTailoredSaved: string;
  toastExported: (format: string) => string;
}

export interface ProposalWorkflowCopy {
  heading: string;
  revisitAnalysis: string;
  changeJobUrl: string;
  jobUrlLabel: string;
  analyzeJob: string;
  analyzing: string;
  experienceSourceCv: string;
  profileOnly: string;
  fallbackTitle: string;
  fallbackDefaultReason: string;
  fallbackPlaceholder: string;
  analyzePastedBrief: string;
  upworkBadge: string;
  budgetLabel: string;
  timelineLabel: string;
  deliverablesHeading: string;
  clientQuestionsHeading: string;
  instructionsHeading: string;
  matchedExperienceHeading: string;
  sellingPointsHeading: string;
  gapsHeading: string;
  truthfulnessNote: string;
  retry: string;
  allowanceNote: string;
  generateProposal: string;
  generatingProposal: string;
  edit: string;
  preview: string;
  shorten: string;
  expand: string;
  refineTone: string;
  regenerate: string;
  copied: string;
  copyProposal: string;
  savedToHistory: string;
  saveToHistory: string;
  openOnUpwork: string;
  phaseStatus: Record<Exclude<ProposalLivePhase, 'idle'>, string>;
  errDescriptionShort: string;
  errAnalyzeFirst: string;
  errCopyFailed: string;
  toastCopied: string;
  toastSaved: string;
  toastRefined: string;
  toastExported: (format: string) => string;
}

const CV_COPY: Record<WorkflowUiLang, CvWorkflowCopy> = {
  en: {
    heading: 'Create a CV tailored to a job',
    backToAnalysis: 'Back to Analysis',
    editCvOrUrl: 'Edit CV or URL',
    cvLabel: 'Current CV',
    reviewCvText: 'Edit CV text',
    hideCvText: 'Hide CV text',
    saveOriginalCv: 'Save original CV',
    savedCvsHeading: 'Saved CVs',
    tailoredBadge: 'Tailored',
    originalBadge: 'Original',
    cvReady: 'CV ready',
    wordsExtracted: (n) => `${n} words`,
    replace: 'Replace',
    remove: 'Remove',
    dropzoneIdle: 'Drop CV (PDF, DOCX, TXT) or choose file',
    dropzoneReading: 'Reading CV…',
    dropzoneHint: 'PDF, DOCX, TXT · Max 10 MB',
    chooseFile: 'Choose file',
    pasteCvPlaceholder: 'Paste CV text…',
    jobUrlLabel: 'Paste the job listing URL',
    analyzeJob: 'Analyze Job',
    analyzing: 'Analyzing…',
    fallbackTitle: 'Could not fetch this listing automatically',
    fallbackDefaultReason: 'This site requires login or blocks automated access. Paste the job description below.',
    fallbackPlaceholder: 'Paste job description…',
    analyzePastedJob: 'Analyze Description',
    extractedFromUrl: 'URL extracted',
    manualJobText: 'Manual text',
    experienceLabel: 'Experience',
    educationLabel: 'Education',
    fitScoreHeading: 'Estimated Fit Score',
    matchingSkillsHeading: 'Matching Skills & Experience',
    limitedOverlap: 'Limited direct keyword overlap — optimization will emphasize transferable experience.',
    missingKeywordsHeading: 'Missing or Weakly Represented Keywords',
    weakTag: 'weak',
    allKeywordsPresent: 'All major extracted keywords appear in your CV.',
    truthfulnessNote: 'Never invents skills, employers, dates, or credentials.',
    improvementsHeading: 'Improvement Opportunities',
    keyRequirementsHeading: 'Key Job Requirements',
    requirementsFallbackNote: 'Key terms extracted into keyword gaps above.',
    retry: 'Retry',
    allowanceNote: 'Standard CV allowance (free first CV, Single Pass, or 20 credits). Original CV stays untouched.',
    createTailoredCv: 'Create My Tailored CV',
    creatingTailoredCv: 'Tailoring CV…',
    preview: 'Preview',
    editCv: 'Edit CV',
    compareOriginal: 'Compare Original',
    savedSeparately: 'Saved',
    saveNewCv: 'Save New CV',
    exportPdf: 'Export PDF',
    exportDocx: 'Export DOCX',
    tailoredFor: (role) => `Tailored for ${role}`,
    phaseStatus: {
      reading_cv: 'Reading CV file…',
      fetching_job: 'Fetching job listing…',
      analyzing_job: 'Extracting requirements & matching CV…',
      tailoring_cv: 'Optimizing CV for this role…',
      exporting: 'Preparing export…',
    },
    errUnsupportedFormat: 'Unsupported format. Upload a PDF, DOCX, or TXT file.',
    errReadFile: 'Could not read that file. Try another PDF, DOCX, or paste text.',
    errCvRequired: 'Upload a CV file, select a saved CV, or paste CV text first.',
    errDescriptionShort: 'Paste at least 40 characters of the job description.',
    errAnalyzeBeforeGenerate: 'Upload a CV and analyze a job listing first.',
    errSignInToSave: 'Sign in to save CVs to your account.',
    toastCvLoaded: (name) => `Loaded ${name}`,
    toastOriginalSaved: 'Original CV saved.',
    toastTailoredReady: 'Tailored CV ready.',
    toastTailoredSaved: 'Tailored CV saved.',
    toastExported: (fmt) => `Exported ${fmt.toUpperCase()}.`,
  },
  tr: {
    heading: 'İlana özel CV oluştur',
    backToAnalysis: 'Analize Dön',
    editCvOrUrl: 'CV veya URL Düzenle',
    cvLabel: 'Mevcut CV',
    reviewCvText: 'CV metnini düzenle',
    hideCvText: 'Metni gizle',
    saveOriginalCv: 'Orijinal CV kaydet',
    savedCvsHeading: 'Kayıtlı CV’ler',
    tailoredBadge: 'Optimize',
    originalBadge: 'Orijinal',
    cvReady: 'CV hazır',
    wordsExtracted: (n) => `${n} kelime`,
    replace: 'Değiştir',
    remove: 'Kaldır',
    dropzoneIdle: 'CV dosyasını bırakın (PDF, DOCX, TXT) veya seçin',
    dropzoneReading: 'CV okunuyor…',
    dropzoneHint: 'PDF, DOCX, TXT · Maks. 10 MB',
    chooseFile: 'Dosya seç',
    pasteCvPlaceholder: 'CV metnini yapıştırın…',
    jobUrlLabel: 'İş ilanı URL’si',
    analyzeJob: 'İlanı Analiz Et',
    analyzing: 'Analiz ediliyor…',
    fallbackTitle: 'İlan otomatik okunamadı',
    fallbackDefaultReason: 'Bu site giriş gerektiriyor veya otomatik erişimi engelliyor. İlan metnini aşağıya yapıştırın.',
    fallbackPlaceholder: 'İş ilanı metnini yapıştırın…',
    analyzePastedJob: 'Metni Analiz Et',
    extractedFromUrl: 'URL’den alındı',
    manualJobText: 'Manuel metin',
    experienceLabel: 'Deneyim',
    educationLabel: 'Eğitim',
    fitScoreHeading: 'Tahmini Uyum Skoru',
    matchingSkillsHeading: 'Eşleşen Yetkinlikler ve Deneyim',
    limitedOverlap: 'Doğrudan anahtar kelime örtüşmesi sınırlı — aktarılabilir deneyimler öne çıkarılacak.',
    missingKeywordsHeading: 'Eksik veya Zayıf Anahtar Kelimeler',
    weakTag: 'zayıf',
    allKeywordsPresent: 'Çıkarılan tüm ana anahtar kelimeler CV’nizde bulunuyor.',
    truthfulnessNote: 'Olmayan yetkinlik, şirket, tarih veya sertifika asla uydurulmaz.',
    improvementsHeading: 'İyileştirme Fırsatları',
    keyRequirementsHeading: 'Temel İlan Gereksinimleri',
    requirementsFallbackNote: 'Temel gereksinimler yukarıdaki anahtar kelimelere çıkarıldı.',
    retry: 'Tekrar Dene',
    allowanceNote: 'Standart CV hakkı kullanılır (ilk ücretsiz CV, Single Pass veya 20 kredi). Orijinal CV değişmez.',
    createTailoredCv: 'İlana Özel CV Oluştur',
    creatingTailoredCv: 'CV optimize ediliyor…',
    preview: 'Önizleme',
    editCv: 'CV’yi Düzenle',
    compareOriginal: 'Orijinalle Karşılaştır',
    savedSeparately: 'Kaydedildi',
    saveNewCv: 'Yeni CV Kaydet',
    exportPdf: 'PDF İndir',
    exportDocx: 'DOCX İndir',
    tailoredFor: (role) => `${role} için uyarlandı`,
    phaseStatus: {
      reading_cv: 'CV dosyası okunuyor…',
      fetching_job: 'İlan sayfası okunuyor…',
      analyzing_job: 'Gereksinimler çıkarılıyor ve CV eşleştiriliyor…',
      tailoring_cv: 'CV bu ilana göre optimize ediliyor…',
      exporting: 'Dosya hazırlanıyor…',
    },
    errUnsupportedFormat: 'Desteklenmeyen format. PDF, DOCX veya TXT yükleyin.',
    errReadFile: 'Dosya okunamadı. Başka bir PDF/DOCX deneyin veya metni yapıştırın.',
    errCvRequired: 'Önce CV yükleyin, kayıtlı CV seçin veya CV metni yapıştırın.',
    errDescriptionShort: 'En az 40 karakterlik ilan metni yapıştırın.',
    errAnalyzeBeforeGenerate: 'Önce CV yükleyin ve bir ilanı analiz edin.',
    errSignInToSave: 'CV kaydetmek için giriş yapın.',
    toastCvLoaded: (name) => `${name} yüklendi`,
    toastOriginalSaved: 'Orijinal CV kaydedildi.',
    toastTailoredReady: 'Optimize edilmiş CV hazır.',
    toastTailoredSaved: 'Optimize CV kaydedildi.',
    toastExported: (fmt) => `${fmt.toUpperCase()} indirildi.`,
  },
  de: {
    heading: 'Lebenslauf gezielt auf Stelle anpassen',
    backToAnalysis: 'Zur Analyse',
    editCvOrUrl: 'CV oder URL ändern',
    cvLabel: 'Aktueller Lebenslauf',
    reviewCvText: 'CV-Text bearbeiten',
    hideCvText: 'Text ausblenden',
    saveOriginalCv: 'Original-CV speichern',
    savedCvsHeading: 'Gespeicherte CVs',
    tailoredBadge: 'Angepasst',
    originalBadge: 'Original',
    cvReady: 'CV bereit',
    wordsExtracted: (n) => `${n} Wörter`,
    replace: 'Ersetzen',
    remove: 'Entfernen',
    dropzoneIdle: 'CV hier ablegen (PDF, DOCX, TXT) oder Datei wählen',
    dropzoneReading: 'CV wird gelesen…',
    dropzoneHint: 'PDF, DOCX, TXT · Max. 10 MB',
    chooseFile: 'Datei wählen',
    pasteCvPlaceholder: 'CV-Text einfügen…',
    jobUrlLabel: 'Stellenanzeigen-URL',
    analyzeJob: 'Stelle analysieren',
    analyzing: 'Analysiere…',
    fallbackTitle: 'Automatisches Auslesen nicht möglich',
    fallbackDefaultReason: 'Diese Seite erfordert Anmeldung oder blockiert Abrufe. Stellenbeschreibung unten einfügen.',
    fallbackPlaceholder: 'Stellenbeschreibung einfügen…',
    analyzePastedJob: 'Text analysieren',
    extractedFromUrl: 'Aus URL gelesen',
    manualJobText: 'Manueller Text',
    experienceLabel: 'Erfahrung',
    educationLabel: 'Ausbildung',
    fitScoreHeading: 'Geschätzter Passungsgrad',
    matchingSkillsHeading: 'Passende Fähigkeiten & Erfahrung',
    limitedOverlap: 'Geringe direkte Überschneidung — übertragbare Erfahrung wird hervorgehoben.',
    missingKeywordsHeading: 'Fehlende oder schwach vertretene Begriffe',
    weakTag: 'schwach',
    allKeywordsPresent: 'Alle wichtigen Schlüsselbegriffe sind im Lebenslauf vorhanden.',
    truthfulnessNote: 'Keine erfundenen Fähigkeiten, Arbeitgeber, Daten oder Abschlüsse.',
    improvementsHeading: 'Verbesserungspotenzial',
    keyRequirementsHeading: 'Zentrale Anforderungen',
    requirementsFallbackNote: 'Anforderungen oben in Schlüsselbegriffen erfasst.',
    retry: 'Erneut versuchen',
    allowanceNote: 'Standard-CV-Kontingent (erster Gratis-CV, Single Pass oder 20 Credits). Original bleibt unverändert.',
    createTailoredCv: 'Angepassten CV erstellen',
    creatingTailoredCv: 'CV wird optimiert…',
    preview: 'Vorschau',
    editCv: 'Bearbeiten',
    compareOriginal: 'Mit Original vergleichen',
    savedSeparately: 'Gespeichert',
    saveNewCv: 'Neuen CV speichern',
    exportPdf: 'PDF exportieren',
    exportDocx: 'DOCX exportieren',
    tailoredFor: (role) => `Angepasst für ${role}`,
    phaseStatus: {
      reading_cv: 'CV-Datei wird gelesen…',
      fetching_job: 'Stellenanzeige wird geladen…',
      analyzing_job: 'Anforderungen werden geprüft…',
      tailoring_cv: 'Lebenslauf wird optimiert…',
      exporting: 'Export wird erstellt…',
    },
    errUnsupportedFormat: 'Format nicht unterstützt. PDF, DOCX oder TXT wählen.',
    errReadFile: 'Datei konnte nicht gelesen werden. Andere Datei wählen oder Text einfügen.',
    errCvRequired: 'Zuerst Lebenslauf hochladen, auswählen oder einfügen.',
    errDescriptionShort: 'Mindestens 40 Zeichen der Stellenbeschreibung einfügen.',
    errAnalyzeBeforeGenerate: 'Zuerst Lebenslauf laden und Stelle analysieren.',
    errSignInToSave: 'Zum Speichern anmelden.',
    toastCvLoaded: (name) => `${name} geladen`,
    toastOriginalSaved: 'Original-CV gespeichert.',
    toastTailoredReady: 'Angepasster CV bereit.',
    toastTailoredSaved: 'Angepasster CV gespeichert.',
    toastExported: (fmt) => `Als ${fmt.toUpperCase()} exportiert.`,
  },
  fr: {
    heading: 'Adapter votre CV à une offre',
    backToAnalysis: 'Retour à l’analyse',
    editCvOrUrl: 'Modifier CV ou URL',
    cvLabel: 'CV actuel',
    reviewCvText: 'Modifier le texte',
    hideCvText: 'Masquer le texte',
    saveOriginalCv: 'Enregistrer le CV original',
    savedCvsHeading: 'CV enregistrés',
    tailoredBadge: 'Adapté',
    originalBadge: 'Original',
    cvReady: 'CV prêt',
    wordsExtracted: (n) => `${n} mots`,
    replace: 'Remplacer',
    remove: 'Retirer',
    dropzoneIdle: 'Déposez votre CV (PDF, DOCX, TXT) ou choisissez un fichier',
    dropzoneReading: 'Lecture du CV…',
    dropzoneHint: 'PDF, DOCX, TXT · Max 10 Mo',
    chooseFile: 'Choisir un fichier',
    pasteCvPlaceholder: 'Collez le texte du CV…',
    jobUrlLabel: 'URL de l’offre d’emploi',
    analyzeJob: 'Analyser l’offre',
    analyzing: 'Analyse…',
    fallbackTitle: 'Extraction automatique indisponible',
    fallbackDefaultReason: 'Ce site bloque l’accès automatique ou exige une connexion. Collez la description ci-dessous.',
    fallbackPlaceholder: 'Collez la description du poste…',
    analyzePastedJob: 'Analyser le texte',
    extractedFromUrl: 'Extrait via URL',
    manualJobText: 'Texte manuel',
    experienceLabel: 'Expérience',
    educationLabel: 'Formation',
    fitScoreHeading: 'Score d’adéquation estimé',
    matchingSkillsHeading: 'Compétences et expérience correspondantes',
    limitedOverlap: 'Peu de mots-clés communs — l’expérience transférable sera mise en avant.',
    missingKeywordsHeading: 'Mots-clés manquants ou peu présents',
    weakTag: 'faible',
    allKeywordsPresent: 'Tous les mots-clés principaux figurent déjà dans votre CV.',
    truthfulnessNote: 'Aucune compétence, entreprise, date ou diplôme inventé.',
    improvementsHeading: 'Axes d’amélioration',
    keyRequirementsHeading: 'Exigences clés',
    requirementsFallbackNote: 'Exigences synthétisées dans les mots-clés ci-dessus.',
    retry: 'Réessayer',
    allowanceNote: 'Quota CV standard (1er CV gratuit, Single Pass ou 20 crédits). Votre CV original reste intact.',
    createTailoredCv: 'Créer mon CV adapté',
    creatingTailoredCv: 'Optimisation du CV…',
    preview: 'Aperçu',
    editCv: 'Modifier',
    compareOriginal: 'Comparer à l’original',
    savedSeparately: 'Enregistré',
    saveNewCv: 'Enregistrer',
    exportPdf: 'Exporter PDF',
    exportDocx: 'Exporter DOCX',
    tailoredFor: (role) => `Adapté pour ${role}`,
    phaseStatus: {
      reading_cv: 'Lecture du CV…',
      fetching_job: 'Récupération de l’offre…',
      analyzing_job: 'Analyse des exigences et du CV…',
      tailoring_cv: 'Optimisation du CV…',
      exporting: 'Préparation de l’export…',
    },
    errUnsupportedFormat: 'Format non pris en charge. Importez un PDF, DOCX ou TXT.',
    errReadFile: 'Lecture impossible. Essayez un autre fichier ou collez le texte.',
    errCvRequired: 'Importez un CV, choisissez un CV enregistré ou collez votre texte.',
    errDescriptionShort: 'Collez au moins 40 caractères de la description du poste.',
    errAnalyzeBeforeGenerate: 'Importez un CV et analysez une offre d’abord.',
    errSignInToSave: 'Connectez-vous pour enregistrer vos CV.',
    toastCvLoaded: (name) => `${name} chargé`,
    toastOriginalSaved: 'CV original enregistré.',
    toastTailoredReady: 'CV adapté prêt.',
    toastTailoredSaved: 'CV adapté enregistré.',
    toastExported: (fmt) => `Exporté en ${fmt.toUpperCase()}.`,
  },
};

const PROPOSAL_COPY: Record<WorkflowUiLang, ProposalWorkflowCopy> = {
  en: {
    heading: 'Create a proposal for a specific job',
    revisitAnalysis: 'Back to Analysis',
    changeJobUrl: 'Change Job URL',
    jobUrlLabel: 'Job listing URL',
    analyzeJob: 'Analyze Job',
    analyzing: 'Analyzing…',
    experienceSourceCv: 'Source CV',
    profileOnly: 'Profile only',
    fallbackTitle: 'Automatic extraction unavailable',
    fallbackDefaultReason: 'This site requires sign-in or blocks automated access. Paste the job brief below.',
    fallbackPlaceholder: 'Paste job description or client brief…',
    analyzePastedBrief: 'Analyze Brief',
    upworkBadge: 'Upwork',
    budgetLabel: 'Budget',
    timelineLabel: 'Timeline',
    deliverablesHeading: 'Deliverables & Scope',
    clientQuestionsHeading: 'Client Questions',
    instructionsHeading: 'Instructions',
    matchedExperienceHeading: 'Matched Experience',
    sellingPointsHeading: 'Key Selling Points',
    gapsHeading: 'Unclaimed Gaps',
    truthfulnessNote: 'Never invents past clients, portfolio work, years, or credentials.',
    retry: 'Retry',
    allowanceNote: 'Standard proposal allowance (free first proposal, Single Pass, or 20 credits).',
    generateProposal: 'Generate Job-Specific Proposal',
    generatingProposal: 'Writing proposal…',
    edit: 'Edit',
    preview: 'Preview',
    shorten: 'Shorten',
    expand: 'Expand',
    refineTone: 'Refine Tone',
    regenerate: 'Regenerate',
    copied: 'Copied',
    copyProposal: 'Copy Proposal',
    savedToHistory: 'Saved',
    saveToHistory: 'Save',
    openOnUpwork: 'Open on Upwork',
    phaseStatus: {
      fetching_job: 'Fetching job listing…',
      analyzing_job: 'Analyzing project & matching profile…',
      generating_proposal: 'Writing job-specific proposal…',
      refining: 'Refining proposal…',
      exporting: 'Preparing export…',
    },
    errDescriptionShort: 'Paste at least 40 characters of the job brief.',
    errAnalyzeFirst: 'Analyze a job listing first.',
    errCopyFailed: 'Clipboard unavailable. Select and copy manually.',
    toastCopied: 'Proposal copied.',
    toastSaved: 'Saved to Proposal History.',
    toastRefined: 'Proposal updated.',
    toastExported: (fmt) => `Exported ${fmt.toUpperCase()}.`,
  },
  tr: {
    heading: 'İlana özel teklif oluştur',
    revisitAnalysis: 'Analize Dön',
    changeJobUrl: 'URL Değiştir',
    jobUrlLabel: 'İlan URL’si',
    analyzeJob: 'İlanı Analiz Et',
    analyzing: 'Analiz ediliyor…',
    experienceSourceCv: 'Kaynak CV',
    profileOnly: 'Yalnızca profil',
    fallbackTitle: 'İlan otomatik okunamadı',
    fallbackDefaultReason: 'Site giriş gerektiriyor veya erişimi engelliyor. İlan metnini aşağıya yapıştırın.',
    fallbackPlaceholder: 'İlan veya proje metnini yapıştırın…',
    analyzePastedBrief: 'Metni Analiz Et',
    upworkBadge: 'Upwork',
    budgetLabel: 'Bütçe',
    timelineLabel: 'Süre',
    deliverablesHeading: 'Teslimatlar ve Kapsam',
    clientQuestionsHeading: 'Müşteri Soruları',
    instructionsHeading: 'Talimatlar',
    matchedExperienceHeading: 'Eşleşen Deneyim',
    sellingPointsHeading: 'Öne Çıkan Noktalar',
    gapsHeading: 'İddia Edilmeyen Eksikler',
    truthfulnessNote: 'Olmayan müşteri, portföy, yıl veya deneyim asla uydurulmaz.',
    retry: 'Tekrar Dene',
    allowanceNote: 'Standart teklif hakkı kullanılır (ilk ücretsiz teklif, Single Pass veya 20 kredi).',
    generateProposal: 'İlana Özel Teklif Üret',
    generatingProposal: 'Teklif yazılıyor…',
    edit: 'Düzenle',
    preview: 'Önizleme',
    shorten: 'Kısalt',
    expand: 'Genişlet',
    refineTone: 'Tonu İyileştir',
    regenerate: 'Yeniden Üret',
    copied: 'Kopyalandı',
    copyProposal: 'Teklifi Kopyala',
    savedToHistory: 'Kaydedildi',
    saveToHistory: 'Kaydet',
    openOnUpwork: 'Upwork’te Aç',
    phaseStatus: {
      fetching_job: 'İlan sayfası okunuyor…',
      analyzing_job: 'Proje analiz ediliyor ve profil eşleştiriliyor…',
      generating_proposal: 'İlana özel teklif hazırlanıyor…',
      refining: 'Teklif güncelleniyor…',
      exporting: 'Dosya hazırlanıyor…',
    },
    errDescriptionShort: 'En az 40 karakterlik ilan metni yapıştırın.',
    errAnalyzeFirst: 'Önce bir ilanı analiz edin.',
    errCopyFailed: 'Panoya erişilemedi. Metni manuel kopyalayın.',
    toastCopied: 'Teklif kopyalandı.',
    toastSaved: 'Teklif Geçmişine kaydedildi.',
    toastRefined: 'Teklif güncellendi.',
    toastExported: (fmt) => `${fmt.toUpperCase()} indirildi.`,
  },
  de: {
    heading: 'Angebot für eine konkrete Stelle erstellen',
    revisitAnalysis: 'Zur Analyse',
    changeJobUrl: 'URL ändern',
    jobUrlLabel: 'Stellen-URL',
    analyzeJob: 'Analysieren',
    analyzing: 'Analysiere…',
    experienceSourceCv: 'Quell-CV',
    profileOnly: 'Nur Profil',
    fallbackTitle: 'Automatisches Auslesen nicht möglich',
    fallbackDefaultReason: 'Diese Seite blockiert Abrufe oder erfordert Login. Projektbeschreibung unten einfügen.',
    fallbackPlaceholder: 'Projektbeschreibung einfügen…',
    analyzePastedBrief: 'Text analysieren',
    upworkBadge: 'Upwork',
    budgetLabel: 'Budget',
    timelineLabel: 'Zeitraum',
    deliverablesHeading: 'Leistungen & Umfang',
    clientQuestionsHeading: 'Kundenfragen',
    instructionsHeading: 'Hinweise',
    matchedExperienceHeading: 'Passende Erfahrung',
    sellingPointsHeading: 'Stärkste Argumente',
    gapsHeading: 'Nicht beanspruchte Punkte',
    truthfulnessNote: 'Keine erfundenen Kunden, Referenzen oder Jahre.',
    retry: 'Erneut versuchen',
    allowanceNote: 'Standard-Angebotskontingent (erstes Gratis-Angebot, Single Pass oder 20 Credits).',
    generateProposal: 'Angebot erstellen',
    generatingProposal: 'Angebot wird erstellt…',
    edit: 'Bearbeiten',
    preview: 'Vorschau',
    shorten: 'Kürzen',
    expand: 'Erweitern',
    refineTone: 'Ton verfeinern',
    regenerate: 'Neu erstellen',
    copied: 'Kopiert',
    copyProposal: 'Angebot kopieren',
    savedToHistory: 'Gespeichert',
    saveToHistory: 'Speichern',
    openOnUpwork: 'Auf Upwork öffnen',
    phaseStatus: {
      fetching_job: 'Stellenanzeige wird geladen…',
      analyzing_job: 'Projekt und Profil werden abgeglichen…',
      generating_proposal: 'Angebot wird verfasst…',
      refining: 'Angebot wird angepasst…',
      exporting: 'Export wird erstellt…',
    },
    errDescriptionShort: 'Mindestens 40 Zeichen der Projektbeschreibung einfügen.',
    errAnalyzeFirst: 'Zuerst eine Anzeige analysieren.',
    errCopyFailed: 'Zwischenablage nicht verfügbar. Bitte manuell kopieren.',
    toastCopied: 'Angebot kopiert.',
    toastSaved: 'Im Verlauf gespeichert.',
    toastRefined: 'Angebot aktualisiert.',
    toastExported: (fmt) => `Als ${fmt.toUpperCase()} exportiert.`,
  },
  fr: {
    heading: 'Créer une proposition pour une offre',
    revisitAnalysis: 'Retour à l’analyse',
    changeJobUrl: 'Changer l’URL',
    jobUrlLabel: 'URL de l’offre',
    analyzeJob: 'Analyser',
    analyzing: 'Analyse…',
    experienceSourceCv: 'CV source',
    profileOnly: 'Profil uniquement',
    fallbackTitle: 'Extraction automatique indisponible',
    fallbackDefaultReason: 'Ce site bloque l’accès automatique ou exige une connexion. Collez le brief ci-dessous.',
    fallbackPlaceholder: 'Collez la description du projet…',
    analyzePastedBrief: 'Analyser le texte',
    upworkBadge: 'Upwork',
    budgetLabel: 'Budget',
    timelineLabel: 'Délai',
    deliverablesHeading: 'Livrables et périmètre',
    clientQuestionsHeading: 'Questions du client',
    instructionsHeading: 'Consignes',
    matchedExperienceHeading: 'Expérience correspondante',
    sellingPointsHeading: 'Points forts',
    gapsHeading: 'Points non revendiqués',
    truthfulnessNote: 'Aucun client, projet, année ou titre inventé.',
    retry: 'Réessayer',
    allowanceNote: 'Quota standard (1re proposition gratuite, Single Pass ou 20 crédits).',
    generateProposal: 'Générer la proposition',
    generatingProposal: 'Rédaction…',
    edit: 'Modifier',
    preview: 'Aperçu',
    shorten: 'Raccourcir',
    expand: 'Développer',
    refineTone: 'Affiner le ton',
    regenerate: 'Régénérer',
    copied: 'Copié',
    copyProposal: 'Copier la proposition',
    savedToHistory: 'Enregistré',
    saveToHistory: 'Enregistrer',
    openOnUpwork: 'Ouvrir sur Upwork',
    phaseStatus: {
      fetching_job: 'Récupération de l’offre…',
      analyzing_job: 'Analyse du projet et du profil…',
      generating_proposal: 'Rédaction de la proposition…',
      refining: 'Ajustement de la proposition…',
      exporting: 'Préparation de l’export…',
    },
    errDescriptionShort: 'Collez au moins 40 caractères du brief.',
    errAnalyzeFirst: 'Analysez une offre d’abord.',
    errCopyFailed: 'Presse-papiers indisponible. Copiez manuellement.',
    toastCopied: 'Proposition copiée.',
    toastSaved: 'Enregistrée dans l’historique.',
    toastRefined: 'Proposition mise à jour.',
    toastExported: (fmt) => `Exportée en ${fmt.toUpperCase()}.`,
  },
};

function resolveLang(lang?: string): WorkflowUiLang {
  if (lang === 'tr' || lang === 'de' || lang === 'fr') return lang;
  return 'en';
}

export function getCvWorkflowCopy(language?: string): CvWorkflowCopy {
  return CV_COPY[resolveLang(language)];
}

export function getProposalWorkflowCopy(language?: string): ProposalWorkflowCopy {
  return PROPOSAL_COPY[resolveLang(language)];
}

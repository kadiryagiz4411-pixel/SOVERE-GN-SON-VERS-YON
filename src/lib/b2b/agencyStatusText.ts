/**
 * Concise, localized live processing status labels for the Sovereign Agency
 * Job-URL Bulk CV Intelligence workspace. Matches the active interface language
 * (en, tr, de, fr) with zero tutorial or onboarding copy.
 */
import type { Language } from '@/i18n/translations';

export interface AgencyWorkflowCopy {
  urlPlaceholder: string;
  extract: string;
  extracting: string;
  manualFallbackPrompt: string;
  manualPlaceholder: string;
  analyzePasted: string;
  saveJob: string;
  updateCriteria: string;
  saving: string;
  requiredSkills: string;
  criteriaLabel: string;
  addSkillPlaceholder: string;
  addCriterionPlaceholder: string;
  uploadCvs: string;
  dropHint: string;
  talentPool: string;
  searchPoolPlaceholder: string;
  selectAllVisible: string;
  clearSelection: string;
  analyzeSelected: (count: number) => string;
  noPoolDocs: string;
  cancel: string;
  retryFailed: (count: number) => string;
  clearDone: string;
  statusQueued: string;
  statusUploading: string;
  statusExtracting: string;
  statusAnalyzing: string;
  statusRetrying: string;
  statusDone: string;
  statusSkipped: string;
  statusFailed: string;
  statusCancelled: string;
  progressSummary: (done: number, total: number, failed: number) => string;
  evidenceSummary: (found: number, partial: number, total: number) => string;
  unmentionedNote: string;
  humanControlNote: string;
}

const COPY: Record<Language, AgencyWorkflowCopy> = {
  en: {
    urlPlaceholder: 'Paste public job URL (https://company.com/careers/role)',
    extract: 'Extract job',
    extracting: 'Reading job URL…',
    manualFallbackPrompt: 'Automatic extraction unavailable — paste the job description:',
    manualPlaceholder: 'Paste job description text…',
    analyzePasted: 'Extract requirements',
    saveJob: 'Save job',
    updateCriteria: 'Save changes',
    saving: 'Saving…',
    requiredSkills: 'Skills',
    criteriaLabel: 'Experience & responsibilities',
    addSkillPlaceholder: 'Add skill + Enter',
    addCriterionPlaceholder: 'Add requirement + Enter',
    uploadCvs: 'Upload CVs',
    dropHint: 'Drop PDF, DOCX or TXT — analysis starts automatically',
    talentPool: 'Talent Pool',
    searchPoolPlaceholder: 'Filter existing CVs…',
    selectAllVisible: 'Select visible',
    clearSelection: 'Clear',
    analyzeSelected: (n) => `Analyze ${n} CV${n === 1 ? '' : 's'}`,
    noPoolDocs: 'No existing CVs in organization library.',
    cancel: 'Stop',
    retryFailed: (n) => `Retry failed (${n})`,
    clearDone: 'Clear',
    statusQueued: 'Queued',
    statusUploading: 'Uploading',
    statusExtracting: 'Reading CV',
    statusAnalyzing: 'Analyzing',
    statusRetrying: 'Retrying',
    statusDone: 'Ready',
    statusSkipped: 'Already analyzed',
    statusFailed: 'Failed',
    statusCancelled: 'Stopped',
    progressSummary: (done, total, failed) =>
      failed > 0 ? `${done}/${total} ready · ${failed} failed` : `${done}/${total} ready`,
    evidenceSummary: (found, partial, total) =>
      partial > 0 ? `${found}/${total} evidenced · ${partial} partial` : `${found}/${total} evidenced`,
    unmentionedNote: 'Unmentioned ≠ lacking skill',
    humanControlNote: 'Evidence summary only — final decisions stay with your team.',
  },
  tr: {
    urlPlaceholder: 'Herkese açık ilan URL’si yapıştırın (https://company.com/careers/role)',
    extract: 'İlanı çöz',
    extracting: 'İlan okunuyor…',
    manualFallbackPrompt: 'Otomatik erişim sağlanamadı — ilan metnini yapıştırın:',
    manualPlaceholder: 'İş ilanı metnini yapıştırın…',
    analyzePasted: 'Gereksinimleri çıkar',
    saveJob: 'İlanı kaydet',
    updateCriteria: 'Güncelle',
    saving: 'Kaydediliyor…',
    requiredSkills: 'Beceriler',
    criteriaLabel: 'Deneyim ve sorumluluklar',
    addSkillPlaceholder: 'Beceri ekle + Enter',
    addCriterionPlaceholder: 'Kriter ekle + Enter',
    uploadCvs: 'CV Yükle',
    dropHint: 'PDF, DOCX veya TXT bırakın — analiz otomatik başlar',
    talentPool: 'Yetenek Havuzu',
    searchPoolPlaceholder: 'Mevcut CV’lerde ara…',
    selectAllVisible: 'Görünenleri seç',
    clearSelection: 'Temizle',
    analyzeSelected: (n) => `${n} CV’yi analiz et`,
    noPoolDocs: 'Kuruluş kütüphanesinde kayıtlı CV yok.',
    cancel: 'Durdur',
    retryFailed: (n) => `Hatalıları yinele (${n})`,
    clearDone: 'Temizle',
    statusQueued: 'Sırada',
    statusUploading: 'Yükleniyor',
    statusExtracting: 'CV okunuyor',
    statusAnalyzing: 'Analiz ediliyor',
    statusRetrying: 'Yeniden deneniyor',
    statusDone: 'Hazır',
    statusSkipped: 'Zaten analiz edildi',
    statusFailed: 'Başarısız',
    statusCancelled: 'Durduruldu',
    progressSummary: (done, total, failed) =>
      failed > 0 ? `${done}/${total} hazır · ${failed} hatalı` : `${done}/${total} hazır`,
    evidenceSummary: (found, partial, total) =>
      partial > 0 ? `${found}/${total} kanıtlandı · ${partial} kısmi` : `${found}/${total} kanıtlandı`,
    unmentionedNote: 'Belirtilmemiş ≠ beceri eksikliği',
    humanControlNote: 'Yalnızca belge kanıtı özeti — nihai karar ekibinize aittir.',
  },
  de: {
    urlPlaceholder: 'Öffentliche Stellen-URL einfügen (https://company.com/careers/role)',
    extract: 'Analysieren',
    extracting: 'Stelle wird geladen…',
    manualFallbackPrompt: 'Automatischer Abruf nicht möglich — Stellenbeschreibung einfügen:',
    manualPlaceholder: 'Stellenbeschreibung einfügen…',
    analyzePasted: 'Anforderungen extrahieren',
    saveJob: 'Stelle speichern',
    updateCriteria: 'Speichern',
    saving: 'Speichern…',
    requiredSkills: 'Fähigkeiten',
    criteriaLabel: 'Erfahrung & Aufgaben',
    addSkillPlaceholder: 'Fähigkeit + Enter',
    addCriterionPlaceholder: 'Kriterium + Enter',
    uploadCvs: 'Lebensläufe hochladen',
    dropHint: 'PDF, DOCX oder TXT ablegen — Analyse startet automatisch',
    talentPool: 'Talent-Pool',
    searchPoolPlaceholder: 'Vorhandene Lebensläufe filtern…',
    selectAllVisible: 'Sichtbare wählen',
    clearSelection: 'Leeren',
    analyzeSelected: (n) => `${n} Lebenslauf${n === 1 ? '' : 'e'} analysieren`,
    noPoolDocs: 'Keine vorhandenen Lebensläufe in der Organisation.',
    cancel: 'Stoppen',
    retryFailed: (n) => `Fehlgeschlagene wiederholen (${n})`,
    clearDone: 'Leeren',
    statusQueued: 'Wartend',
    statusUploading: 'Wird hochgeladen',
    statusExtracting: 'CV wird gelesen',
    statusAnalyzing: 'Wird analysiert',
    statusRetrying: 'Wird wiederholt',
    statusDone: 'Fertig',
    statusSkipped: 'Bereits analysiert',
    statusFailed: 'Fehlgeschlagen',
    statusCancelled: 'Gestoppt',
    progressSummary: (done, total, failed) =>
      failed > 0 ? `${done}/${total} fertig · ${failed} fehlgeschlagen` : `${done}/${total} fertig`,
    evidenceSummary: (found, partial, total) =>
      partial > 0 ? `${found}/${total} belegt · ${partial} teilweise` : `${found}/${total} belegt`,
    unmentionedNote: 'Nicht erwähnt ≠ fehlende Fähigkeit',
    humanControlNote: 'Nur Dokumentnachweise — endgültige Entscheidungen bleiben bei Ihrem Team.',
  },
  fr: {
    urlPlaceholder: 'Coller l’URL publique de l’offre (https://company.com/careers/role)',
    extract: 'Extraire',
    extracting: 'Lecture de l’offre…',
    manualFallbackPrompt: 'Extraction automatique indisponible — collez la description du poste :',
    manualPlaceholder: 'Coller la description du poste…',
    analyzePasted: 'Extraire les critères',
    saveJob: 'Enregistrer',
    updateCriteria: 'Mettre à jour',
    saving: 'Enregistrement…',
    requiredSkills: 'Compétences',
    criteriaLabel: 'Expérience et responsabilités',
    addSkillPlaceholder: 'Ajouter compétence + Entrée',
    addCriterionPlaceholder: 'Ajouter critère + Entrée',
    uploadCvs: 'Importer des CV',
    dropHint: 'Déposez PDF, DOCX ou TXT — l’analyse démarre automatiquement',
    talentPool: 'Vivier de talents',
    searchPoolPlaceholder: 'Filtrer les CV existants…',
    selectAllVisible: 'Tout sélectionner',
    clearSelection: 'Effacer',
    analyzeSelected: (n) => `Analyser ${n} CV`,
    noPoolDocs: 'Aucun CV existant dans la bibliothèque.',
    cancel: 'Arrêter',
    retryFailed: (n) => `Réessayer (${n})`,
    clearDone: 'Effacer',
    statusQueued: 'En attente',
    statusUploading: 'Import',
    statusExtracting: 'Lecture du CV',
    statusAnalyzing: 'Analyse',
    statusRetrying: 'Nouvelle tentative',
    statusDone: 'Prêt',
    statusSkipped: 'Déjà analysé',
    statusFailed: 'Échec',
    statusCancelled: 'Arrêté',
    progressSummary: (done, total, failed) =>
      failed > 0 ? `${done}/${total} prêts · ${failed} en échec` : `${done}/${total} prêts`,
    evidenceSummary: (found, partial, total) =>
      partial > 0 ? `${found}/${total} prouvés · ${partial} partiels` : `${found}/${total} prouvés`,
    unmentionedNote: 'Non mentionné ≠ compétence absente',
    humanControlNote: 'Preuves documentaires uniquement — les décisions restent humaines.',
  },
};

export function getAgencyWorkflowCopy(language: string | undefined): AgencyWorkflowCopy {
  if (language && language in COPY) {
    return COPY[language as Language];
  }
  return COPY.en;
}

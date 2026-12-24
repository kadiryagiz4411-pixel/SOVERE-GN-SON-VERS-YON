import { PLAN_PRICES_USD, SINGLE_PASS_USD, annualPerMonthUsd, formatUsd, PLAN_PRICES_CENTS } from '@/config/money';
import { getTierById } from '@/config/pricing';

/**
 * Sovereign Entitlement Engine — v1
 * ──────────────────────────────────
 * Strict, hierarchical feature gating.
 * Every higher tier includes 100% of all lower-tier features.
 *
 * Tier hierarchy (rank = enforcement level):
 *   free (0) < single_pass (1) < standard (2) < pro (3) < elite (4) < enterprise (5)
 */

// ─── Plan Tier type ────────────────────────────────────────────────────────────

export const PLAN_TIERS = [
  'free', 'single_pass', 'standard', 'pro', 'elite', 'enterprise',
] as const;

export type PlanTier = typeof PLAN_TIERS[number];

function passHint(): string {
  return `Get a Single Pass (${formatUsd(SINGLE_PASS_USD)}) or subscribe to Standard.`;
}

function upgradeHint(plan: 'standard' | 'pro' | 'elite' | 'enterprise'): string {
  const labels = {
    standard: 'Standard',
    pro: 'Pro',
    elite: 'Elite',
    enterprise: 'Enterprise B2B',
  } as const;
  return `Upgrade to ${labels[plan]}. ${formatUsd(PLAN_PRICES_USD[plan].monthly)}/month.`;
}

// ─── Tier rank for comparison ──────────────────────────────────────────────────

export const TIER_RANK: Record<PlanTier, number> = {
  free:        0,
  single_pass: 1,
  standard:    2,
  pro:         3,
  elite:       4,
  enterprise:  5,
};

// ─── Map from Supabase profile.plan_type / subscription_tier → PlanTier ───────

export const PLAN_TYPE_TO_TIER: Record<string, PlanTier> = {
  // Subscription plans
  free:           'free',
  single_pass:    'single_pass',
  standard:       'standard',
  pro:            'pro',
  elite:          'elite',
  enterprise:     'enterprise',
  B2B_ENTERPRISE: 'enterprise',
  enterprise_b2b: 'enterprise',
  enterprise_plus:'enterprise',
  staffing_agency:'enterprise',

  // Aliases for the same Sovereign tiers. Discontinued programs (AppSumo) are deliberately not mapped.
  starter:        'standard',
  agency:         'enterprise',
  b2b:            'enterprise',
};

export function planTypeToTier(planType: string | null | undefined): PlanTier {
  if (!planType) return 'free';
  return PLAN_TYPE_TO_TIER[planType] ?? 'free';
}

// ─── Feature key constants ─────────────────────────────────────────────────────

export const FEATURES = {
  // ── Tier 0 — free (these should never block, just documenting) ──────────────
  // (free tier has no gated features — basic UI only)

  // ── Tier 1 — single_pass ────────────────────────────────────────────────────
  SINGLE_CV_OPTIMIZE:      'SINGLE_CV_OPTIMIZE',
  SINGLE_JOB_MATCH:        'SINGLE_JOB_MATCH',
  BASIC_PDF_EXPORT:        'BASIC_PDF_EXPORT',

  // ── Tier 2 — standard ────────────────────────────────────────────────────────
  MONTHLY_CV_OPTIMIZE:     'MONTHLY_CV_OPTIMIZE',
  MONTHLY_COVER_LETTER:    'MONTHLY_COVER_LETTER',
  STANDARD_TEMPLATES:      'STANDARD_TEMPLATES',

  // ── Tier 3 — pro ─────────────────────────────────────────────────────────────
  UNLIMITED_CV_OPTIMIZE:   'UNLIMITED_CV_OPTIMIZE',
  UNLIMITED_COVER_LETTER:  'UNLIMITED_COVER_LETTER',
  PREMIUM_TEMPLATES:       'PREMIUM_TEMPLATES',
  ATS_KEYWORD_INJECTOR:    'ATS_KEYWORD_INJECTOR',
  MULTI_LANGUAGE_SUPPORT:  'MULTI_LANGUAGE_SUPPORT',

  // ── Tier 4 — elite ───────────────────────────────────────────────────────────
  AI_INTERVIEW_SIMULATOR:  'AI_INTERVIEW_SIMULATOR',
  FREELANCE_PITCH_GEN:     'FREELANCE_PITCH_GEN',
  PRIORITY_LLM_SPEED:      'PRIORITY_LLM_SPEED',
  PORTFOLIO_WEB_EXPORT:    'PORTFOLIO_WEB_EXPORT',
  CV_FRAUD_ANALYZER:       'CV_FRAUD_ANALYZER',
  LEADERBOARD_EXPORT:      'LEADERBOARD_EXPORT',

  // ── Tier 5 — enterprise ──────────────────────────────────────────────────────
  BULK_CV_PARSER:           'BULK_CV_PARSER',
  MULTI_SEAT_ACCESS:        'MULTI_SEAT_ACCESS',
  AI_FRAUD_DETECTOR:        'AI_FRAUD_DETECTOR',
  XAI_COMPLIANCE_REPORTS:   'XAI_COMPLIANCE_REPORTS',
  TALENT_POOL_VECTOR_SEARCH:'TALENT_POOL_VECTOR_SEARCH',
  BATCH_EXPORT_CSV:         'BATCH_EXPORT_CSV',
  GDPR_COMPLIANCE_EXPORT:   'GDPR_COMPLIANCE_EXPORT',
} as const;

export type FeatureKey = typeof FEATURES[keyof typeof FEATURES];

// ─── FeatureGate descriptor ────────────────────────────────────────────────────

export interface FeatureGate {
  featureKey:  FeatureKey;
  minTier:     PlanTier;
  title:       string;
  description: string;
  upgradeHint: string;
}

// ─── Feature gate registry ─────────────────────────────────────────────────────

export const FEATURE_GATES: Record<FeatureKey, FeatureGate> = {
  // single_pass ────────────────────────────────────────────────────────────────
  SINGLE_CV_OPTIMIZE: {
    featureKey:  'SINGLE_CV_OPTIMIZE',
    minTier:     'single_pass',
    title:       '1× Tailored CV Optimization',
    description: 'One-time full CV optimization against a job description.',
    upgradeHint: passHint(),
  },
  SINGLE_JOB_MATCH: {
    featureKey:  'SINGLE_JOB_MATCH',
    minTier:     'single_pass',
    title:       '1× Job Match & ATS Score',
    description: 'One-time ATS job match scan with keyword gap analysis.',
    upgradeHint: passHint(),
  },
  BASIC_PDF_EXPORT: {
    featureKey:  'BASIC_PDF_EXPORT',
    minTier:     'single_pass',
    title:       'PDF Export',
    description: 'Download your CV or proposal as a PDF.',
    upgradeHint: passHint(),
  },

  // standard ───────────────────────────────────────────────────────────────────
  MONTHLY_CV_OPTIMIZE: {
    featureKey:  'MONTHLY_CV_OPTIMIZE',
    minTier:     'standard',
    title:       'CV Optimization',
    description: 'Tailored CV optimization, paid from your monthly credits (20 credits per generation). There is no separate monthly cap.',
    upgradeHint: upgradeHint('standard'),
  },
  MONTHLY_COVER_LETTER: {
    featureKey:  'MONTHLY_COVER_LETTER',
    minTier:     'standard',
    title:       'Cover Letter Generation',
    description: 'Custom cover letters and proposals, paid from your monthly credits (20 credits per generation). There is no separate monthly cap.',
    upgradeHint: upgradeHint('standard'),
  },
  STANDARD_TEMPLATES: {
    featureKey:  'STANDARD_TEMPLATES',
    minTier:     'standard',
    title:       'Standard Templates (reserved)',
    description: 'Reserved. No resume template library is offered today and this gate does not unlock anything.',
    upgradeHint: upgradeHint('standard'),
  },

  // pro ────────────────────────────────────────────────────────────────────────
  UNLIMITED_CV_OPTIMIZE: {
    featureKey:  'UNLIMITED_CV_OPTIMIZE',
    minTier:     'pro',
    title:       'High-Volume CV Optimizations',
    description: 'Tailored CV optimizations, limited only by your monthly credits (20 credits per generation).',
    upgradeHint: upgradeHint('pro'),
  },
  UNLIMITED_COVER_LETTER: {
    featureKey:  'UNLIMITED_COVER_LETTER',
    minTier:     'pro',
    title:       'High-Volume Cover Letters',
    description: 'Generate custom cover letters from your monthly credits (20 credits per generation).',
    upgradeHint: upgradeHint('pro'),
  },
  PREMIUM_TEMPLATES: {
    featureKey:  'PREMIUM_TEMPLATES',
    minTier:     'pro',
    title:       'Premium Templates (reserved)',
    description: 'Reserved. No resume template library is offered today and this gate does not unlock anything.',
    upgradeHint: upgradeHint('pro'),
  },
  ATS_KEYWORD_INJECTOR: {
    featureKey:  'ATS_KEYWORD_INJECTOR',
    minTier:     'pro',
    title:       'ATS Keyword Injector',
    description: 'Automatically inject ATS-optimized keywords from job descriptions into your CV.',
    upgradeHint: upgradeHint('pro'),
  },
  MULTI_LANGUAGE_SUPPORT: {
    featureKey:  'MULTI_LANGUAGE_SUPPORT',
    minTier:     'pro',
    title:       'CV Output Language (reserved)',
    description: 'Reserved. The language of a generated CV is not restricted by plan today and this gate does not unlock anything.',
    upgradeHint: upgradeHint('pro'),
  },

  // elite ──────────────────────────────────────────────────────────────────────
  AI_INTERVIEW_SIMULATOR: {
    featureKey:  'AI_INTERVIEW_SIMULATOR',
    minTier:     'elite',
    title:       'Interview Simulator',
    description: 'Interactive text and voice interview practice, technical and behavioral.',
    upgradeHint: upgradeHint('elite'),
  },
  FREELANCE_PITCH_GEN: {
    featureKey:  'FREELANCE_PITCH_GEN',
    minTier:     'elite',
    title:       'Freelance Pitch Generator',
    description: 'Client pitch and proposal generation for freelancers.',
    upgradeHint: upgradeHint('elite'),
  },
  PRIORITY_LLM_SPEED: {
    featureKey:  'PRIORITY_LLM_SPEED',
    minTier:     'elite',
    title:       'Priority Speed',
    description: 'Reserved for Elite. No separate execution queue is used today, so this gate changes nothing in how fast a request runs.',
    upgradeHint: upgradeHint('elite'),
  },
  PORTFOLIO_WEB_EXPORT: {
    featureKey:  'PORTFOLIO_WEB_EXPORT',
    minTier:     'elite',
    title:       'Portfolio Web Export',
    description: 'Export your CV as a personal portfolio website (HTML/hosted).',
    upgradeHint: upgradeHint('elite'),
  },
  CV_FRAUD_ANALYZER: {
    featureKey:  'CV_FRAUD_ANALYZER',
    minTier:     'elite',
    title:       'Document Consistency Notes',
    description: 'Extract what a CV states and note dates or sections the document leaves unclear. No judgement of the person.',
    upgradeHint: upgradeHint('elite'),
  },
  LEADERBOARD_EXPORT: {
    featureKey:  'LEADERBOARD_EXPORT',
    minTier:     'elite',
    title:       'Document Report CSV / Excel Export',
    description: 'One-click export of document reports (requirements, evidence and excerpts) to CSV and XLSX.',
    upgradeHint: upgradeHint('elite'),
  },

  // enterprise ─────────────────────────────────────────────────────────────────
  BULK_CV_PARSER: {
    featureKey:  'BULK_CV_PARSER',
    minTier:     'enterprise',
    title:       'Bulk CV Parser',
    description: 'Bulk upload of up to 2,000 CV files per upload for your team, with a document report for each file. The 2,000 figure is an upload queue limit, not a verified full-batch processing result.',
    upgradeHint: upgradeHint('enterprise'),
  },
  MULTI_SEAT_ACCESS: {
    featureKey:  'MULTI_SEAT_ACCESS',
    minTier:     'enterprise',
    title:       'Multi-Seat Team Workspace',
    description: 'Organization workspace. The seat limit is the limit stored for the organization.',
    upgradeHint: upgradeHint('enterprise'),
  },
  AI_FRAUD_DETECTOR: {
    featureKey:  'AI_FRAUD_DETECTOR',
    minTier:     'enterprise',
    title:       'Document Extraction Notes',
    description: 'Structured extraction of what each CV states, with ambiguous or missing information listed. No scoring or assessment of people.',
    upgradeHint: upgradeHint('enterprise'),
  },
  XAI_COMPLIANCE_REPORTS: {
    featureKey:  'XAI_COMPLIANCE_REPORTS',
    minTier:     'enterprise',
    title:       'Source-Evidence Reports and Audit Log',
    description: 'Source-excerpt audit logs and PDF export of document reports, for your own records.',
    upgradeHint: upgradeHint('enterprise'),
  },
  TALENT_POOL_VECTOR_SEARCH: {
    featureKey:  'TALENT_POOL_VECTOR_SEARCH',
    minTier:     'enterprise',
    title:       'Document Library Search',
    description: 'Keyword search across the stored document reports of your organization.',
    upgradeHint: upgradeHint('enterprise'),
  },
  BATCH_EXPORT_CSV: {
    featureKey:  'BATCH_EXPORT_CSV',
    minTier:     'enterprise',
    title:       'Batch Document CSV Export',
    description: 'One-click export of the full set of document reports to CSV/Excel format.',
    upgradeHint: upgradeHint('enterprise'),
  },
  GDPR_COMPLIANCE_EXPORT: {
    featureKey:  'GDPR_COMPLIANCE_EXPORT',
    minTier:     'enterprise',
    title:       'GDPR / KVKK Audit Export',
    description: 'Export of the access log and stored document data, to help you answer access and deletion requests. It is not legal advice and does not make you compliant by itself.',
    upgradeHint: upgradeHint('enterprise'),
  },
};

// ─── Core access check ─────────────────────────────────────────────────────────

/**
 * Returns true if `userTier` is at or above the feature's minimum required tier.
 */
export function canAccess(userTier: PlanTier, featureKey: FeatureKey): boolean {
  const gate = FEATURE_GATES[featureKey];
  if (!gate) return false;
  return TIER_RANK[userTier] >= TIER_RANK[gate.minTier];
}

/**
 * Returns true if the user's plan_type string gives access to `featureKey`.
 */
export function canAccessByPlanType(planType: string | null | undefined, featureKey: FeatureKey): boolean {
  return canAccess(planTypeToTier(planType), featureKey);
}

export function getRequiredTierFor(featureKey: FeatureKey): PlanTier {
  return FEATURE_GATES[featureKey]?.minTier ?? 'enterprise';
}

export function getGate(featureKey: FeatureKey): FeatureGate | undefined {
  return FEATURE_GATES[featureKey];
}

// ─── Tier display metadata (for UpgradeModal) ──────────────────────────────────

export interface TierMeta {
  label:        string;
  priceMonthly: number;
  priceAnnual:  number;
  accentClass:  string;       // Tailwind text color for this tier
  borderClass:  string;       // Tailwind border color
  bgClass:      string;       // Tailwind bg gradient
  badgeClass:   string;       // Tailwind badge styling
  topFeatures:  string[];     // 4-5 bullet points shown in the modal
}

function tierFeatures(id: string, fallback: string[]): string[] {
  const features = getTierById(id)?.features ?? fallback;
  return features.slice(0, 6);
}

export const TIER_META: Record<PlanTier, TierMeta> = {
  free: {
    label: 'Free', priceMonthly: 0, priceAnnual: 0,
    accentClass: 'text-slate-400',
    borderClass: 'border-slate-600',
    bgClass: 'from-slate-800/40 to-slate-900',
    badgeClass: 'bg-slate-700 text-slate-300',
    topFeatures: ['Basic CV generation', '15 daily proposals'],
  },
  single_pass: {
    label: 'Single Pass',
    priceMonthly: PLAN_PRICES_USD.single_pass.oneTime,
    priceAnnual: PLAN_PRICES_USD.single_pass.oneTime,
    accentClass: 'text-teal-400',
    borderClass: 'border-teal-500/40',
    bgClass: 'from-teal-900/30 to-slate-900',
    badgeClass: 'bg-teal-500/20 text-teal-300 border border-teal-500/30',
    topFeatures: tierFeatures('single_pass', [
      'One tailored resume optimization',
      'One job match and compatibility report',
      'Instant PDF export',
    ]),
  },
  standard: {
    label: 'Standard',
    priceMonthly: PLAN_PRICES_USD.standard.monthly,
    priceAnnual: annualPerMonthUsd(PLAN_PRICES_CENTS.standard.annual),
    accentClass: 'text-slate-200',
    borderClass: 'border-slate-500/50',
    bgClass: 'from-slate-800/60 to-slate-900',
    badgeClass: 'bg-slate-600/30 text-slate-200 border border-slate-500/40',
    topFeatures: tierFeatures('standard', []),
  },
  pro: {
    label: 'Pro',
    priceMonthly: PLAN_PRICES_USD.pro.monthly,
    priceAnnual: annualPerMonthUsd(PLAN_PRICES_CENTS.pro.annual),
    accentClass: 'text-violet-400',
    borderClass: 'border-violet-500/60',
    bgClass: 'from-violet-900/30 to-slate-900',
    badgeClass: 'bg-violet-500/20 text-violet-300 border border-violet-500/30',
    topFeatures: tierFeatures('pro', []),
  },
  elite: {
    label: 'Elite',
    priceMonthly: PLAN_PRICES_USD.elite.monthly,
    priceAnnual: annualPerMonthUsd(PLAN_PRICES_CENTS.elite.annual),
    accentClass: 'text-amber-400',
    borderClass: 'border-amber-500/50',
    bgClass: 'from-amber-900/25 to-slate-900',
    badgeClass: 'bg-amber-500/20 text-amber-300 border border-amber-500/30',
    topFeatures: tierFeatures('elite', []),
  },
  enterprise: {
    label: 'Enterprise / Agency',
    priceMonthly: PLAN_PRICES_USD.enterprise.monthly,
    priceAnnual: annualPerMonthUsd(PLAN_PRICES_CENTS.enterprise.annual),
    accentClass: 'text-yellow-400',
    borderClass: 'border-yellow-600/50',
    bgClass: 'from-yellow-900/20 to-slate-900',
    badgeClass: 'bg-yellow-600/20 text-yellow-300 border border-yellow-600/30',
    topFeatures: tierFeatures('enterprise', []),
  },
};

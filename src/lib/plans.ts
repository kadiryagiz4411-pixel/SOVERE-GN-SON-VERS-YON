// Plan System for Sovereign
// Recurring subscription helpers
// NOTE: Canonical pricing config is now src/config/pricing.ts
// This file retains feature-gate logic used throughout the app.

import { PLAN_PRICES_USD } from '@/config/money';
import { createCheckout } from '@/config/plans';
import { sanitizeCheckoutUrl } from '@/lib/checkout';

export type PlanType = 'free' | 'standard' | 'pro' | 'elite' | 'B2B_ENTERPRISE';

export interface PlanLimits {
  dailyProposals: number | 'unlimited';
  dailyDownloads: number | 'unlimited';
  dailyCVGenerations: number | 'unlimited';
  canSaveHistory: boolean;
  canExport: boolean;
  // Pro features
  hasCompanyRewriting: boolean;
  hasAcceptanceScore: boolean;
  hasToneOptimization: boolean;
  // Elite features
  hasDecisionMakerIdentification: boolean;
  hasOutreachMessages: boolean;
  hasFullStrategy: boolean;
}

export const PLAN_LIMITS: Record<PlanType, PlanLimits> = {
  // Standard tier — basic AI tools
  standard: {
    dailyProposals: 25,
    dailyDownloads: 10,
    dailyCVGenerations: 2,
    canSaveHistory: true,
    canExport: true,
    hasCompanyRewriting: false,
    hasAcceptanceScore: false,
    hasToneOptimization: false,
    hasDecisionMakerIdentification: false,
    hasOutreachMessages: false,
    hasFullStrategy: false,
  },
  // B2B Enterprise — HR teams
  B2B_ENTERPRISE: {
    dailyProposals: 'unlimited',
    dailyDownloads: 'unlimited',
    dailyCVGenerations: 'unlimited',
    canSaveHistory: true,
    canExport: true,
    hasCompanyRewriting: true,
    hasAcceptanceScore: true,
    hasToneOptimization: true,
    hasDecisionMakerIdentification: true,
    hasOutreachMessages: true,
    hasFullStrategy: true,
  },
  free: {
    dailyProposals: 15,
    dailyDownloads: 5,
    dailyCVGenerations: 1,
    canSaveHistory: true,
    canExport: true,
    hasCompanyRewriting: false,
    hasAcceptanceScore: false,
    hasToneOptimization: false,
    hasDecisionMakerIdentification: false,
    hasOutreachMessages: false,
    hasFullStrategy: false,
  },
  pro: {
    dailyProposals: 'unlimited',
    dailyDownloads: 'unlimited',
    dailyCVGenerations: 3,
    canSaveHistory: true,
    canExport: true,
    hasCompanyRewriting: true,
    hasAcceptanceScore: true,
    hasToneOptimization: true,
    hasDecisionMakerIdentification: false,
    hasOutreachMessages: false,
    hasFullStrategy: false,
  },
  elite: {
    dailyProposals: 'unlimited',
    dailyDownloads: 'unlimited',
    dailyCVGenerations: 'unlimited',
    canSaveHistory: true,
    canExport: true,
    hasCompanyRewriting: true,
    hasAcceptanceScore: true,
    hasToneOptimization: true,
    hasDecisionMakerIdentification: true,
    hasOutreachMessages: true,
    hasFullStrategy: true,
  },
};

export const PLAN_PRICES = {
  standard: PLAN_PRICES_USD.standard,
  pro: PLAN_PRICES_USD.pro,
  elite: PLAN_PRICES_USD.elite,
  enterprise: PLAN_PRICES_USD.enterprise,
};

// Credits granted per plan on subscription
export const PLAN_CREDITS: Record<string, number> = {
  free: 100,
  standard: 500,
  pro: 2500,
  elite: 5000,
  B2B_ENTERPRISE: 10000,
};

/**
 * Client-side informational costs. Server enforcement lives in
 * server/_lib/aiPolicy.ts and remains authoritative.
 * CV/proposal generation: 20. Match, optimize, follow-up, parse, B2B: 0.
 */
export const CREDIT_COSTS = {
  proposal: 20,
  cv: 20,
  smartMatch: 0,
  optimize: 0,
  followup: 0,
  parseDom: 0,
  batchEvaluate: 0,
};

export const ACTION_COST_MATRIX = [
  { action: 'cv', credits: 20, authority: 'server', display: 'client' },
  { action: 'proposal', credits: 20, authority: 'server', display: 'client' },
  { action: 'smart_match', credits: 0, authority: 'server', display: 'client' },
  { action: 'optimize_proposal', credits: 0, authority: 'server', display: 'client' },
  { action: 'followup', credits: 0, authority: 'server', display: 'client' },
  { action: 'parse_dom', credits: 0, authority: 'server', display: 'client' },
  { action: 'batch_evaluate', credits: 0, authority: 'server', display: 'client' },
] as const;

export const getAnnualSavings = (plan: 'pro' | 'elite') => {
  const monthly = PLAN_PRICES[plan].monthly;
  const annual = PLAN_PRICES[plan].annual;
  return (monthly * 12) - annual;
};

// Checkout URLs — resolved from src/config/plans.ts
// (variant IDs + env URLs). Default billing cycle is monthly so callers
// that omit the second arg never silently open the yearly checkout.
export const CHECKOUT_URLS = {
  standard: {
    monthly: createCheckout('standard', 'monthly'),
    annual: createCheckout('standard', 'yearly'),
  },
  pro: {
    monthly: createCheckout('pro', 'monthly'),
    annual: createCheckout('pro', 'yearly'),
  },
  elite: {
    monthly: createCheckout('elite', 'monthly'),
    annual: createCheckout('elite', 'yearly'),
  },
  enterprise: {
    monthly: createCheckout('enterprise', 'monthly'),
    annual: createCheckout('enterprise', 'yearly'),
  },
};

export const getCheckoutUrl = (
  plan: 'standard' | 'pro' | 'elite' | 'enterprise',
  isAnnual: boolean = false,
): string => {
  return sanitizeCheckoutUrl(createCheckout(plan, isAnnual ? 'yearly' : 'monthly'));
};


// App domain: the apex is the single canonical production origin (www redirects to it).
export const APP_DOMAIN =
  (typeof import.meta !== 'undefined' &&
    String((import.meta as ImportMeta & { env?: Record<string, string> }).env?.VITE_APP_URL || '').trim()) ||
  'https://sovereignapp.pro';

// Feature metadata for UI
export interface FeatureMeta {
  name: string;
  description: string;
  tier: 'pro' | 'elite';
  icon?: string;
}

export const FEATURE_META: Record<keyof Omit<PlanLimits, 'dailyProposals' | 'dailyDownloads' | 'dailyCVGenerations'>, FeatureMeta> = {
  canSaveHistory: {
    name: 'Save Proposal History',
    description: 'Keep all your proposals organized and accessible',
    tier: 'pro',
  },
  canExport: {
    name: 'Export Proposals',
    description: 'Download your proposals in multiple formats',
    tier: 'pro',
  },
  hasCompanyRewriting: {
    name: 'Company-Specific Rewriting',
    description: 'Tailored text optimized for specific companies and roles',
    tier: 'pro',
  },
  hasAcceptanceScore: {
    name: 'Advisory fit estimate',
    description: 'An advisory estimate of how your text matches the job. Not a hiring probability.',
    tier: 'pro',
  },
  hasToneOptimization: {
    name: 'Tone & Structure Optimization',
    description: 'Perfect your message clarity, tone, and structure',
    tier: 'pro',
  },
  hasDecisionMakerIdentification: {
    name: 'Suggested contact roles',
    description: 'Estimates likely reviewer roles from the job text. It does not identify a named person.',
    tier: 'elite',
  },
  hasOutreachMessages: {
    name: 'Outreach Message Generation',
    description: 'LinkedIn and email drafts that you review and send yourself',
    tier: 'elite',
  },
  hasFullStrategy: {
    name: 'Full application strategy',
    description: 'Draft notes on your own proposal text. Suggestions are estimates, not a hiring probability.',
    tier: 'elite',
  },
};

export const getPlanLimits = (plan: string): PlanLimits => {
  if (plan === 'B2B_ENTERPRISE' || plan === 'enterprise' || plan === 'enterprise_b2b') {
    return PLAN_LIMITS.B2B_ENTERPRISE;
  }
  const planKey = plan.toLowerCase() as PlanType;
  return PLAN_LIMITS[planKey] || PLAN_LIMITS.free;
};

export const isPaidPlan = (plan: string): boolean => {
  const p = String(plan ?? '').toLowerCase();
  if (!p || p === 'free' || p === 'basic' || p === 'none') return false;
  // Discontinued programs (AppSumo labels such as appsumo_b2b) are never a paid Sovereign plan.
  if (p.includes('appsumo')) return false;
  return (
    p === 'standard' ||
    p === 'pro' ||
    p === 'elite' ||
    p === 'b2b_enterprise' ||
    p.includes('enterprise') ||
    p.includes('b2b') ||
    p.includes('tier_1') ||
    p.includes('tier_2') ||
    p.includes('tier_3') ||
    p.includes('tier1') ||
    p.includes('tier2') ||
    p.includes('tier3')
  );
};

export const isElitePlan = (plan: string): boolean => {
  return plan === 'elite' || plan === 'B2B_ENTERPRISE' || plan === 'enterprise';
};

export const isProPlan = (plan: string): boolean => {
  return plan === 'pro' || isElitePlan(plan);
};

export const canAccessFeature = (
  plan: string,
  feature: keyof PlanLimits
): boolean => {
  const limits = getPlanLimits(plan);
  const value = limits[feature];
  
  if (typeof value === 'boolean') return value;
  if (value === 'unlimited') return true;
  return value > 0;
};

export const getRequiredPlanForFeature = (feature: keyof Omit<PlanLimits, 'dailyProposals' | 'dailyDownloads' | 'dailyCVGenerations'>): 'pro' | 'elite' => {
  return FEATURE_META[feature]?.tier || 'pro';
};

export const getDailyLimit = (plan: string): number => {
  const limits = getPlanLimits(plan);
  return limits.dailyProposals === 'unlimited' ? Infinity : limits.dailyProposals;
};

export const getDownloadLimit = (plan: string): number => {
  const limits = getPlanLimits(plan);
  return limits.dailyDownloads === 'unlimited' ? Infinity : limits.dailyDownloads;
};

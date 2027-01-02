/**
 * Source-adapter catalog for the existing opportunity collectors.
 * This file documents permission status and wraps existing fetchers.
 * It does not add new HTML collectors.
 */

export type SourcePermission = 'public_api' | 'public_rss' | 'unresolved_html' | 'user_initiated';

export interface OpportunityAdapterMeta {
  id: string;
  name: string;
  sourceType: 'api' | 'rss' | 'html' | 'extension';
  permission: SourcePermission;
  listingType: 'job' | 'freelance' | 'mixed';
  notes: string;
}

export const OPPORTUNITY_ADAPTERS: OpportunityAdapterMeta[] = [
  {
    id: 'freelancer-api',
    name: 'Freelancer',
    sourceType: 'api',
    permission: 'public_api',
    listingType: 'freelance',
    notes: 'Uses the public Freelancer projects API already integrated in opportunitySources.ts.',
  },
  {
    id: 'remotive-api',
    name: 'Remotive',
    sourceType: 'api',
    permission: 'public_api',
    listingType: 'job',
    notes: 'Public Remotive API. Coverage is Remotive catalogue only.',
  },
  {
    id: 'remoteok-api',
    name: 'Remote OK',
    sourceType: 'api',
    permission: 'public_api',
    listingType: 'job',
    notes: 'Public Remote OK API when reachable.',
  },
  {
    id: 'wwr-rss',
    name: 'We Work Remotely',
    sourceType: 'rss',
    permission: 'public_rss',
    listingType: 'job',
    notes: 'Public category RSS feeds.',
  },
  {
    id: 'upwork-rss',
    name: 'Upwork',
    sourceType: 'rss',
    permission: 'public_rss',
    listingType: 'freelance',
    notes: 'Public RSS endpoint already in the collector. Frequently blocked; a feed fetch is not listing verification.',
  },
  {
    id: 'linkedin-guest',
    name: 'LinkedIn',
    sourceType: 'html',
    permission: 'unresolved_html',
    listingType: 'job',
    notes: 'Existing guest HTML fetch. Not expanded. Terms remain unresolved.',
  },
  {
    id: 'fiverr-html',
    name: 'Fiverr',
    sourceType: 'html',
    permission: 'unresolved_html',
    listingType: 'freelance',
    notes: 'Existing public search HTML fetch. Not expanded. Terms remain unresolved.',
  },
  {
    id: 'remoteco-html',
    name: 'Remote.co',
    sourceType: 'html',
    permission: 'unresolved_html',
    listingType: 'job',
    notes: 'Existing public search page fetch. Not expanded. Remotive and Remote OK are fetched separately through their public APIs.',
  },
  {
    id: 'indiehackers-html',
    name: 'Indie Hackers',
    sourceType: 'html',
    permission: 'unresolved_html',
    listingType: 'job',
    notes: 'Existing public jobs page fetch. Not expanded.',
  },
  {
    id: 'extension-ingest',
    name: 'Chrome extension',
    sourceType: 'extension',
    permission: 'user_initiated',
    listingType: 'mixed',
    notes: 'Reads only the page the user asked to analyse.',
  },
];

export function adapterByName(name: string): OpportunityAdapterMeta | undefined {
  return OPPORTUNITY_ADAPTERS.find((adapter) => adapter.name === name);
}

export function unresolvedHtmlAdapters(): OpportunityAdapterMeta[] {
  return OPPORTUNITY_ADAPTERS.filter((adapter) => adapter.permission === 'unresolved_html');
}

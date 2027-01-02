/**
 * Paths the React app actually serves. Used to return HTTP 404 for unknown URLs
 * instead of the generic application shell.
 */

const EXACT_PATHS = new Set([
  '/',
  '/auth',
  '/reset-password',
  '/onboarding',
  '/profile',
  '/proposals',
  '/pricing',
  '/demo',
  '/features',
  '/privacy',
  '/terms',
  '/refund',
  '/Terms',
  '/Privacy',
  '/Refund',
  '/terms-of-service',
  '/privacy-policy',
  '/refund-policy',
  '/contact',
  '/upgrade-success',
  '/welcome',
  '/pay',
  '/elite-activated',
  '/admin',
  '/admin/growth',
  '/tools',
  '/enterprise',
  '/reports',
  '/invite',
  '/install',
  '/reviews',
  '/cv-builder',
  '/cvbuilder',
  '/cv',
  '/dashboard',
  '/dashboard/builder',
  '/dashboard/evaluator',
  '/dashboard/analyzer',
  '/dashboard/candidates',
  '/dashboard/command-center',
  '/dashboard/proposals',
  '/dashboard/intelligence',
  '/checkout',
  '/buy',
  '/redeem',
  '/pipeline',
  '/b2b',
  '/b2b/talent-pool',
  '/apply-queue',
  '/opportunities',
  '/career-change',
  '/organization',
  '/interview-simulator',
  '/portfolio-builder',
  '/cv-analyzer',
  '/batch-upload',
  '/cv-batch-analyzer',
  '/team',
  '/talent-pool',
  '/batch-proposal',
  '/knowledge-base',
  '/crm',
  '/settings/billing',
  '/ref',
  '/fit-score',
  '/cv-job-match',
  '/proposal-checker',
  '/proposals-for',
  '/affiliates',
  '/acceptance-score',
  '/freelance-jobs',
  '/upwork-proposal-guide',
  '/upwork-proposal-checker',
  '/fiverr-gig-optimizer',
  '/fiverr-gig-description-guide',
  '/freelance-application-tracker',
  '/freelance-job-application-guide',
]);

const PREFIXES = [
  '/auth/',
  '/reports/',
  '/invite/',
  '/checkout/',
  '/buy/',
  '/share/',
  '/get-hired-at/',
  '/how-to-get-job-at/',
  '/resume-for/',
  '/ats-resume-checker/',
  '/best-resume-for/',
  '/upwork-proposal/',
  '/fiverr-proposal/',
  '/best-proposal/',
  '/acceptance-rate/',
  '/p/',
  '/proposal/',
  '/resume/',
  '/proposal-template/',
  '/proposals-for/',
];

export function normalizeAppPath(pathname: string): string {
  const path = (pathname || '/').split('?')[0].split('#')[0] || '/';
  if (path.length > 1) return path.replace(/\/+$/, '') || '/';
  return '/';
}

export function isKnownAppPath(pathname: string): boolean {
  const path = normalizeAppPath(pathname);
  if (EXACT_PATHS.has(path)) return true;
  return PREFIXES.some((prefix) => path.startsWith(prefix) && path.length > prefix.length);
}

export function notFoundHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, follow" />
  <title>Page not found | Sovereign</title>
</head>
<body>
  <main>
    <h1>This page is not in the app</h1>
    <p>The address does not match a Sovereign page.</p>
    <p><a href="/">Home</a> · <a href="/tools">Tools</a> · <a href="/pricing">Pricing</a></p>
  </main>
</body>
</html>`;
}

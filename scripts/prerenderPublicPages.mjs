#!/usr/bin/env node
/**
 * Build step (runs after `vite build`): writes crawler-readable HTML for the public pages a reviewer must
 * be able to read without JavaScript (home, pricing, features, Terms, Privacy, Refund, Contact, match checker).
 *
 *  - The Terms / Privacy / Refund / Contact markup is rendered from the REAL page components.
 *  - Home / pricing / features are rendered from src/prerender/StaticPages.tsx, which reads the same
 *    pricing configuration as the live pricing page.
 *  - Each page gets its own <title>, description and canonical URL (https://sovereignapp.pro<path>).
 *  - The ORIGINAL application shell (empty <div id="root">) is kept as dist/app-shell.html, with the home-page-specific
 *    head parts removed (canonical, og:url, JSON-LD, the home summary in <noscript>). vercel.json rewrites every
 *    React application route (/dashboard, /auth, ...) to /app-shell, so those routes never receive the home page HTML.
 *
 * The static markup is placed inside <div id="root">. The browser build uses createRoot (not hydrate), so
 * React simply replaces it when the application mounts. Output: dist/index.html (home), dist/<route>/index.html;
 * Vercel serves these static files before the SPA rewrite. Nothing here connects to any network or database.
 *
 *   node scripts/prerenderPublicPages.mjs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const ORIGIN = 'https://sovereignapp.pro';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The application shell used for every React route that is not prerendered: the original index.html with an empty
 * #root and without anything that describes the home page (canonical, og:url, SoftwareApplication JSON-LD, and the
 * home summary inside <noscript>). Each route then sets its own title and canonical through SEOHead.
 */
export function buildAppShell(template) {
  if (!/<div id="root"><\/div>/.test(template)) throw new Error('prerender: <div id="root"></div> not found: refusing to build the app shell from an already prerendered file');
  let out = template;
  out = out.replace(/\s*<!--\s*Canonical[^>]*-->/i, '');
  out = out.replace(/\s*<link\s+rel="canonical"[^>]*>/gi, '');
  out = out.replace(/\s*<meta\s+property="og:url"[^>]*>/gi, '');
  out = out.replace(/\s*<!--\s*Organization Schema[^>]*-->/i, '');
  out = out.replace(/\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/gi, '');
  out = out.replace(
    /<noscript>\s*<main[\s\S]*?<\/main>\s*<\/noscript>/i,
    '<noscript><main style="max-width:760px;margin:0 auto;padding:24px;font-family:Inter,system-ui,sans-serif;line-height:1.5"><p>Sovereign needs JavaScript to run the application.</p><p><a href="/">Home</a> \u00b7 <a href="/pricing">Pricing</a> \u00b7 <a href="/terms">Terms of Service</a> \u00b7 <a href="/privacy">Privacy Policy</a> \u00b7 <a href="/refund">Refund Policy</a> \u00b7 <a href="/contact">Contact</a></p></main></noscript>',
  );
  return out;
}

export function applyPage(template, page) {
  const url = page.path === '/' ? ORIGIN : `${ORIGIN}${page.path}`;
  let out = template;
  const must = (re, replacement, label) => {
    if (!re.test(out)) throw new Error(`prerender: ${label} not found in dist/index.html`);
    out = out.replace(re, replacement);
  };
  must(/<title>[\s\S]*?<\/title>/i, `<title>${esc(page.title)}</title>`, '<title>');
  if (/<meta\s+name="description"[^>]*>/i.test(out)) {
    out = out.replace(/<meta\s+name="description"[^>]*>/i, `<meta name="description" content="${esc(page.description)}" />`);
  } else {
    out = out.replace('</head>', `  <meta name="description" content="${esc(page.description)}" />\n</head>`);
  }
  if (/<link\s+rel="canonical"[^>]*>/i.test(out)) {
    out = out.replace(/<link\s+rel="canonical"[^>]*>/i, `<link rel="canonical" href="${url}" />`);
  } else {
    out = out.replace('</head>', `  <link rel="canonical" href="${url}" />\n</head>`);
  }
  out = out.replace(/<meta\s+property="og:url"[^>]*>/i, `<meta property="og:url" content="${url}" />`);
  out = out.replace(/<meta\s+property="og:title"[^>]*>/i, `<meta property="og:title" content="${esc(page.title)}" />`);
  out = out.replace(/<meta\s+property="og:description"[^>]*>/i, `<meta property="og:description" content="${esc(page.description)}" />`);
  must(/<div id="root"><\/div>/, `<div id="root">${page.html}</div>`, '<div id="root">');
  return out;
}

async function main() {
  const indexPath = join(DIST, 'index.html');
  if (!existsSync(indexPath)) throw new Error('dist/index.html is missing: run "vite build" first');
  const shellPath = join(DIST, 'app-shell.html');
  const original = readFileSync(indexPath, 'utf8');
  // 1. Keep the original application shell BEFORE anything overwrites dist/index.html.
  //    buildAppShell() throws unless dist/index.html is the untouched Vite output
  //    (empty #root), so a stale app-shell.html left in dist/ by an earlier run can
  //    only ever be replaced by a shell built from a fresh index.html - never from
  //    already prerendered home HTML.
  const shell = buildAppShell(original);
  writeFileSync(shellPath, shell);
  console.log(`app shell    ${(shell.length / 1024).toFixed(1)} KiB -> dist\\app-shell.html`);

  const chrome = join(ROOT, 'src', 'prerender', 'StaticChrome.tsx');
  const server = await createServer({
    root: ROOT,
    configFile: false,
    appType: 'custom',
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    esbuild: { jsx: 'automatic' },
    define: { 'import.meta.env.VITE_SUPABASE_URL': '""', 'import.meta.env.VITE_SUPABASE_ANON_KEY': '""', 'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': '""' },
    resolve: {
      alias: [
        { find: /^@\/components\/Header$/, replacement: chrome },
        { find: /^@\/components\/Footer$/, replacement: chrome },
        { find: /^@\//, replacement: join(ROOT, 'src') + '/' },
      ],
    },
  });
  try {
    const mod = await server.ssrLoadModule('/src/prerender/entry.tsx');
    const pages = mod.prerenderAll();
    for (const page of pages) {
      if (!page.html || page.html.length < 500) throw new Error(`prerender: ${page.path} produced almost no HTML`);
      // Home keeps the full original head (title, JSON-LD); the other pages start from the neutral shell.
      const html = applyPage(page.path === '/' ? original : shell, page);
      const target = page.path === '/' ? indexPath : join(DIST, page.path.slice(1), 'index.html');
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, html);
      console.log(`prerendered ${page.path.padEnd(10)} ${(html.length / 1024).toFixed(1)} KiB -> ${target.slice(ROOT.length + 1)}`);
    }
  } finally {
    await server.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

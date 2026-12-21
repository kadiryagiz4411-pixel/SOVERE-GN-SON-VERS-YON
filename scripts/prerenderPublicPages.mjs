#!/usr/bin/env node
/**
 * Build step (runs after `vite build`): writes crawler-readable HTML for the public pages a reviewer must
 * be able to read without JavaScript (home, pricing, features, Terms, Privacy, Refund, Contact).
 *
 *  - The Terms / Privacy / Refund / Contact markup is rendered from the REAL page components.
 *  - Home / pricing / features are rendered from src/prerender/StaticPages.tsx, which reads the same
 *    pricing configuration as the live pricing page.
 *  - Each page gets its own <title>, description and canonical URL (https://sovereignapp.pro<path>).
 *
 * The static markup is placed inside <div id="root">. The browser build uses createRoot (not hydrate), so
 * React simply replaces it when the application mounts. Output: dist/<route>/index.html; Vercel serves these
 * static files before the SPA rewrite. Nothing here connects to any network or database.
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
  const template = readFileSync(indexPath, 'utf8');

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
      const html = applyPage(template, page);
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

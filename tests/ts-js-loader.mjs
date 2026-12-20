/**
 * Test loader.
 *  - maps TypeScript `.js` import specifiers onto `.ts` files and transpiles them;
 *  - resolves the `@/` alias to `src/` so client modules can be imported;
 *  - replaces the two modules that touch the network or the DOM with offline
 *    stubs (the Supabase client and the toast library), so a test never opens a
 *    connection to a real project;
 *  - rewrites `import.meta.env` (Vite-only) to a plain object.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'src');

const STUBS = new Map([
  ['@/integrations/supabase/client', join(HERE, 'stubs', 'supabase-client.mjs')],
  ['sonner', join(HERE, 'stubs', 'sonner.mjs')],
  // Supabase Edge Functions (Deno) import these by jsr: specifier.
  ['jsr:@supabase/supabase-js@2', join(HERE, 'stubs', 'edge-supabase-js.mjs')],
  ['jsr:@supabase/functions-js/edge-runtime.d.ts', join(HERE, 'stubs', 'edge-runtime.mjs')],
]);

function resolveAlias(specifier) {
  const stub = STUBS.get(specifier);
  if (stub) return pathToFileURL(stub).href;
  if (!specifier.startsWith('@/')) return null;
  const base = join(SRC, specifier.slice(2));
  for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (typeof specifier === 'string') {
    const aliased = resolveAlias(specifier);
    if (aliased) return { url: aliased, shortCircuit: true };
    if (specifier.startsWith('https://esm.sh/@supabase/supabase-js')) {
      return { url: pathToFileURL(STUBS.get('jsr:@supabase/supabase-js@2')).href, shortCircuit: true };
    }
    if (specifier === 'sonner') {
      return { url: pathToFileURL(STUBS.get('sonner')).href, shortCircuit: true };
    }
  }
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (typeof specifier === 'string' && specifier.endsWith('.js')) {
      return nextResolve(specifier.replace(/\.js$/, '.ts'), context);
    }
    throw err;
  }
}

export async function load(url, context, nextLoad) {
  if (typeof url === 'string' && url.endsWith('.ts')) {
    const file = fileURLToPath(url);
    const source = readFileSync(file, 'utf8');
    let { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
      },
      fileName: file,
    });
    if (file.startsWith(SRC)) {
      outputText = outputText.replace(/import\.meta\.env/g, '(globalThis.__VITE_ENV__ ??= {})');
    }
    return { format: 'module', source: outputText, shortCircuit: true };
  }
  return nextLoad(url, context);
}

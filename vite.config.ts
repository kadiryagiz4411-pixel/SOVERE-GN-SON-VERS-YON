import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { VitePWA } from "vite-plugin-pwa";

// https://vitejs.dev/config/
/**
 * Production builds must never embed an OpenAI secret in the public browser
 * bundle. Any VITE_* / NEXT_PUBLIC_* variable is inlined into client JS, so a
 * key stored under such a name would be exposed. Use the server-side
 * OPENAI_API_KEY secret (Vercel / Supabase) instead. Only names are reported.
 */
function assertNoBrowserOpenAIKey(mode: string) {
  if (mode !== "production") return;
  const env: Record<string, string | undefined> = { ...loadEnv(mode, process.cwd(), ""), ...process.env };
  const offenders = Object.keys(env).filter(
    (name) => /^(VITE|NEXT_PUBLIC)_.*(OPENAI|OPEN_AI)/i.test(name) && String(env[name] ?? "").trim() !== "",
  );
  if (offenders.length > 0) {
    throw new Error(
      "Refusing to build: " + offenders.join(", ") + " would embed an OpenAI secret in the public browser bundle. Remove it and use the server-side OPENAI_API_KEY secret instead.",
    );
  }
}

function deploymentEnvValue(name: "VERCEL_ENV" | "VERCEL_TARGET_ENV") {
  return String(process.env[`VITE_${name}`] || process.env[name] || "");
}

const IMMUTABLE_DEPLOYMENT_HOST_RE = /-[a-z0-9]{9}-[a-z0-9-]+-projects\.[a-z0-9.-]+$/i;

function checkoutHandoffOriginValue(mode: string) {
  const fileEnv = loadEnv(mode, process.cwd(), "");
  const raw = String(process.env.VITE_CHECKOUT_HANDOFF_ORIGIN || fileEnv.VITE_CHECKOUT_HANDOFF_ORIGIN || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol !== "https:"
      || parsed.username
      || parsed.password
      || parsed.pathname !== "/"
      || parsed.search
      || parsed.hash
      || !host
      || IMMUTABLE_DEPLOYMENT_HOST_RE.test(host)
    ) {
      return "";
    }
    return parsed.origin;
  } catch {
    return "";
  }
}

export default defineConfig(({ mode }) => (assertNoBrowserOpenAIKey(mode), {
  base: "/",
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  // Provide empty-string fallbacks for every VITE_ env var so that the build
  // never crashes when variables are not set in the Vercel project settings.
  define: {
    // Vercel sets VERCEL_ENV at build time. The browser redirect reads the VITE_ names.
    'import.meta.env.VITE_VERCEL_ENV': JSON.stringify(deploymentEnvValue("VERCEL_ENV")),
    'import.meta.env.VITE_VERCEL_TARGET_ENV': JSON.stringify(deploymentEnvValue("VERCEL_TARGET_ENV")),
    'import.meta.env.VITE_SUPABASE_URL':         JSON.stringify(process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''),
    'import.meta.env.VITE_SUPABASE_ANON_KEY':    JSON.stringify(process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || ''),
    'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''),
    'import.meta.env.NEXT_PUBLIC_SUPABASE_URL': JSON.stringify(process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''),
    'import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': JSON.stringify(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || ''),
    // UI-only owner hint (the server re-checks identity from OWNER_EMAILS). No address is hard-coded.
    'import.meta.env.VITE_OWNER_EMAILS':          JSON.stringify(process.env.VITE_OWNER_EMAILS || process.env.OWNER_EMAILS || ''),
  },
  plugins: [
    {
      name: "canonical-deploy-env",
      transformIndexHtml(html: string) {
        return html
          .replaceAll("%VITE_VERCEL_ENV%", deploymentEnvValue("VERCEL_ENV"))
          .replaceAll("%VITE_VERCEL_TARGET_ENV%", deploymentEnvValue("VERCEL_TARGET_ENV"))
          .replaceAll("%VITE_CHECKOUT_HANDOFF_ORIGIN%", checkoutHandoffOriginValue(mode));
      },
    },
    {
      name: "growth-local-api",
      configureServer(server) {
        // Local development only. Production builds never enable the memory store.
        process.env.GROWTH_STORE ||= "memory";
        process.env.GROWTH_SHARE_REPORTS ||= "true";
        process.env.GROWTH_INVITE_ATTRIBUTION ||= "true";
        process.env.GROWTH_ANALYTICS ||= "true";
        process.env.GROWTH_B2B_PILOT ||= "true";
        process.env.GROWTH_EMAIL_LIFECYCLE ||= "false";
        process.env.GROWTH_INVITE_REWARDS ||= "false";
        server.middlewares.use(async (req, res, next) => {
          if (!req.url || !req.url.startsWith("/api/growth")) return next();
          try {
            const mod = await server.ssrLoadModule("/server/growth/router.ts");
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            const method = req.method || "GET";
            const headers = new Headers();
            for (const [key, value] of Object.entries(req.headers)) {
              if (typeof value === "string") headers.set(key, value);
              else if (Array.isArray(value)) headers.set(key, value.join(", "));
            }
            const request = new Request(`http://127.0.0.1${req.url}`, {
              method,
              headers,
              body: method === "GET" || method === "HEAD" ? undefined : Buffer.concat(chunks),
            });
            const response = await mod.default.fetch(request);
            res.statusCode = response.status;
            response.headers.forEach((value: string, key: string) => res.setHeader(key, value));
            res.end(Buffer.from(await response.arrayBuffer()));
          } catch (error) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "growth_local_api_failed" }));
            void error;
          }
        });
      },
    },
    {
      name: "jobs-analyze-local-api",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const pathOnly = String(req.url || "").split("?")[0];
          if (pathOnly !== "/api/jobs/analyze") return next();
          try {
            const mod = await server.ssrLoadModule("/server/jobs/analyze.ts");
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            const method = req.method || "GET";
            const headers = new Headers();
            for (const [key, value] of Object.entries(req.headers)) {
              if (typeof value === "string") headers.set(key, value);
              else if (Array.isArray(value)) headers.set(key, value.join(", "));
            }
            const request = new Request(`http://127.0.0.1${req.url}`, {
              method,
              headers,
              body: method === "GET" || method === "HEAD" ? undefined : Buffer.concat(chunks),
            });
            const handler = mod.default as { fetch: (request: Request) => Promise<Response> };
            const response = await handler.fetch(request);
            res.statusCode = response.status;
            response.headers.forEach((value: string, key: string) => res.setHeader(key, value));
            res.end(Buffer.from(await response.arrayBuffer()));
          } catch (error) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ success: false, error: "Local job analysis failed." }));
            void error;
          }
        });
      },
    },
    react(),
    mode === "development" && componentTagger(),
    // Manifest-only shell. Self-destroying SW uninstalls itself and clears
    // Cache Storage so legacy precaches (including old billing hosts) die.
    // injectRegister:false — app never auto-registers a persistent worker.
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false,
      selfDestroying: true,
      includeAssets: ["favicon.ico", "robots.txt"],
      manifest: {
        name: "Sovereign",
        short_name: "Sovereign",
        description: "AI-assisted CV optimization, job analysis and application drafts. Results vary; no outcome is guaranteed.",
        theme_color: "#7c3aed",
        background_color: "#0f0f23",
        display: "standalone",
        orientation: "portrait",
        scope: "/",
        start_url: "/",
        icons: [
          {
            src: "/brand-logo.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/brand-logo.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // Never precache JS/CSS/assets. Empty runtimeCaching = no network hijack.
        globPatterns: [],
        globIgnores: ["**/*"],
        maximumFileSizeToCacheInBytes: 1,
        navigateFallback: undefined,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        runtimeCaching: [],
      },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ['react', 'react-dom'],
  },
  optimizeDeps: {
    include: ['react', 'react-dom'],
  },
  build: {
    // Always wipe dist/ before writing new bundles so stale hashed chunks never
    // accumulate alongside the fresh ones (Vite's default, made explicit here).
    emptyOutDir: true,
    // Raise the warning threshold to 1 MiB so the large Dashboard chunk doesn't
    // emit noise (it's already code-split; the warning is informational only).
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        // Split only the heaviest third-party libs into their own cacheable
        // chunks. Do NOT add a catch-all 'vendor' bucket — that creates a
        // single giant chunk. Let Rollup auto-split the rest.
        manualChunks: (id) => {
          if (id.includes('jspdf'))         return 'jspdf';
          if (id.includes('jszip'))         return 'jszip';
          if (id.includes('html2canvas'))   return 'html2canvas';
          if (id.includes('framer-motion')) return 'framer-motion';
          if (id.includes('recharts'))      return 'recharts';
          if (id.includes('purify'))        return 'purify';
        },
      },
    },
  },
}));

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { VitePWA } from "vite-plugin-pwa";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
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
    'import.meta.env.VITE_SUPABASE_URL':         JSON.stringify(process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''),
    'import.meta.env.VITE_SUPABASE_ANON_KEY':    JSON.stringify(process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || ''),
    'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''),
    'import.meta.env.NEXT_PUBLIC_SUPABASE_URL': JSON.stringify(process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''),
    'import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': JSON.stringify(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || ''),
    'import.meta.env.VITE_ADMIN_EMAIL':           JSON.stringify(process.env.VITE_ADMIN_EMAIL || process.env.NEXT_PUBLIC_ADMIN_EMAIL || 'kadiryagiz4411@gmail.com'),
    'import.meta.env.NEXT_PUBLIC_ADMIN_EMAIL':    JSON.stringify(process.env.NEXT_PUBLIC_ADMIN_EMAIL || process.env.VITE_ADMIN_EMAIL || 'kadiryagiz4411@gmail.com'),
    'import.meta.env.VITE_EDGE_CV_FUNCTION':      JSON.stringify(process.env.VITE_EDGE_CV_FUNCTION     ?? 'sovereign'),
  },
  plugins: [
    react(),
    mode === "development" && componentTagger(),
    // Manifest-only PWA shell. Self-destroying SW clears legacy bloated precaches
    // (old builds cached thousands of entries) and stops intercepting SPA routes.
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false,
      selfDestroying: true,
      includeAssets: ["favicon.ico", "robots.txt"],
      manifest: {
        name: "Sovereign",
        short_name: "Sovereign",
        description: "Stop getting filtered out. Get hired in 10 seconds.",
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
        // Only shell HTML. Never precache hashed chunks, zips, or media.
        globPatterns: ["index.html"],
        globIgnores: [
          "**/node_modules/**/*",
          "**/assets/**",
          "**/*.{js,css,map,png,jpg,jpeg,webp,gif,svg,ico,zip,pdf,woff,woff2,ttf,eot}",
          "**/extension/**",
          "**/sovereign-extension.zip",
          "**/pwa-*.png",
          "**/brand-logo.png",
        ],
        maximumFileSizeToCacheInBytes: 256 * 1024,
        navigateFallback: undefined,
        cleanupOutdatedCaches: true,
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

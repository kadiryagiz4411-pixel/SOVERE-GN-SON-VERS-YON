import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { APP_VERSION, VERSION_STORAGE_KEY, isPreservedKey } from "./config/version.ts";
import { shouldStayOnCheckoutHost } from "./lib/paddleClientConfig.ts";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { resetAppState } from "./lib/resetAppState.ts";

// Production *.vercel.app hosts must not stay in the address bar, except when the
// configured mutable checkout host is serving /pay or public compliance pages.
// Preview builds keep their own host so Sandbox checkout is not sent to the live domain.
if (typeof window !== 'undefined') {
  const host = window.location.hostname.toLowerCase();
  const deployEnv = String(import.meta.env.VITE_VERCEL_ENV || import.meta.env.VITE_VERCEL_TARGET_ENV || '').toLowerCase();
  if (
    deployEnv === 'production' && host.endsWith('.vercel.app')
    && !shouldStayOnCheckoutHost(host, window.location.pathname, import.meta.env.VITE_CHECKOUT_HANDOFF_ORIGIN)
  ) {
    window.location.replace('https://sovereignapp.pro' + window.location.pathname + window.location.search + window.location.hash);
  }
}

// ── 1. Aggressive Service Worker + Cache Storage purge ───────────────────────
// Removes any stale Workbox / PWA workers and Cache Storage entries so old
// bundles (including legacy billing scripts) can never be replayed.
if (typeof window !== 'undefined') {
  const swFlag = `sovereign_sw_cleared_${APP_VERSION}`;
  try {
    if (!sessionStorage.getItem(swFlag)) {
      sessionStorage.setItem(swFlag, '1');
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations().then((registrations) => {
          for (const registration of registrations) {
            registration.unregister().catch(() => {});
          }
        }).catch(() => {});
      }
      if ('caches' in window) {
        caches.keys().then((keys) => {
          for (const key of keys) {
            caches.delete(key).catch(() => {});
          }
        }).catch(() => {});
      }
    }
  } catch {
    // sessionStorage unavailable
  }
}

// ── 2. Version-based localStorage cache flush ────────────────────────────────
// If the stored version mismatches the current APP_VERSION, wipe all stale
// cached state (but preserve auth tokens and user-owned keys), then do a
// single hard reload so the app starts fresh.
try {
  const stored = localStorage.getItem(VERSION_STORAGE_KEY);
  if (stored !== APP_VERSION) {
    // Collect all keys to remove (everything except preserved ones).
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && !isPreservedKey(k) && k !== VERSION_STORAGE_KEY) {
        toRemove.push(k);
      }
    }
    toRemove.forEach((k) => { try { localStorage.removeItem(k); } catch { /* storage unavailable */ } });
    localStorage.setItem(VERSION_STORAGE_KEY, APP_VERSION);

    // Only reload once — guard against infinite loops.
    if (stored !== null) {
      window.location.reload();
    }
  }
} catch {
  // localStorage unavailable (private mode / storage full) — silent no-op.
}

// ── Global DOM patch ────────────────────────────────────────────────────────
// Prevents React "removeChild / insertBefore" crashes caused by Google
// Translate and other browser extensions that mutate the DOM outside React's
// virtual tree. The patch simply no-ops on parent/child mismatches instead of
// throwing, so React's reconciler continues without a fatal error.
if (typeof window !== 'undefined') {
  const _removeChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function <T extends Node>(child: T): T {
    if (child.parentNode !== this) {
      console.warn('[Sovereign DOM Patch] Prevented removeChild mismatch:', child);
      return child;
    }
    return _removeChild.apply(this, [child]) as T;
  };

  const _insertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function <T extends Node>(newNode: T, refNode: Node | null): T {
    if (refNode && refNode.parentNode !== this) {
      console.warn('[Sovereign DOM Patch] Prevented insertBefore mismatch:', refNode);
      return newNode;
    }
    return _insertBefore.apply(this, [newNode, refNode]) as T;
  };
}

// Add pwa-standalone class for native-feel CSS when running as installed app
if (
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as any).standalone === true
) {
  document.documentElement.classList.add("pwa-standalone");
}

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error('Missing application root');
}
try {
  rootEl.setAttribute('data-booted', '1');
  createRoot(rootEl).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  );
} catch (err) {
  console.error('[Sovereign Load Error]:', err);
  rootEl.innerHTML = '<div style="min-height:100vh;display:flex;align-items:center;justify-center;background:#09090b;color:#f5f5f4;font-family:Inter,system-ui,sans-serif;padding:24px;text-align:center"><div><h1 style="font-size:22px;margin:0 0 8px">Something went wrong</h1><p style="margin:0 0 16px;color:#a8a29e">The app could not start. Reload the page to try again.</p><button type="button" id="sovereign-force-reset" style="background:#d4af37;color:#111;border:0;border-radius:10px;padding:10px 16px;font-weight:700">Force Refresh / Reset App State</button></div></div>';
  rootEl.querySelector('#sovereign-force-reset')?.addEventListener('click', () => resetAppState());
}

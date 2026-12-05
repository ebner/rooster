/**
 * Off in `vite` dev (stale workers there only get in the way) unless VITE_PWA_DEV=1, and in the
 * e2e build (`VITE_E2E=1`, ADR 0081), which stands in for the dev server; the `pwa` project
 * tests the worker on the real production build. Apart from `sw-registration.ts` so push code
 * can ask without importing `virtual:pwa-register`.
 */
export function serviceWorkerEnabled(): boolean {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  if (import.meta.env.VITE_PWA_DEV === '1') return true;
  return import.meta.env.PROD && import.meta.env.VITE_E2E !== '1';
}

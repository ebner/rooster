import { mkdirSync, mkdtempSync } from 'node:fs';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { e2eEnv } from './e2e/support/env';
import { RESPONSE_CONTRACT_SERVERS_ENV } from './e2e/support/response-contract';

/**
 * e2e runs the whole stack: the mock IdP (scripts/dev-idp.mjs), the API server on a
 * fresh data directory, and `vite preview` serving a prebuilt bundle and proxying /api to it.
 * The browser only talks to that origin, so it is ROOSTER_BASE_URL (cookies, OAuth callback,
 * CSRF origin). A build, not the dev server (ADR 0081): the dev server compiles on demand,
 * which on a busy machine turned waits into timeouts, worst for the first wave of workers.
 */
const webPort = 5181;
const baseURL = `http://localhost:${webPort}`;
const { apiPort, idpIssuer, idpPort } = e2eEnv;

// One zone for the runner, its workers, the servers and the browsers, as on the UTC CI runners,
// so a local run in another zone can't hide (or invent) a date bug.
const timezone = 'UTC';
process.env.TZ = timezone;

/**
 * Workers sized to the CPU that is free when the run starts (ADR 0081): half the idle cores,
 * 2 to 16. A fixed 16 on a machine others are using starves every browser at once.
 * ROOSTER_E2E_WORKERS overrides it. Workers re-evaluate this file, so the first value sticks.
 */
process.env.ROOSTER_E2E_WORKERS ??= String(
  Math.min(16, Math.max(2, Math.floor((availableParallelism() - (loadavg()[0] ?? 0)) / 2))),
);
const workers = Number(process.env.ROOSTER_E2E_WORKERS);

// Workers re-evaluate this file; the env var keeps one data directory per run.
process.env.ROOSTER_E2E_DATA_DIR ??= mkdtempSync(join(tmpdir(), 'rooster-e2e-'));

const serverEnv = {
  ROOSTER_BASE_URL: baseURL,
  ROOSTER_AUTH_SECRET: 'e2e-playwright-only-Secret-0123456789-abcdefghijkl',
  ROOSTER_ADMIN_EMAILS: e2eEnv.adminEmail,
  ROOSTER_ALLOWED_DOMAINS: e2eEnv.allowedDomain,
  ROOSTER_OIDC_PROVIDERS: JSON.stringify([
    {
      id: 'dev',
      name: 'Dev login',
      discoveryUrl: `${idpIssuer}/.well-known/openid-configuration`,
      clientId: 'rooster-dev',
      clientSecret: 'rooster-dev-secret',
    },
    // FR-SET-3 (identities.spec.ts): a second identity on the same mock IdP. An email
    // authority, so it links to an existing account by email, as Google does.
    {
      id: 'corp',
      name: 'Corp SSO',
      discoveryUrl: `${idpIssuer}/.well-known/openid-configuration`,
      clientId: 'rooster-dev',
      clientSecret: 'rooster-dev-secret',
      trustEmail: true,
    },
  ]),
  ROOSTER_DATA_DIR: process.env.ROOSTER_E2E_DATA_DIR,
  // Each browser context sends its own X-Forwarded-For (e2e/support/auth.ts), so the
  // per-IP sign-in rate limit applies per simulated client, as in production.
  ROOSTER_TRUST_PROXY: 'true',
  ROOSTER_BACKUP_CRON: 'off',
  ROOSTER_LOG_LEVEL: 'warn',
  // AC-8.4: every /api/v1 response is checked against the OpenAPI document; the global
  // teardown (e2e/support/response-contract.ts) fails the run on any mismatch.
  ROOSTER_VALIDATE_RESPONSES: '1',
  // WP 9.3: e2e can't serve a public https client metadata document (CIMD), so the consent
  // spec registers its app dynamically. DCR and the device grant for any client are the
  // defaults since Phase 14 (ADR 0080): the e2e server runs a default install.
  PORT: String(apiPort),
  TZ: timezone,
};

/**
 * CI shards the suite and runs the timing budgets in a job of their own: `skip` leaves `perf` out,
 * `only` runs just `perf`. Sharding keeps a project and its dependencies in one shard, so `perf`
 * after `chromium` would put every chromium test in the same shard.
 */
const perfMode = process.env.ROOSTER_E2E_PERF as 'skip' | 'only' | undefined;

/**
 * PWA specs (`*.pwa.spec.ts`, Phase 4) need a service worker, which `vite` dev does not serve:
 * they run against the production build (`vite build`) served by a second API server on its
 * own origin and data directory, exactly as in a deployment (strict CSP, SPA fallback, no
 * proxy in between).
 */
const pwaPort = 3182;
const pwaBaseURL = `http://localhost:${pwaPort}`;
const pwaDataDir = `${process.env.ROOSTER_E2E_DATA_DIR}-pwa`;
mkdirSync(pwaDataDir, { recursive: true });
process.env[RESPONSE_CONTRACT_SERVERS_ENV] = `http://localhost:${apiPort},${pwaBaseURL}`;
const pwaServerEnv = {
  ...serverEnv,
  ROOSTER_BASE_URL: pwaBaseURL,
  ROOSTER_DATA_DIR: pwaDataDir,
  ROOSTER_WEB_DIR: resolve(import.meta.dirname, 'dist'),
  PORT: String(pwaPort),
};

export default defineConfig({
  testDir: 'e2e',
  globalTeardown: ['./e2e/support/response-contract.ts', './e2e/support/teardown.ts'],
  fullyParallel: true,
  workers,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    timezoneId: timezone,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: [/perf\.spec\.ts$/, /\.pwa(-last)?\.spec\.ts$/, /\.mobile\.spec\.ts$/],
    },
    // Phones (02 §13, AC-4.5): iOS Safari (WebKit) and Android Chrome, touch and safe areas.
    { name: 'mobile', use: { ...devices['iPhone 15'] }, testMatch: /\.mobile\.spec\.ts$/ },
    {
      name: 'mobile-android',
      use: { ...devices['Pixel 8'] },
      testMatch: /\.mobile\.spec\.ts$/,
    },
    {
      name: 'pwa',
      use: { ...devices['Desktop Chrome'], baseURL: pwaBaseURL },
      testMatch: /\.pwa\.spec\.ts$/,
    },
    // AC-4.7 deploys a new sw.js into the served build: last and alone, so no other PWA test
    // sees the new version.
    {
      name: 'pwa-update',
      use: { ...devices['Desktop Chrome'], baseURL: pwaBaseURL },
      testMatch: /\.pwa-last\.spec\.ts$/,
      dependencies: ['pwa'],
      fullyParallel: false,
    },
    // Timing budgets (AC-2.12, AC-11.4) run after the desktop specs, one at a time. They get
    // one retry everywhere, also locally and in `pnpm release`: a real regression misses the
    // budget twice, while a load spike on a shared machine rarely does.
    {
      name: 'perf',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /perf\.spec\.ts$/,
      dependencies: perfMode === 'only' ? [] : ['chromium'],
      fullyParallel: false,
      retries: 1,
    },
  ].filter((project) => (project.name === 'perf' ? perfMode !== 'skip' : perfMode !== 'only')),
  webServer: [
    {
      command: 'node scripts/dev-idp.mjs',
      cwd: '../..',
      url: `${idpIssuer}/.well-known/openid-configuration`,
      env: { DEV_IDP_PORT: String(idpPort) },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: `node ../web/e2e/support/wait-for.mjs ${idpIssuer}/.well-known/openid-configuration && pnpm exec tsx src/main.ts`,
      cwd: '../server',
      url: `http://localhost:${apiPort}/readyz`,
      env: serverEnv,
      // Always a fresh server: tests assume a clean data directory and this env.
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `pnpm -C ../web exec vite build --logLevel warn && node ../web/e2e/support/wait-for.mjs ${idpIssuer}/.well-known/openid-configuration && pnpm exec tsx src/main.ts`,
      cwd: '../server',
      url: `${pwaBaseURL}/readyz`,
      env: pwaServerEnv,
      reuseExistingServer: false,
      timeout: 240_000,
    },
    {
      // The e2e build (ADR 0081): production code with the kitchen sink and without a service
      // worker, as the dev server had, in its own directory (the `pwa` server owns `dist`).
      command: `pnpm exec vite build --outDir dist-e2e --emptyOutDir --logLevel warn && pnpm exec vite preview --outDir dist-e2e --port ${webPort} --strictPort`,
      url: baseURL,
      env: { ROOSTER_API_TARGET: `http://localhost:${apiPort}`, VITE_E2E: '1' },
      // Not reused: another server on this port would proxy to the wrong API server.
      reuseExistingServer: false,
      timeout: 240_000,
    },
  ],
});

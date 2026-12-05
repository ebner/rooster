# ADR 0081: Tests that a busy machine can't fail

- Status: accepted (2026-12-05); part 1 done, the rest scheduled as Phase 15 (09 §Phase 15)
- Amends: 10 §1 (the gates), 10 §4 (performance budgets), the release workflow (`scripts/release.sh`)
- Code (part 1): `apps/web/playwright.config.ts`, `apps/web/vite.config.ts` (`preview.proxy`), `apps/web/src/routes/[_dev]/ui.tsx` and `features/pwa/sw-enabled.ts` (`VITE_E2E`), `ui/menu.tsx` (`afterMenuCloses`), `features/shell/org-switcher.tsx`

## Context
Releasing 1.15.1 failed five times in a row on the shared build host (other sessions' agents, Codex, two `llama-server` models, a VM). Each time a different thing tripped, and each passed on its own:
- 13 Android browser tests timed out;
- the first wave of 16 browser tests hit a cold dev server;
- the browser timing budget AC-2.12 failed;
- a server timing budget (re-parenting 2,000 subtasks under 20 ms) failed;
- 24 browser tests timed out during a load spike to 47.

The maintainer asked what we actually test, and for a design in which load doesn't fail the tests.

**What the layers test.**
- **Unit and server tests** (vitest, about 7,200): logic, authorisation and the API. They hardly ever depend on load.
- **The browser suite** (Playwright, 246 tests in 5 projects): user flows and accessibility (axe). They check behaviour, but every expectation waits a fixed 5 s, every test 30 s, about 45 places sleep a fixed 300–400 ms, and the suite always ran 16 workers. It also ran against **Vite's dev server**, which compiles modules on demand, and a server started through `tsx`. A starved CPU turned slow pages into "failures".
- **The timing budgets** (AC-2.12, AC-11.4 and the server perf files): wall-clock time on a shared machine. They exist to catch two kinds of regression: a keypress that re-renders every row instead of one (ADR 0055), and a request that runs a query per item.

## Decisions

### Part 1 (done with 1.15.1)
1. **The browser suite runs against a production build.** The origin stays `localhost:5181`, but `vite preview` serves a prebuilt bundle (`dist-e2e`) with the same `/api` proxy (`preview.proxy`), instead of the dev server.
   - The bundle is built with `VITE_E2E=1`, which keeps the dev-only kitchen sink (`/_dev/ui`) and turns the service worker off, as the dev server had it.
   - The `pwa` project keeps testing the real production build (`dist`, with its service worker) on its own server.
2. **Workers are sized to the CPU free when the run starts:** half the idle cores (`availableParallelism() − load`), 2 to 16. `ROOSTER_E2E_WORKERS` overrides it.
3. **What the production build turned up.** Three tests failed every time on the production build and never on the dev server. Dev mode's StrictMode runs every effect twice, which had hidden two real bugs on the deployed app and one test that relied on dev behaviour:
   - **"Add group" from the list's ⋯ menu left focus on the ⋯ button,** not in the new group's name. The menu traps focus while open and restores it to its trigger as it closes. Menu commands now run after the menu has closed (`afterMenuCloses`).
   - **On iPhones, a swipe past the last org opened the org sheet,** a race between the swipe flag and the press. A press within 500 ms after a swipe or slide is now never a tap.
   - **The test, not the app:** with three orgs, `/all/week` correctly starts every org section collapsed (ADR 0076); the test now opens the section it checks.
4. **First result:** at a starting load of 23, the whole suite passed (305 of 305) with 4 workers in 4.7 minutes. The browser timing budgets dropped from 35–70 ms to 22–24 ms: they had been measuring React's dev mode, not what users run.

### Part 2 (Phase 15)
5. **Timeouts scale with a measured slowness factor.** A short CPU benchmark at the start sets a factor (1 on a quiet machine, capped); expectation and test timeouts are multiplied by it.
6. **No fixed sleeps:** the 45 `waitForTimeout` calls become waits for a condition.
7. **One retry for browser tests, made visible.** A test that only passes on retry is listed in the release summary as flaky, with the load at the time. A test flaky in two releases in a row gets fixed or quarantined with an issue.
8. **Gate on work, report the time.**
   - New gating checks count work, not milliseconds: React commits and rows re-rendered per keypress (500 tasks, typing re-renders one row), and SQL statements per request (re-parenting 2,000 subtasks takes a fixed number of queries). These catch the regressions the budgets are for, on any machine at any load.
   - The wall-clock budgets keep running and are reported, with numbers in the release log. They gate only as a ratio within the same run (500 tasks against 10) or, on the server, as CPU time (`process.cpuUsage`), not wall time.
9. **The release script records the load during the run** and prints it next to each failure, so a load failure and a real one look different.

## Consequences
- e2e takes one `vite build` (about a minute) before the tests start. It's cached for the run, and the suite itself got faster.
- `scripts/docs/screenshots.sh` still uses the dev server (its own config); moving it is part of Phase 15.
- Dev-mode-only bugs (StrictMode double effects) are no longer caught by e2e, but by the unit tests and the dev server in daily use. Production-only bugs were the ones users met.

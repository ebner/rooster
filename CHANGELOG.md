# Changelog

All notable changes to rooster are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [SemVer](https://semver.org/). Container images are tagged `x.y.z`, `x.y` and `x`.

**Downgrades:** migrations are forward-only. To go back to an older version, restore the automatic "Before update" backup (`pre-migrate-*.db`) that the newer version wrote to `/data/backups/` when it first started (see [operations §7](docs/spec/08-operations.md#7-backups--restore)). Each release lists its migrations below.

## [Unreleased]

## [1.15.3] - 2026-12-14

### Changed
- **Notification emails for people in several organisations.** An email about a task names the task's organisation next to the event. A batched email over several organisations groups its notifications under each organisation's name, in the recipient's sidebar order and newest first within each; a batch from one organisation names it in the heading instead. The daily digest keeps its sections (Overdue, Due today, New in your Inbox) and lists each section's tasks by organisation in sidebar order. Someone in a single organisation gets the emails as before.

### Migrations
- None.

## [1.15.2] - 2026-12-12

### Security
- **Node.js 24.24.0 in the image** (was 24.14.0): the image's base moves from `gcr.io/distroless/nodejs24-debian12` to `nodejs24-debian13`, because the Debian 12 image stopped receiving Node updates at 24.14.0. That brings the Node security releases 24.14.1, 24.17.0, 24.18.1, 24.22.1, 24.22.3 and 24.24.0. The build stages move to `node:24-trixie-slim` to match. No configuration change; the data volume is unchanged.
- **Build and test tooling:** `cross-spawn` 7.1.2 (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f; Windows command injection, tests only), `glob` 14.0.6 (GHSA-qxr8-q827-836c, GHSA-c6wh-w8c3-cv3g), `minimatch` 11.0.10 (GHSA-3924-r96c-gp9w) and `terser` 5.51.4 (GHSA-6jpm-p5cq-9q44), all build only. None of them is in the image or the CLI binaries.

### Migrations
- None.

## [1.15.1] - 2026-12-05

### Changed
- **The browser tests run against a production build** (`vite preview` of a `VITE_E2E=1` bundle), with workers sized to the free CPU (ADR 0081). They found the two production-only bugs below; the timing budgets now measure what users run.

### Fixed
- **"Add group" from the list's ⋯ menu** left the focus on the ⋯ button instead of in the new group's name (production builds only: React's dev mode focused it a second time). Menu commands now run after the menu has closed.
- **On iPhones, a swipe past the last organisation** in the phone header could open the organisation sheet. A press right after a swipe is never a tap now.
- **An agent that signs in with a code but names no scope** (Hermes by default) could only be given read access: the device flow fell back to `tasks:read` as its ceiling, and the approval page can only narrow. A self-registered agent's request now has every app capability as its ceiling (never `admin`; a client with a metadata document still gets `tasks:read`), and `/device` and the consent page start at read only, so the user ticks what it may do (amends ADR 0066 §4 for the device flow; ADR 0080). The Hermes setup on Settings → AI agents also names the usual scopes.
- **Connected apps** showed a self-registered agent's redirect host (`127.0.0.1`) as if it were its domain. It now reads "Registered itself", and a loopback host is never shown, since it says nothing about where the agent runs.
- **OAuth apps in Connected apps** carried no "MCP" or "API" badge. A grant now reports the one resource its consents and live (unexpired) tokens are bound to.

### Migrations
- None.

## [1.15.0] - 2026-12-03

### Added
- **Settings → AI agents** (Phase 14, ADR 0080): a message to paste into an AI agent's chat that connects it to rooster without a token, setup for Claude Code, Codex, Claude Desktop and claude.ai, and Hermes, and an MCP token as the last resort. `/api/v1/meta` reports `features.oauthDcr` and `features.oauthDevice`.

### Changed
- **Two OAuth defaults, so agents can sign in without a token** (ADR 0080). Set the old values to keep the earlier behaviour.
  - `ROOSTER_OAUTH_DCR` is now `on` (was `off`). Agents may register themselves; a registration grants nothing until someone approves it and shows as "Unverified app · Registered itself". Unused registrations are deleted after 24 h (the `dcr-cleanup` job, on Admin → System). At most 20 unused registrations per address within 24 h, and 5000 in all (`429`). Redirect URIs must be https or loopback. Registrations may not name `jwks_uri`, `jwks` or `backchannel_logout_uri`.
  - `ROOSTER_OAUTH_DEVICE` is now `all` (was `first-party`). This now includes self-registered agents that registered with the device grant, such as Hermes in a container.
- Loopback registrations no longer need `application_type: native`. A device-authorization request with an unknown non-URL `client_id` is now `invalid_client` (was `unauthorized_client`).
- The skill, `/llms.txt` and the Server Card lead with signing in over OAuth; the Server Card's authentication metadata names the registration, grant types and device page.

### Migrations
- None.

## [1.14.1] - 2026-12-02

### Fixed
- **The detail pane on a task outside My tasks** (unassigned, or someone else's opened from Everyone's tasks or a link): Delete, Duplicate, the due date and the tags did nothing, without an error, because the pane's list controller only acted on tasks in My tasks. It now knows the pane's task from its detail, as Move to organisation already did (ADR 0072), so they work and can be undone.

### Migrations
- None.

## [1.14.0] - 2026-12-01

### Added
- **Alt+Enter goes from a title to its description** (ADR 0079): in a new or existing row's title it commits the title (a new row's task is created, with no new row below) and opens the detail pane with the caret in the description; in the pane's title it moves to the description. It's a second key for "Edit the description", next to Tab+R. On desktop, a new row whose title has text shows a muted "Alt+Enter Add description" hint.

### Fixed
- **Tab+R while a new task's title is typed** created the task but didn't open its description: the pane stayed closed, or the caret went to the description of the task it showed before.
- **A task created for someone else with the pane open** no longer takes the pane (ADR 0064 intended this).

### Migrations
- None.

## [1.13.0] - 2026-11-30

### Changed
- **Recurring tasks are back in their group a week before their day** (ADR 0078, amending 0068). A new pref, `prefs.recurringLeadDays` (0–28, default 7; Settings → Behaviour → "Back in their group"), sets how many days early; 0 is the old behaviour. The web list and badge, the TUI, `rooster ls` and MCP read it from `/me` (an older server means 0).

### Fixed
- **Accessible names contain the visible label** (WCAG 2.5.3, axe-core 4.14's `label-content-name-mismatch`), so voice control can use what's on screen: "Send test to iOS", "Allow again: Google", "Delete permanently: <task>", "Group in My tasks: Inbox", the weekday toggles ("Mo, Monday"), an attachment without a preview ("Open <file>, no preview"); attachment download links are named by their row (file, size, uploader, date). Avatar initials are drawn as generated content, so a control's label (the person's or organisation's name) no longer misses them.
- Tests: `@axe-core/playwright` 4.14.1.

### Migrations
- None.

## [1.12.0] - 2026-11-30

### Changed
- **The date picker's Repeat and Reminders are panels** (ADR 0077). The picker no longer stacks the Repeat presets, the Custom… editor and the Reminders section under the calendar (about 1,000 px with both open, and the repeat entry under the fold). Two summary rows under the footer show the rule and the next reminder; each, or **Alt+P** / **Alt+R**, swaps the date page for its panel, with "‹" back. A repeat preset is saved at once (with the date draft, one undo step); Custom… is saved by Done or a click outside. The pane's Repeat line and "Add reminder", and the phone sheet's rows, open the panel on its own.
- Dependencies: minor and patch updates, among them better-auth 1.7.28, hono 4.13.23, the MCP SDK 2.4.0, nodemailer 10.6.1, better-sqlite3 13.2.0, react-aria-components 1.22.1, tiptap 3.35.0, vite 8.4.0 and Biome 2.6.9.

### Fixed
- The Everyone's tasks filter button's accessible name now starts with its visible label ("Due & people: filter by due date and person"; WCAG 2.5.3, flagged by axe-core 4.14).
- In the date picker, adding a reminder preset no longer drops keyboard focus out of the picker.

### Migrations
- None.

## [1.11.4] - 2026-11-18

### Fixed
- **Toasts hide themselves again.** After a toast was closed with its button (Undo, ×) or under the pointer, every later toast stayed until closed: the pause for hover and focus never ended, because a removed element fires neither `mouseleave` nor `blur`. The stack now re-reads hover and focus whenever it changes. The "New version available" toast stays until closed, as before (now explicit instead of 24 h).

### Changed
- **The project site's start page is English only** (ADR 0070 amendment). `/sv/` redirects to `/`; the user guide stays in English and Swedish (`/sv/guide/`).

### Migrations
- None.

## [1.11.3] - 2026-11-18

### Fixed
- The sidebar's guide lines are the same faint neutral line for every section; an organisation with a colour had a coloured line, one without (usually Personal) a grey one, and the two looked uneven.

### Migrations
- None.

## [1.11.2] - 2026-11-18

### Fixed
- A view whose list can't be loaded (offline without a cached copy, or rate-limited) now says it couldn't load, instead of saying the view was archived or deleted, and the start page keeps it.

### Documentation
- New and regenerated screenshots (All organisations, project views and their phone sheet, Organisation settings → Views, the new sidebar) in the guide and on the project site; the site and README describe views and All organisations.

### Changed
- **Email header logo:** its place is tinted (`bg-muted`, rounded) until the mail app shows it. Gmail loads even inline (`cid:`) images through its image proxy after the text, so the header looked empty for a moment; the logo itself is unchanged and still sent inline.

### Migrations
- None.

## [1.11.1] - 2026-11-18

### Changed
- **Sidebar sections** (ADR 0076): each organisation (and All organisations) has a full-height header with an always-visible chevron, a 24 px avatar and the name in the primary text colour; a hairline separates the sections, and a section's items are indented along a guide in the org's colour. From three organisations on, the sections of orgs other than the one in the URL start collapsed. An explicit open or collapse is kept per user in the browser's local storage (swept on sign-out) and still written to `PATCH /api/v1/me/orgs/{orgId}` `{collapsed}`; a collapse stored there counts as explicit. All organisations collapses too, in the browser only.

### Migrations
- None.

## [1.11.0] - 2026-11-17

### Added
- **Views and project views** (ADR 0073 B, FR-VIEW-6, FR-VIEW-7): saved queries in an organisation (tags any/all, assignee, due, status), private or shared with every member, in each member's own sidebar order, with archive and restore; a view with one tag is a project view (inline add gives the tag and the section's person; open/done counts). API: `GET/POST /api/v1/orgs/{orgId}/views`, `PATCH/DELETE /api/v1/views/{id}`, `POST /api/v1/views/{id}/move|archive|restore`, `GET /api/v1/views/{id}/tasks`; reading needs `tasks:read`, managing `groups:write`. A deleted tag leaves every view's query and a merged one is remapped. `rooster view ls`, `rooster ls --view <name>`, views in the TUI's view bar, MCP `list_views` and `list_tasks {view}`.
- **All organisations** (ADR 0073 A, FR-VIEW-5): Today, Next 7 days and Overdue across every organisation the user is a member of, at the top of the sidebar and first in the phone org sheet, with summed badges; computed from the cached lists, so it works offline. New tasks there go to the default organisation (`prefs.defaultOrgId`) or the one named with the `^org` title token. `prefs.startPage` can open the app on All organisations · Today. `GET /api/v1/me/views/{today|week|overdue}` serves the same view to the CLI (`rooster ls today --all-orgs`) and MCP (`list_tasks {allOrgs: true}`), filtered by the grant like every read. `PATCH /me` accepts `prefs.defaultOrgId` only for an org the user is a member of.
- **Move tasks to another organisation** (ADR 0072, FR-ORG-8): `POST /api/v1/tasks/move-to-org` and its preview move tasks with their whole subtrees to another org the actor is a member of. The tasks get new numbers there (old refs such as `acme#42` still resolve, and a task that moves back gets its number back), tags are matched by name and created when missing, the roots become the mover's, and followers, reminders and notifications of people outside the target org are removed; they get an in-app `moved_away` notice. In the web app (pane menu, palette, bulk bar, phone selection mode), `rooster mv --to-org`, the TUI move picker and the MCP tool `move_task_to_org` (`tasks:write`).
- **The project site** at https://ebner.github.io/rooster/ (ADR 0070): a landing page and the user guide, in English and Swedish, with a demo of the date parser running in the browser. It is built from `apps/site` and deployed to GitHub Pages by `.github/workflows/pages.yml` for each release tag. The README is shorter and links to it.

### Security
- hono 4.13.16 (GHSA-4m76-xfj5-7975, GHSA-h7mg-cq63-vhpq, GHSA-4h7h-rv7c-7m2v: middleware bypasses in `mount()` and the RegExpRouter, and `validator('form')` skipping multipart requests with extra parameters) and @hono/node-server 2.1.6 (GHSA-jpvv-r467-5p4w: a raw backslash in the request path is now rejected with 400 instead of being read as `/`, which could slip past path rules at a reverse proxy).

### Migrations
- `0017_task_former_seq`: the numbers tasks had in orgs they moved away from.
- `0018_saved_views`: views (`saved_view`) and each member's order of them (`saved_view_pref`).

## [1.10.1] - 2026-11-12

### Security
- Dependencies with advisories updated: nodemailer 10.4.0 (address parsing), seroval 1.6.11 (web app), and undici 7.30.2 and @ai-sdk/provider-utils 4.0.65 inside the API reference (`/api/docs`); build and development tools too (vite 8.3.6, undici 8, esbuild for drizzle-kit, and fast-uri, serialize-javascript, glob and minimatch in the service-worker build). Transitive fixes are `overrides` in `pnpm-workspace.yaml`. deepmerge (build only, no fix available) is accepted; see `docs/security/security-review.md`.

### Migrations
- None.

## [1.10.0] - 2026-11-11

### Fixed
- **Sign-out during a refresh retry:** when a browser signed out while a refresh-token retry within the 60 s grace was being answered, and the retry then failed, the retry's undo made the session's access tokens valid again until they expired. The undo now leaves tokens of an ended session revoked.

### Added
- **The Recurring section** (ADR 0068): in My tasks, a recurring task whose day (its start date, else its due date) hasn't come yet waits in a collapsed **↻ Recurring** section at the end of the list instead of in its group, and is back in its group, at its own position, on its day. The next instance of a completed recurring task therefore no longer shows directly below the completed one until its day. Placements and the API don't change; the smart views stay date-based; group counts and the My tasks badge leave these tasks out. The TUI does the same, `rooster ls` lists them only with `--upcoming` (`--json` keeps every task and marks each with `upcoming`), and MCP rows mark them `upcoming: true`.
- **Phones:** a long-press on a new row's title creates the task and lifts it, so a task can be moved right after typing it (ADR 0069).
- Third-party licence notices: `THIRD-PARTY-NOTICES.txt` ships in the image (`/app`, and served at `/third-party-notices.txt`) and with the CLI binaries on each GitHub release, next to `LICENSE`.
- `SECURITY.md`: report vulnerabilities privately through GitHub's private vulnerability reporting.

### Changed
- **The project is public at `github.com/ebner/rooster`.** Images are published to `ghcr.io/ebner/rooster` again from this release on; 1.8.0 to 1.9.0 stay at `ghcr.io/201works/rooster`. When this release is out, change the image line in your compose file to `ghcr.io/ebner/rooster:1` (before that, `:1` there is an older 1.x). The MCP Server Card's name is `io.github.ebner/rooster`. CI and releases run on GitHub-hosted runners.
- **The older CLI login sends the "device connected" notice too.** Approving the legacy device login (`/api/auth/device/code`, used by CLIs before 1.8.0 and as the fallback when `ROOSTER_OAUTH_DEVICE=off`) now notifies the user in the inbox and by email, like the device grant. `ROOSTER_OAUTH_DEVICE=off` turns off the OAuth device grant only, not this older login.
- The MCP Server Card names no npm package: the CLI is installed from the release binaries or built from source.
- rooster is licensed under the GNU Affero General Public License v3.0 only (`AGPL-3.0-only`; `LICENSE`), with an additional permission (section 7) for combining it with the Bun runtime, which the CLI binaries embed.
- `THIRD-PARTY-NOTICES.txt` names where the source of the LGPL libraries in the image and the CLI binaries (libvips, Bun's JavaScriptCore and tinycc) is published. The release workflow builds the binaries with a pinned Bun (1.4.3).

### Migrations
- None.

## [1.9.0] - 2026-11-02

### Changed
- A new task's row can be dragged from its handle once its title has text: the drag creates the task (as leaving the row would), then moves it. A click on the handle creates and selects it. An empty new row still has no handle (ADR 0067).

### Migrations
- None.

## [1.8.2] - 2026-11-02

### Fixed
- On phones, a new task's row could end up under the on-screen keyboard, so you couldn't see what you typed. The row was scrolled into view before the keyboard opened, and the phone frame is pinned to the full screen, so the keyboard covers the list's lower part. A new row is now scrolled to the top of the list, under the sticky headers, with room below the list's end so the last row gets there too.

### Security
- zod is updated to 4.6.7, also inside better-auth (GHSA-mrhx-c7xc-m3w5: validating an oversized constrained collection could exhaust memory).

### Migrations
- None.

## [1.8.1] - 2026-10-23

### Fixed
- On Android, tapping a new row's calendar made the date sheet flicker (open, close, open), and the row left edit mode, so its placeholder vanished. Android sends a tap's click about 30 ms after the finger lifts; the row ended its hold on the edit at pointerup, before the click opened the sheet. The hold now lasts until the click (or 400 ms), the hand-back stops once the sheet is open, and the task sheet never opens for a row that isn't a task.
- With the detail pane open, creating a task left an empty row under it that was neither a task nor editable and couldn't be removed (until a reload). The pane's selection sync ended the new row's edit; it now never interrupts a title being typed (regression in 1.8.0, ADR 0064).

### Changed
- **The project moved to `github.com/201works/rooster`.** Images were published to `ghcr.io/201works/rooster` from 1.8.0 to 1.9.0. The MCP Server Card's name was `io.github.201works/rooster`.

### Migrations
- None.

## [1.8.0] - 2026-10-22

### Added
- **The OAuth device grant (RFC 8628)** for machines without a browser (Phase 12, 11 §9, ADRs 0065, 0066). `POST /api/auth/oauth2/device-authorization` (with `resource`, no `verification_uri_complete`) and the device grant type at `/api/auth/oauth2/token`. New setting `ROOSTER_OAUTH_DEVICE=off|first-party|all` (default `first-party`: only rooster's CLI). Third-party clients need a Client ID Metadata Document listing the grant and are always shown as Unverified with their domain. Codes are hashed (the legacy CLI flow's too), live 10 minutes, and code entry locks for 10 minutes after 10 wrong codes. Every approval sends the user a `device_connected` notice, emailed when SMTP is configured.
- **The `/device` approval page** shows the client and its domain, the code to compare, the requesting IP and its age, and a phishing warning; the user always types the code.
- **MCP tokens:** personal access tokens get an audience, `api` (default) or `mcp`. An MCP token works only at `/mcp` and is refused by `/api/v1`, never carries `admin`, and comes with setup lines for Claude Code and Codex.
- **CLI:** `rooster login` uses the device grant with rotating refresh tokens (refresh serialised per profile across processes; logins from 1.7 keep working). New `rooster mcp header` (a `headersHelper` for Claude Code) and `rooster mcp setup --remote`; `rooster token create --audience mcp`.
- An × next to the due date in the detail pane (desktop and the phone sheet) clears it like "No date" (ADR 0064).

### Changed
- **Refresh-token reuse has a 60 s grace period:** the previous refresh token may be redeemed once more within 60 s of a rotation if its successor is unused, so a lost response no longer revokes the grant. Any other reuse still revokes it (ADR 0066).
- A task created while the detail pane is open takes the pane as soon as its title is committed. Before, the pane kept showing the previous task until another row was selected. From the empty row Enter leaves below, O, Tab+Enter and Tab+R act on the new task (ADR 0064).

### Migrations
- `0016_p12_device_grant`: device code columns (`oauth_client_id`, `resource`, `request_ip`, `created_at`), `access_grant.audience`, and the refresh-token grace columns (`successor_id`, `grace_used_at`). Existing device codes are pending logins at most 10 minutes old; their plaintext codes stop working after the upgrade (start `rooster login` again).

## [1.7.2] - 2026-10-19

### Fixed
- 1.7.1 did not cure the phone that sat on "Syncing…": it still sent nothing. Another rooster page on the same browser (a forgotten tab, possibly on an older version) can hold the sending lock and answer the app's "are you alive?" check without ever sending. The app in front now takes the lock from a leader that answers but leaves the same change unsent for 45 s without reporting a failure (ADR 0019 §9).
- Reload no longer waits forever for a queue that doesn't drain: after 10 s it goes ahead when every queued change is stored on the device, and the new version sends them. This deviates from 04 §6.3, which waited for an empty outbox (ADR 0021 amendment).

### Migrations
- None.

## [1.7.1] - 2026-10-19

### Fixed
- The web app's sync queue could stop sending for good, showing "Syncing…" with nothing reaching the server, when the browser's IndexedDB stopped answering (seen on an Android phone). Every send waited for its op's outbox write, with no time limit; the ops lived only in memory and were lost when the app was closed. Outbox reads and writes now get 4 s each: after that, ops are sent anyway, and outbox records that arrive after the start-up read gave up still join the queue. A refused tag create no longer waits without limit for the tag lookup either (ADR 0019 §8).

### Migrations
- None.

## [1.7.0] - 2026-10-16

### Added
- On phones, a sideways swipe on the org name in the header switches to the next or previous org, with dots under the name for the position; holding the name and sliding to an org in the sheet picks any org. Every phone org switch now keeps the view (Today stays Today) where the other org has it (ADR 0063).
- On touch screens, a tap on a link in a task's description shows a link card under it: the address, which opens the link in a new tab, plus Edit and Remove. Before, a tap only placed the caret, and opening a link took the formatting toolbar (ADR 0062).

### Fixed
- With S3 storage, an upload that S3 refused before rooster had opened its temporary file could end the server process with an uncaught `ENOENT` once the file was cleaned up. The error is now ignored; the refused upload still fails as before.

### Migrations
- None.

## [1.6.2] - 2026-10-13

### Changed
- A task due tomorrow has a blue date label (blue-700, 6.7:1 on white) instead of orange-700, which read as red next to overdue; in 16-colour terminals the CLI now prints it blue rather than red. The unused `orange-700` palette value is gone (ADR 0061).
- The desktop UI scale stops at 112.5 % (from 1440 px): windows of 1600 px and wider no longer step up to 125 %, which looked a step too big at 100 % browser zoom (ADR 0061).

### Migrations
- None.

## [1.6.1] - 2026-10-12

### Changed
- The logo in the emails' header is larger: 36 px tall instead of 28.

### Fixed
- Picking a day in a row's date picker sets the date without opening the task's detail pane. Clicks inside a row's popovers no longer count as clicks on the row.

### Migrations
- None.

## [1.6.0] - 2026-10-12

### Added
- **Send test email** in Admin → System: a test to the signed-in admin's own address that reports whether the SMTP server accepted it, with its SMTP code and status if not (`POST /api/v1/admin/mail/test`, ADR 0059). `docs/operator.md` describes relaying through the host's Postfix, including TLS for its outbound mail.
- **Search in the guide:** a field above the guide's page list (and on `/help`, also on phones) finds the sections that contain every word, ignoring case and accents, with highlighted snippets. It runs on the loaded guide, offline too, and the query is in the URL (`?q=`), so Back returns to the results. The command palette (Ctrl+K, and Search on phones) shows the best five sections under **Help**, after the tasks (ADR 0058).

### Changed
- Emails show the app's logo (mark and name) in their header: a small PNG sent inline with each message, with "rooster" as its alt text (ADR 0059).
- On desktop the guide's header says "Help" instead of repeating the open page's title, which the page list already marks.
- The guide calls the full-screen terminal app a TUI, names it in the page title ("Terminal app, command line and AI agents"), lists all of its keys and shows a screenshot of it, which `pnpm docs:screenshots` renders from the real TUI.
- The favicon has a lighter line (4 units on the 48 grid instead of 5), closer to the logo in the app.

### Fixed
- In a narrow row (for example with the detail pane open), tag chips that don't fit drop out whole instead of running under the description, reminder, subtask and attachment icons.

### Migrations
- None.

## [1.5.3] - 2026-10-12

### Added
- **What's new:** after an update, rooster offers once a page listing what changed for users in each version, in English and Swedish. It's in the guide and in Settings at any time. Releases need its notes (`docs/guide/{en,sv}/whats-new.md`; ADR 0057).

### Changed
- On phones a new task's row shows its calendar too: tap it to pick the date while you type the name, as with the Date button above the keyboard. This also works for a new subtask, which has no button bar.
- Releases are cut with `pnpm release X.Y.Z`, which checks the notes and the migration fixture, then runs the whole pipeline with the image before the release commit and tag. The timing budgets get one retry everywhere.

### Fixed
- On phones, a date picked for a new task shows on its row at once, not only after the task is created.
- Screenshots in the guide show at their real size: phone screens are no longer blown up to the full column, and a cropped picture has the same zoom as the full-screen ones beside it. On wide screens the two phone-layout pictures sit side by side.

### Migrations
- None.

## [1.5.2] - 2026-10-11

### Added
- A new task can get its due date while you type its name: click the calendar on the right of the row, or press Tab+D. The name stays open for typing, and Enter creates the task with that date.

### Fixed
- Pages open at their top: settings sections, Admin and guide pages no longer start where the previous page was scrolled to. Back and Forward still return to where you were, and the task list keeps its place while a task's pane opens and closes.
- The settings menu stays in place while a section scrolls, as the guide's page list does, and no longer shifts sideways between short and long sections.

### Changed
- On phones and tablets, rows without a due date show a faint calendar where the date goes, and tag chips show their remove button.
- Pull to refresh on phones shows its spinner for at least half a second, so a quick refresh is visible.

### Migrations
- None.

## [1.5.1] - 2026-10-11

### Changed
- The Android app icon shows the rooster larger and centred. The logo is a bit bigger in the sidebar and the phone header.

### Migrations
- None.

## [1.5.0] - 2026-10-10

Hardening (Phase 11): a full security audit, accessibility, performance with 2,000 tasks, the user guide in the app, and operations tooling.

### Added
- **The user guide**, in English and Swedish, in the app at `/help` (G then H, or the `?` cheat sheet, the user menu and Settings) and in `docs/guide/`. It works offline. The README and the guide show screenshots of a demo team.
- **The list's ⋯ menu:** add group, show completed, collapse or expand all groups (Shift+← / Shift+→), export, and print (Ctrl/⌘+P prints just the list).
- **Settings → Behaviour:** turn off recognising dates in task names, and choose how long completed tasks stay (1.5 s, 3 s or until reload).
- **Admin → System:** version, database and WAL size, last backup, job runs, mail and push status, live connections, attachment storage, and a "Rebuild search index" action.
- **Storage quota:** `ROOSTER_USER_STORAGE_MB` (default 1024 MB of attachments per user, 0 for none). Settings → Data shows what you use.
- **Removed sign-ins:** an identity you unlink in Settings → Security can no longer sign you in until you allow it again there.
- **Operations:** `compose.litestream.yaml` for continuous replication, the operator guide (`docs/operator.md`), `CONTRIBUTING.md`, the ASVS L2 map (`docs/security/asvs.md`) and a manual screen-reader checklist.

### Changed
- **Apps and tokens no longer see your colleagues' email addresses.** Assigning by email, full name or `me` still works in the CLI and MCP, through `GET /orgs/{orgId}/members/resolve`. Older CLI and MCP versions can no longer assign by the part of an email before the @.
- **Approving an app (OAuth consent) or a CLI login (device approval)** is now tied to the browser session that showed the request; a page left open across a sign-out or account switch must be reloaded.
- **Regenerating the push keys** pauses push instead of turning it off: each device renews itself the next time rooster is opened there. Push keeps at most 20 devices per person.
- **No app or token can delete a task permanently**; emptying the Trash needs the browser.
- **Uploads:** at most 3 at a time per person.
- **Signing in as another account in one tab** now reloads rooster's other open tabs (ADR 0051).
- **Performance:** the list stays fast with 2,000 tasks (keypress to screen under 30 ms at p95), and the server idles under 150 MB.
- **The Docker image** is smaller (about 249 MB): rooster's files are owned by root, and boot refuses database files it can't make private.
- The initial-bundle budget is 500 KB.

### Security
- A full security audit of every trust boundary, with each finding fixed or recorded (`docs/security/security-review.md`, ADR 0056).
- CI checks dependencies (`pnpm audit`) and scans for secrets (gitleaks).
- API responses are `Cache-Control: no-store` by default.

### Fixed
- **Uploads in the Docker image:** attachments and avatars failed with a 500 in the 1.4.0 image, because the bundled server couldn't load a module that file-type detection imports at runtime (ADR 0054).
- On phones, the swipe reveal sits behind the row it belongs to, and rows with many icons keep a readable title.
- Inbox, email and push previews of comments show plain text instead of Markdown.
- Accessibility: the list's rows and groups have full screen-reader names, focus and target sizes meet WCAG 2.2 AA, and the phone task sheet hides the list behind it from assistive technology.

### Removed
- `ROOSTER_METRICS_TOKEN` (there was no metrics endpoint).

### Migrations
- `0012_p11_attachment_uploader`: an index for the storage quota.
- `0013_p11_avatar_storage_push_rotation`: where an avatar is stored, and which push subscriptions wait for renewal after a key rotation.
- `0014_unlinked_identity`: removed sign-ins.
- `0015_p11_avatar_id`: one key per avatar upload.

### Upgrade notes
- **Litestream:** put `LITESTREAM_ACCESS_KEY_ID` and `LITESTREAM_SECRET_ACCESS_KEY` in `litestream.env`, not `.env`.
- **The data directory must be owned by the container user** (65532). Rooster now refuses to start if it can't make its database files private.

## [1.4.0] - 2026-10-10

Recurring tasks, task reminders, attachments and the calendar feed (Phase 10), plus isolation between accounts on a shared browser.

### Added
- **Recurring tasks:** "↻ Repeat" in the date picker and the task pane (daily, weekdays, weekly, monthly, yearly, or custom: every N days/weeks/months/years, chosen weekdays, the nth or last weekday, counting from completion, ending on a date or after N times), and in titles ("Water plants every mon", "varannan vecka", "every 3 days after done"). Completing a recurring task creates the next one directly below it, with its subtasks, tags, followers and reminders. Deleting one asks "this task" or "this and following" (ADR 0049).
- **Task reminders:** "🔔 Reminder" (Alt+R) in the date picker, a Reminders line in the pane, and `!15m`, `!1h`, `!1d` or `!due` at the end of a title. Reminders are personal and arrive in the inbox, as a push, and (if you turn it on) by email; "Task reminders" has its own row in Settings → Notifications, and all-day tasks remind at a time you choose (default 09:00). A bell in the row shows a pending reminder.
- **Attachments:** drop files on a task, paste a screenshot, or choose files. Images get thumbnails and open in a viewer (←/→, Esc); other files download. The limit is 25 MB per file (`ROOSTER_UPLOAD_MAX_MB`). Files are stored under `/data/attachments`, or in S3-compatible storage with `ROOSTER_S3_*`.
- **Your own avatar:** upload a picture in Settings → Profile, or go back to the one from your sign-in provider.
- **Calendar feed:** Settings → Calendar feed gives a secret link (for one organisation or all) that Google Calendar, Apple Calendar or Outlook can subscribe to. It shows your open tasks with due dates; you can replace or revoke the link at any time.
- **CLI, TUI and MCP:** `rooster add/edit --remind 1h` (or `"fri 14:00"`), `edit --no-remind`, `--repeat "every mon"`, `rm --occurrence`; `ls` marks repeating (↻) and reminded (🔔) tasks and `show` lists reminders and attachments. The TUI's `d` accepts repeat phrases and `!1h`; MCP `create_task`/`update_task` take `remind`, `clearReminders` and `repeat`.

### Changed
- The Docker image includes sharp (image thumbnails). The image budget is now 350 MB (ADR 0048).
- The CLI checks the whole command line first: unknown option spellings, a missing value, or a value that looks like another option are refused (exit 2) before anything is sent. Pass a value starting with `-` as `--title=-5 degrees`, or put words after `--`.

### Security
- **Signing in as someone else in another tab:** open rooster tabs used to wipe their data on noticing the change, but kept running. Edits, uploads, undo, drafts, a revealed calendar or token link, or an OAuth approval still in progress could then carry on as the new account. Now a tab that notices another account stops sending at once, finishes clearing push and local data, and reloads (ADR 0051).
- An oversized upload that stalls is cut off within seconds instead of holding the connection for minutes. Pending uploads are dropped when the session ends.

### Migrations
- `0011_p10_reminders_attachments_ical`: adds `task_reminder`, `attachment`, `ical_feed` and `blob_gc` (with a trigger that queues the files of deleted attachments for removal), `user.avatar_at`, `user.oidc_image`, and an index on open recurring instances.

### Upgrade notes
- **Uploads behind a reverse proxy:** allow request bodies of at least 30 MB on `/api/v1/` (Apache `LimitRequestBody`, nginx `client_max_body_size`); `docker/proxy/` has updated snippets. Forward `/ical/` to rooster for calendar feeds.
- **Backups:** a database backup plus the `attachments/` directory is a complete backup.

## [1.3.0] - 2026-10-09

AI agents, the terminal UI and agent access (Phase 9), plus phone and settings fixes.

### Added
- **AI agents and other apps (Phase 9):**
  - **Remote MCP:** add `https://<your rooster>/mcp` to an AI agent (Claude, IDEs, …) and it finds the rest itself. You approve it on a consent screen that shows who is asking and lets you choose what it may do and where: which organisations and groups, whether it may delete tasks ("Allow deleting tasks", off by default) and for how long, including "This session only". If an agent later needs more, it asks again and only the new part is highlighted (ADRs 0041, 0043, 0045, 0046).
  - **`rooster mcp`** serves the same tools to local agents over stdio, and **`rooster mcp setup`** creates a separate, narrower login for the agent and prints or writes the config for Claude Code, Claude Desktop or Cursor (ADR 0044).
  - **The rooster skill:** `rooster skill install` teaches an agent how to plan the day, capture and triage with rooster. Each server also publishes it, along with an MCP Server Card, `/.well-known/ai-catalog.json` and `/llms.txt`, so agents can discover rooster from its address alone (turn this off with `ROOSTER_AGENT_DISCOVERY=off`).
  - **Third-party apps** can use the REST API through the same OAuth sign-in, with tokens that only work for the API they were issued for.
- **Terminal UI:** `rooster` without arguments opens a full-screen, keyboard-only rooster with views, orgs, editing, dates, tags, moves, details, undo and live updates (ADR 0047).
- **Settings → Security → Linked identities:** see which sign-in accounts are linked and unlink one (never the last).
- **Admin from the command line:** admins can give a CLI login or token the admin capability (`rooster login --admin`) and run `rooster admin reindex`.
- **New settings:** `ROOSTER_OAUTH_DCR=on` lets older MCP clients register themselves (shown as "Unverified app"); `ROOSTER_AGENT_DISCOVERY` (default on).

### Changed
- On the `/device` approval page and the consent screen, deleting tasks is its own checkbox.
- **Settings on phones** open as a list of sections; each section has a "‹ Settings" back button, instead of a strip of tabs that pushed the page sideways.
- The desktop settings menu is as wide as its longest label, so "Notifications" is no longer cut off.

### Fixed
- `rooster show` lists the newest comments when a task has more than 100.
- Choosing "Only these groups" when creating a token no longer blanks the screen on phones or adds a second scrollbar on desktop.
- On phones, "+ Add task" lines up with the task titles above it.
- The token summary no longer reads "Can read ; …" before any group is chosen.

### Migrations
- `0010_oauth_provider`: adds the OAuth provider's tables (`oauthClient`, `oauthResource`, `oauthClientResource`, `oauthRefreshToken`, `oauthAccessToken`, `oauthConsent`, `oauthClientAssertion`) and `access_grant.idle_timeout_ms`.

### Upgrade notes
- For remote MCP behind a reverse proxy, forward `/mcp`, `/mcp/server-card`, `/.well-known/*` and `/llms.txt` to rooster, and don't buffer `/mcp` (it may stream). `docker/proxy/` has updated Apache and nginx snippets.

## [1.2.0] - 2026-10-09

Collaboration, notification delivery and the command line (Phases 6 to 8).

### Upgrade notes
- Four migrations run on first start; the automatic "Before update" backup is written first, as for every version change.
- Email is optional: set `ROOSTER_SMTP_URL` and `ROOSTER_MAIL_FROM` to send invites, notifications and the digest. Push keys are generated on first start unless `ROOSTER_VAPID_*` is set.
- Personal access tokens and CLI logins are grant-based: Settings → Security → Connected apps lists them. `/api/auth` accepts only browser sessions.

### Added
- **Collaboration in shared organisations (Phase 6):**
  - **Assignment:** assign a task with Tab+A or A, from the task pane, with `@name` when you type a new task, or for a whole selection. The task moves to the top of the other person's Inbox, and Undo puts it back where it was (ADR 0032).
  - **Everyone's tasks:** a view with a section per member plus Unassigned. It has filters for due date, people and tags, lets you add a task under any member, and you drag between sections to reassign (ADR 0032).
  - **Comments and activity:** the task pane shows comments and a history of changes. Comments support bold, italic, code, links and lists, and `@mentions` with suggestions as you type. You can edit or delete your own comments. Comments work offline and sync later (ADRs 0028, 0031).
  - **Followers:** the creator, the assignee, commenters and mentioned members follow a task automatically. You can follow or unfollow any task.
  - **Inbox:** notifications for tasks assigned to you, comments on tasks you follow, mentions, your tasks completed or re-dated by someone else, and accepted invites. The sidebar and the phone's new Inbox tab show the unread count live. Settings → Notifications turns each kind on or off (ADRs 0029, 0031).
  - None of this appears in your personal organisation.
- **Command line and access tokens (Phase 8):**
  - **The `rooster` CLI:** list and add tasks, complete, move, tag, comment and search from a terminal, with natural-language dates, `#tags` and `>Group` in titles, JSON output for scripts, shell completion, and binaries for Linux, macOS and Windows on each release. Sign in with `rooster login`, approving on any device (ADR 0039).
  - **Choose exactly what a token or CLI login may do:** capabilities (read, add and change, comment, assign, manage groups, delete) and which organisations and groups it may read or change, plus an expiry. Everything connected to your account is listed under Settings → Security → Connected apps, where you can narrow or revoke it (ADRs 0036–0038).
  - **API:** every route is documented with descriptions, error codes and examples at `/api/docs`; personal access tokens (`rooster_pat_…`) work as `Authorization: Bearer`; `GET /tasks/resolve` looks up tasks by number or ID prefix; `parse: true` also reads `#tags`.
- **Notification delivery (Phase 7):**
  - **Push notifications:** turn push on per device in Settings → Notifications. You get the same events as the inbox, a test button, and an optional morning reminder of today's tasks at a time you choose. On an iPhone, add rooster to the Home Screen first (ADRs 0034, 0035).
  - **Email** (when the server has SMTP configured):
    - invites by email;
    - notification emails, sent immediately or collected every 15 minutes;
    - an optional daily digest of what's overdue, due today and new in your Inbox.
    - Every email has an unsubscribe link for its kind. Without SMTP, email options are hidden and invites stay copyable links.
  - **Settings → Notifications** is now a full grid: each event by in-app, push and email, plus the digest and the reminder with their times. Defaults: email only for assignments and mentions, and the digest and reminder off (ADR 0033).
  - **Admin:** regenerate the push keys.
  - **New settings:** `ROOSTER_SMTP_URL`, `ROOSTER_MAIL_FROM`, and optionally `ROOSTER_VAPID_PUBLIC`/`_PRIVATE`/`_SUBJECT`. Push keys are otherwise generated on first start.
- **API:** `assigneeId` on task create and update, and the bulk op `assign`. Task lists accept `view=everyone`, `assignee` and `hasDue`. New routes for comments, the activity feed, followers, notifications and notification preferences. A new SSE event, `notification`. Search now also finds comments, and the export includes them.

### Changed
- **Today view:** the section for today's tasks is now labelled with the date ("Friday, Oct 9") instead of repeating "Today" under the Today heading.
- **Larger logo** in the desktop sidebar and the collapsed rail.
- **New app icon:** the rooster now appears as it does in the app: dark line and amber comb on a cream tile, instead of a white line on a dark tile. Installed apps may need to be reinstalled before some launchers show it.

### Fixed
- **A tab woken from the background now shows changes made in another tab meanwhile.** Every tab of a browser shared one client id, so each tab took the others' changes for its own and skipped refreshing; a tab frozen by Android could stay stale until reload. Each tab now has its own id.
- Closing search (Esc) after opening it with the mouse no longer leaves a focus ring on the sidebar's Search item. When you do use the keyboard, the ring is now drawn inside the item, so its top edge is no longer cut off.
- A task due at a time that happens twice when the clocks go back (such as 02:30 on 25 October in Sweden) now counts as due at the first of the two, whatever time zone the server runs in. Before, a server in UTC used the second one.

### Security
Phases 6 to 8 went through an additional independent security review, and everything it found is fixed (ADR 0040):
- Token and CLI access is checked for every task a change touches (duplicates, subtasks, reassignments, restores and deletes), and reads that reference other tasks (notifications, live updates, activity, search) only show what the grant may read.
- Retried requests (`Idempotency-Key`) only replay to the same credential; a new access token is never stored for replay.
- Push subscriptions accept only canonical URLs of the known push services, and sign-out turns push off for that device.
- The CLI only sends a login to the server it was created for, keeps one credential store per profile, never opens a browser or editor through a shell, and strips control characters from everything it prints.
- Comment formatting runs in linear time on any input.

### Migrations
- `0005_collab`: adds the `comment`, `activity`, `follower`, `notification` and `notification_pref` tables.
- `0006_delivery`: adds the `push_subscription` and `job_run` tables and an index for pending notification emails.
- `0007_agent_access`: adds `access_grant`, the API key and device code tables, and a grant link on sessions.
- `0008_grant_hardening`: drops stored replays that contained an access token, and makes the creators and assignees of existing shared tasks followers.
- `0009_task_parent_index`: adds an index on `task.parent_id` covering deleted tasks.

## [1.1.0] - 2026-10-09

### Changed
- **Bigger on large screens:** on desktop windows from 1440 px wide the whole interface is 12.5 % larger, and from 1600 px 25 % larger, as if the browser were zoomed in. Laptops below 1440 px, tablets and phones are unchanged. If you had zoomed your browser to get this, set it back to 100 % (ADR 0027).
- **New logo and app icon:** a redrawn rooster head with a hand-painted amber comb and a new "rooster" wordmark, used the same way everywhere: sign-in (where the comb is painted in as the page loads), the sidebar, the phone header, empty views, the loading screen, the 404 and error pages, the favicon and the installed app's icon (ADR 0026).
- **New accent colour:** amber replaces the coral-red accent (buttons, selection, focus rings, the app icon), so red is left for things that really need attention, such as overdue dates and delete buttons. "Tomorrow" dates are now orange (ADR 0024).
- **Backups before every update:** the server now writes a "Before update" backup whenever it starts with a different version, not only when the database schema changes (ADR 0023). The first start after upgrading takes one.

### Added
- **Description indicator:** rows show a small lines icon when the task has a description (ADR 0025). The API's task objects gain `hasDescription`.
- **Opening links in descriptions:** Ctrl+click (⌘+click on a Mac) opens a link in a new tab; holding the key shows the hand cursor, and links have a tooltip (ADR 0022).

### Fixed
- Choosing **Organisation settings** or **Invite** in an organisation's ⋯ menu in the sidebar no longer moves that organisation down the list.
- **"+ Add task", "+ Add subtask" and "+ Add group"** now highlight on hover like other rows and buttons.

### Migrations
- None.

## [1.0.2] - 2026-10-09

### Fixed
- **"Syncing…" never cleared on phones** when the installed app and a Chrome tab were open at the same time: Android froze the background tab while it held the outbox, so edits in the app were never sent. A visible app now takes over sending after about 4 s; requests that get no answer time out after 20 s and are retried safely (ADR 0019).
- **Drag and drop:** the dragged row now stays exactly under the pointer or finger (it was drawn up to several hundred pixels too high, more when scrolled), the drop line follows auto-scroll, and dropping an item right before or after itself is no longer offered (ADR 0018).
- **Phone layout:** the bottom navigation and header stay put; the page itself can no longer scroll or bounce, including after pull-to-refresh (ADR 0020). The add button (FAB) no longer overlaps the bottom navigation and sits above toasts.

### Added
- **Update prompt:** besides the "New version available · Reload" toast, every header shows an "Update" chip until you reload; the app also checks for a new version when it comes back to the foreground, works without a service worker, and never reloads another tab while you're typing (ADR 0021).

### Migrations
- None.

## [1.0.1] - 2026-10-08

A security-hardening release after an audit of 1.0.0. No cross-org or cross-user data path was found; the changes below close weaker spots (ADR 0017).

### Upgrade notes
- **Everyone signs in once more** on https: the session cookie is now `__Host-rooster.session`.
- **Generic OIDC providers no longer link to existing accounts by email** unless they have `"trustEmail": true` in `ROOSTER_OIDC_PROVIDERS` (Google is always trusted). Only set it for providers where users cannot change their own email. See `docs/oidc-setup.md`.
- **New:** `ROOSTER_TRUSTED_PROXY_HOPS` (default 1). Your reverse proxy must not pass a client-supplied `X-Forwarded-For` on: Apache `RequestHeader unset X-Forwarded-For early`, nginx `$remote_addr` (08 §5, `docker/proxy/apache.conf`).
- The server refuses weak `ROOSTER_AUTH_SECRET` values (containing `change-me`, or fewer than 10 distinct characters) with exit code 78.
- Existing data files keep their permissions: run `chmod 700 data data/backups` and `chmod 600 data/*.db*` once on the host.

### Security
- Sign-in: account linking only from email-authority providers; single-use invites accepted atomically; `__Host-` cookies; weak secrets rejected.
- Requests: client IP from the right-most trusted proxy hop (the sign-in rate limit can no longer be dodged); body limits of 64 KB on `/api/auth` and 1 MB on `/api/v1`; the CSRF check is skipped only for token-authenticated clients.
- Realtime: at most 4 live-sync streams per session and 12 per user; a member's client id is no longer sent to other members.
- Data: stored request replays are forgotten when someone loses access to an org; filtered search is capped; expired sign-in state is purged; data files are created private (umask 0077).
- Logs: no invite tokens, search text or SQL parameter values.
- Web: sign-out also clears per-user local storage (palette recents); orgs you were removed from disappear from the cache, offline search and the outbox; queued edits are bound to their user; caches unconfirmed for 30 days are not restored; description links allow only http, https, mailto and relative URLs; source maps and the build manifest are no longer served.
- Supply chain: CI actions pinned to commit SHAs, base images pinned by digest, Dependabot for both.

### Migrations
- None.

## [1.0.0] - 2026-10-06

The first switch-over release: rooster is ready for daily use (D-18).

### Added
- **Sign-in and organisations** (Phase 1): Google and generic OIDC sign-in with an email allowlist, personal and shared orgs with members and invites, profile and behaviour settings, active sessions, and an admin area (users, allowlist, backups).
- **The list** (Phase 2): personal groups with an Inbox, inline task creation and editing that behaves like a text editor, natural-language due dates in English and Swedish, drag and drop (with keyboard alternatives), multi-select and bulk actions, undo and redo, completion with a hide delay, and nightly backups.
- **Detail pane** (Phase 3): Markdown descriptions, start dates, subtasks up to five levels deep, tags with colours and a tag filter, and duplicate.
- **PWA, offline and realtime** (Phase 4): an installable app that reads offline and queues edits in an outbox, live updates across tabs and devices over SSE, and phone and tablet layouts with swipe actions, a FAB and a bottom navigation.
- **Smart views** (Phase 5): Today, Next 7 days, Overdue and No date per org, with sidebar counts, a group chip on each row, and inline add that inherits the view's date (`>Group` picks the group).
- **Search and command palette** (Phase 5): Ctrl/Cmd+K (or `/`) searches titles and descriptions with prefix matching and `#tag`, `@person`, `due:` and `is:` filters, lists recent tasks, and runs any action, including "Make subtask of…". It works offline over cached tasks.
- **Data** (Phase 5): Settings → Data exports an org as JSON or Markdown, and lists the org's Trash with restore and permanent delete.
- `POST /api/v1/admin/search/reindex` rebuilds the search index. The server also rebuilds it at boot when it is out of step.
- A leaner first load: the editor, popovers, palette and sign-in client load on demand, and only the active language is downloaded (about 370 KB gzip of JavaScript for My tasks, checked in CI).
- The REST API v1 with OpenAPI docs at `/api/docs`.

### Migrations
- `0000_init` to `0003_subtasks_tags`: the initial schema (Phases 0–3).
- `0004_task_fts`: the full-text search table `task_fts` (FTS5), filled from existing tasks.

### Not included
- Move tasks over from another tool by pasting a multi-line list into a group.

[Unreleased]: https://github.com/ebner/rooster/compare/v1.0.2...HEAD
[1.0.2]: https://github.com/ebner/rooster/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/ebner/rooster/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/ebner/rooster/releases/tag/v1.0.0

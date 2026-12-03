# ADR 0080: Agents sign in without tokens (Phase 14)

- Status: accepted (decisions 1–3 by the maintainer, 2026-12-03); implementation in Phase 14
- Date: 2026-12-03
- Amends: ADR 0045 (DCR off by default), ADR 0065 (the device grant for `rooster-cli` only by default), 11 §4.2 and §9.1
- Code (planned): `apps/server/src/config.ts`, `auth/auth.ts`, `auth/mount.ts`, `auth/device-grant.ts`, `services/device-codes.ts`, a DCR cleanup job; web `features/access/` (Connect an agent); `packages/mcp/src/skill.ts`

## Context
Connecting an agent to `/mcp` mostly meant creating an MCP token and pasting it into the agent's config. On 2026-12-01 the maintainer connected Hermes to rooster.ebner.se that way, with a token Hermes asked for. rtfactory (`../rtfactory`, D131 and D142) lets the same agents sign in without a key.

**Probe, 2026-12-03,** against a local 1.14.1 with the defaults (CIMD only; no registration endpoint; device grant for `rooster-cli` only), the same metadata rooster.ebner.se publishes:

| Client | Registration | Flow | Redirect | Result on the defaults |
|---|---|---|---|---|
| Claude Code 2.1.335 | CIMD `https://claude.ai/oauth/claude-code-client-metadata` | code + PKCE, `prompt=consent` | `http://localhost:<port>/callback` | Accepted (302 to sign-in). Without a TTY, `claude mcp login` prints the URL and asks for the redirect URL to be pasted back, so it works over SSH too. Its document declares no device grant. |
| Codex 0.171.0 | CIMD `https://chatgpt.com/oauth/codex/client.json` | code + PKCE | `http://127.0.0.1:<port>/callback` | Accepted. No device grant declared. |
| Hermes | CIMD, falls back to DCR (rtfactory D131) | code, or device (`--flow device`) | | Not installed here. On the defaults it has no OAuth path at all: no DCR, and no device grant for third parties. This is why it asked for a token. |
| claude.ai connector | CIMD (rtfactory) | code | claude.ai | Not probed; needs a public instance. |

Both requests asked for `tasks:read offline_access` with `resource=<base>/mcp`. Neither run completed consent, which is a manual check (Phase 14 validation).

So the mainstream clients already work through the browser flow. The gap is agents that register themselves and agents without a browser: Hermes and similar container agents. A second gap is that nobody knows the token-free path exists: the guide and Connected apps lead with tokens.

## Decisions
1. **DCR on by default, guarded** (`ROOSTER_OAUTH_DCR` default `on`; `off` stays):
   - A registration grants nothing until its owner consents. The consent and device pages mark it **Unverified app · Registered itself**.
   - A registration no grant ever used expires after 24 hours (a job deletes it).
   - At most 20 unused registrations per client address within 24 hours (the right-most trusted proxy entry, `lib/client-ip.ts`), and 5000 unused for the instance. Past either cap, registration answers `429`.
   - The plugin's 5 per minute limit stays.
   - Redirect URIs follow the CIMD rules: https, or loopback `127.0.0.1`, `[::1]` and `localhost` with any port.
2. **The device grant for any client by default** (`ROOSTER_OAUTH_DEVICE` default `all`; `first-party` and `off` stay). `all` now also covers **DCR clients** that registered with the device grant type (11 §9.1 refused them).
   - A DCR registration for the device grant needs no `redirect_uris`, as for CIMD device clients (ADR 0066).
   - The mitigations of ADR 0065 stay: the code is always typed on `/device`, never prefilled; third-party clients are shown as Unverified with their host (CIMD) or "Registered itself" (DCR), never with a logo; requests are limited per address and per client; 10 code misses per user per 10 minutes. Device-code phishing remains the residual risk, accepted in exchange for no token at all.
   - The metadata advertises the device endpoint and grant whenever they are allowed (already so for `all`).
3. **A "Connect an agent" page that leads with a message to paste into the agent's chat** (rtfactory's `/agents/new`). The message names the instance, asks the agent to:
   1. add `<url>/mcp` with OAuth, using the device flow without a browser;
   2. send back the code to approve on `/device`;
   3. install the skill;
   4. confirm by listing today's tasks.

   Below it: setup lines per client that need only the URL; the MCP token as the advanced path. When the operator has closed the device grant to third parties, the message asks for a token instead.

## Consequences
- **Upgrading changes two defaults.** The CHANGELOG and `docs/operator.md` say so and name the old values (`ROOSTER_OAUTH_DCR=off`, `ROOSTER_OAUTH_DEVICE=first-party`).
- `/api/v1/meta` reports whether DCR and the third-party device grant are on, so the web page can choose the message.
- A security review (Codex, structured and focused) is part of Phase 14's definition of done.

## Considered
- **Keeping both off and only documenting the browser flow:** enough for Claude Code and Codex, but leaves Hermes-style agents on tokens; the maintainer chose to open both.
- **Device grant for CIMD clients only:** no current CIMD client declares the device grant (Claude Code and Codex don't), so it would change nothing in practice.
- **Pre-registered third-party clients:** stronger identity, but an operator step per client (ADR 0065 Considered).

## Implementation notes (Phase 14)

**Web (WP 14.2):**
- **The page.** Settings → **AI agents** (`/settings/agents`, sv "AI-agenter", after Security; on phones a ninth row in the settings index). Connected apps links to it ("Connect an AI agent"), and it links back ("See connected agents").
- **The message** comes first, in a card with a primary **Copy message** button (it reads "Copied" for 2.5 s; an always-mounted status region announces it). It opens "Connect to my rooster task manager at {url}." and has four numbered steps.
  - Variants follow `features.oauthDevice`: with `all` it offers the device flow; otherwise it asks for an MCP token sent as a bearer token.
  - While `/meta` loads, Copy is disabled, so the copied text can't change variant. A failed `/meta` uses the token variant.
- **"Set up a specific agent"** is a list of disclosures (an `h3` button with `aria-expanded`), not tabs: it reads the same on a phone with no sideways scrolling.
  - Commands and config are built in code, not in the catalogs, so they stay exact; Hermes's YAML would also clash with ICU braces.
  - Hermes gets config lines only with `oauthDevice === 'all'`; otherwise a note that it needs a token.
  - Claude's menu names stay English in Swedish.
- **"Create an MCP token instead"** is a disclosure at the end. It reuses `NewTokenForm` (MCP audience only) and `TokenReveal`; Done or Cancel returns focus to the toggle.
- **Shared copy helpers:** `useCopy`, `CopiedStatus` and `CodeLine` (`features/access/copy-block.tsx`).
- **"Registered itself":**
  - A `dynamic` client keeps its badge ("Unverified app" on consent, "Unverified" on `/device`), followed by "· Registered itself" (`auth:consent.registeredItself`; test ids `consent-registered-itself`, `device-registered-itself`).
  - It never shows a logo, even an https one, in Connected apps too.
  - On `/device`, "Registered itself" takes the place of the host.
  - Its name falls back to the display name, then the client id.
- **An e2e fix found on the way:** `axeViolations` (`e2e/support/a11y.ts`) waited without limit on a violation node React Aria had already removed. It now gives up after 2 s and reports the node's HTML, so `expectAxeClean` re-checks as intended.

**Server (WP 14.1):**
- **An SSRF found and closed.** An anonymous DCR registration could choose `private_key_jwt` with a `jwks_uri`. The provider fetches that address on every client assertion and checks it by name only, with no DNS pinning, so a public name pointing at a private address gave a blind SSRF; with DCR on by default anyone could reach it.
  - DCR registrations may now use only `none`, `client_secret_basic` or `client_secret_post`. `jwks`, `jwks_uri` and `backchannel_logout_uri` are refused with 400 `invalid_client_metadata`.
  - CIMD clients are unaffected: their JWKS goes through the DNS-pinned CIMD fetch.
  - DCR rows from instances that had DCR on before 1.15 aren't re-checked; the cleanup removes the unused ones.
- **Where the caps are counted:**
  - The instance cap (5000 unused) and the 24 h expiry are counted from the database, so they hold across restarts.
  - The per-address cap (20 per 24 h) is kept in memory, like the other limiters. It records which client ids an address registered and counts those still unused in the database, so an approved registration stops counting. A slot is reserved before the request is forwarded and released if registration fails: 30 concurrent registrations give exactly 20 × 201 and 10 × 429.
  - A restart forgets the per-address counts; the instance cap and the expiry still hold.
  - The key is the client address (`lib/client-ip.ts`): an IPv6 /64 holder gets many buckets, and behind a proxy without trusted hops everyone shares one. Only the instance cap bounds that; accepted.
- **429 answers:** `{error: "temporarily_unavailable"}` with `Retry-After`, shaped like the device limiter's; 3600 s past the instance cap.
- **"Used"** means any `access_grant` naming the client (revoked ones too), a consent row, or a refresh or access token. A pending device code doesn't count.
- **The `dcr-cleanup` job** runs hourly at :17 and shows on Admin → System.
  - It deletes unused DCR clients older than 24 h.
  - One with an unexpired device code is kept, but never beyond 24 h + 10 min, so asking for codes can't keep a registration alive.
  - It never touches `rooster-cli` or CIMD clients, and it also removes unused registrations made before 1.15.
- **Registration rules:**
  - JSON only, re-serialised, so the provider sees exactly what was checked.
  - `client_name` is required, as in the CIMD profile. A name that passes for rooster's is stored but never shown: `/device` shows the client id instead.
  - Redirect URIs must be https, or http on exactly `localhost`, `127.0.0.1` or `[::1]` with any port. Private-use schemes are refused; clients with only custom schemes can't use DCR (a manual-checklist item).
  - With `clientRegistrationDefaultApplicationType: 'infer'`, loopback registrations no longer need `application_type: native`. This amends ADR 0045.
  - A registration listing the device grant gets `refresh_token` added, so device clients receive refresh tokens (11 §9.2).
- **The device grant:**
  - A device-only DCR client at authorize is 400 `invalid_client`, as CIMD device-only clients are.
  - At device authorization, a DCR client registered without the device grant gets `unauthorized_client`, and an unknown non-URL `client_id` gets `invalid_client` (it was `unauthorized_client`). This amends ADR 0066 §3.
  - The per-client limit (30 per hour) now also counts registered DCR clients.
- **Presentation:**
  - On `/device`, a DCR client has `dynamic: true`, `domain: ''`, `logoUri: null`, `verified: false` and its registered name.
  - On consent and in Connected apps, `logoUri` is null for every DCR client, decided on the server.
  - The `device_connected` notice leaves out `clientHost` for DCR clients.
  - Name impersonation (a DCR client calling itself "Claude Code") is shown as Unverified · Registered itself: the residual device-code phishing risk this ADR accepts.
- **Agent-facing text:**
  - The skill doesn't depend on the instance's settings: OAuth at `<url>/mcp` first, then the device flow "if the instance offers it", then the CLI, and the token last.
  - `/llms.txt` follows the settings.
  - The Server Card's `_meta["io.github.ebner/authentication"]` gains `clientRegistration`, `grantTypes`, `deviceVerificationUri` and `fallback: "bearer_token"`.
- **Not exercised in tests:** the plugin's 5 per minute registration limit, since tests run with better-auth's limiter off (as in ADR 0045).

## Amendment (1.15.1, 2026-12-03): after the first real Hermes sign-in

The maintainer connected Hermes with the device flow and found three things.
1. **Only read access could be given.** Hermes sends no `scope`, the device flow then fell back to `tasks:read` (ADR 0066 §4), and the approval page only narrows.
   - **Now:** a *self-registered* device client without a scope has every app capability as its ceiling (`admin` never). A CIMD client without a scope still gets `tasks:read`: its document may declare a narrower scope, which the provider doesn't keep, so rooster can't honour it (Codex review).
   - The approval page (the shared consent default) starts a request that covers every capability at what the grant already has, or read only, rather than ticking all of it. The user ticks the rest.
   - The browser flow keeps its `tasks:read offline_access` default: its clients step up through `insufficient_scope` challenges. A device client can't do that without a new login.
   - The Hermes setup lines name the usual scopes (everything but delete and admin), so they start ticked.
2. **Connected apps showed `127.0.0.1`,** the self-registered client's redirect host. It now shows "Registered itself" for self-registered clients and leaves out loopback hosts entirely. A loopback redirect only says where the app's browser sign-in returns, not where it runs: Hermes runs in another VM than rooster, so "an app on this computer" would be wrong there.
3. **OAuth grants had no MCP badge.** A grant's DTO now reports the one resource its consents and live refresh tokens are bound to (`mcp` or `api`; null for none or both). Expired refresh tokens don't count. The list computes all grants' audiences in two queries, not two per grant.

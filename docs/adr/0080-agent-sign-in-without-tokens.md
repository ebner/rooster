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

# AI agent sign-in checklist (manual pass per release)

CI covers rooster's side of agent sign-in (ADR 0080): the OAuth metadata, self-registration with its caps and expiry, the device grant for a self-registered client end to end (`e2e/agent-signin.spec.ts`), and the Settings → AI agents page (`e2e/agents-page.spec.ts`). What CI can't cover is the agents themselves: their versions change often, and each reads the metadata in its own way.

Run this list before a release that touches sign-in, OAuth, `/mcp` or the AI agents page, against the release candidate (a local build is fine for the first three). Record the result per release at the end.

**Setup**
- A rooster you can reach over https for claude.ai and Claude Desktop; `http://localhost:<port>` is enough for the CLI agents.
- An account with a few tasks due today.
- For each agent, a fresh configuration, so an old token or registration doesn't hide a failure: `CODEX_HOME=$(mktemp -d)` for Codex, `CLAUDE_CONFIG_DIR=$(mktemp -d)` for Claude Code, a new Hermes profile.
- Each step says what to do, then what should happen (→).

## 1. The paste-in message
1. Settings → AI agents → **Copy** the message and paste it into the agent's chat (Claude Code, Hermes). → The agent adds rooster, signs in by one of the routes below, installs the skill and lists today's tasks.

## 2. Claude Code
1. `claude mcp add --transport http rooster <url>/mcp`, then `claude mcp login rooster`. → A browser opens rooster's approval page, which names Claude Code (verified, from `claude.ai`). **Allow** → Claude Code says it's authenticated.
2. Without a browser (over `ssh -t`): `claude mcp login rooster`. → It prints a link; open it on another device, allow, and paste the address you end up on. → Authenticated.
3. In a Claude Code session: "list my tasks for today". → The tasks, through rooster's MCP tools.

## 3. Codex
1. `codex mcp add rooster --url <url>/mcp`, then `codex mcp login rooster`. → The approval page names Codex (verified, from `chatgpt.com`). **Allow** → logged in.
2. `codex exec "list my rooster tasks for today"`. → The tasks.

## 4. Hermes
1. Configure `mcp_servers.rooster` with `url: <url>/mcp`, `auth: oauth` and `oauth: { flow: device }`; run `hermes mcp login rooster --flow device`. → Hermes registers itself and prints `<url>/device` and a code.
2. Open `<url>/device`, type the code. → The page shows **Unverified app · Registered itself** with Hermes's name as plain text and no logo. Allow.
3. → Hermes's login finishes by itself; `hermes mcp test rooster` passes, and the Inbox shows a "device connected" notice.

## 5. claude.ai and Claude Desktop (public instances only)
1. claude.ai → Settings → Connectors → Add custom connector, URL `<url>/mcp`. → The approval page names Claude (verified). Allow → the connector shows as connected.
2. Ask: "what's due today in rooster?" → The tasks.
3. Claude Desktop picks up the same connector from the account; repeat step 2 there.

## 6. Afterwards
1. Settings → Connected apps lists each agent once, with what it may do. **Revoke** one → its next request fails with 401 and it asks to sign in again.

## Results

| Release | Claude Code | Codex | Hermes | claude.ai | Claude Desktop | Notes |
|---|---|---|---|---|---|---|
| (Phase 14 probe, 2026-12-03, on 1.14.1 defaults) | authorize request accepted (CIMD, `localhost` redirect) | authorize request accepted (CIMD, `127.0.0.1` redirect) | not run (not installed; needs DCR + device, absent on 1.14) | not run | not run | Consent not completed; ADR 0080 |

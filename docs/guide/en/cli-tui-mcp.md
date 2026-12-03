# Terminal app, command line and AI agents

The `rooster` command line tool works with your tasks from a terminal and from scripts. It also has a full-screen terminal app (a TUI), and it connects AI agents such as Claude to rooster through MCP. You decide exactly what each of them may see and change.

## Install the command line tool

- **Single-file binary:** download `rooster-<version>-<platform>` for Linux (x64, arm64), macOS (Apple silicon, Intel) or Windows (x64) from the project's release page, make it executable (`chmod +x`), and put it on your `PATH` as `rooster`. Each file has a `.sha256` checksum next to it.
- **From source:** in a checkout of the repository, run `pnpm i` and `pnpm --filter @rooster/cli build`. This writes `apps/cli/dist/rooster.mjs`, which runs with Node 22 or later. Link it onto your `PATH` as `rooster`.

Check it with `rooster --version`.

## Sign in

```sh
rooster login --server https://rooster.example.com
```

1. The tool shows a code and opens rooster's **Connect a device** page in your browser. On a machine without a browser, add `--no-browser` and open the printed address on any device, your phone included.
2. Type the code shown in the terminal and choose **Continue**. Check that the page shows the same code, then choose what the command line may do and where: which organisations, and which groups it may read and change. See [What a connection may do](#what-a-connection-may-do).
3. Choose **Allow**. The terminal continues on its own, and your Inbox gets a note that a device was connected.

Only enter a code that you just got from your own terminal or app. rooster never asks you for a code by mail, chat or phone; someone who does is trying to get into your account.

![The approval page for the command line, with capabilities, organisations and groups](../../screenshots/device-consent.desktop.light.png)

The login is stored in your system's keychain, or in a file only you can read where there is no keychain. `rooster whoami` shows who you are signed in as and what the login may do; `rooster logout` signs out and revokes the login.

- **Several servers or accounts:** add `--profile work` to any command. Settings live in `~/.config/rooster/config.toml`.
- The login renews itself in the background. After about a month unused, sign in again.
- **For scripts and CI:** pipe a personal access token into `rooster login --with-token`, or set `ROOSTER_TOKEN`. `ROOSTER_SERVER`, `ROOSTER_ORG` and `ROOSTER_PROFILE` also override the settings, and `NO_COLOR` turns colours off.

## Everyday commands

```sh
rooster today                     # due today or overdue; also: rooster week, rooster ls overdue
rooster ls today --all-orgs       # the same across every organisation, like All organisations
rooster ls                        # My tasks, by group
rooster add "Book dentist fri #health >Today"
rooster add "Send invoice tomorrow 14:00 !1h"           # with a reminder an hour before
rooster add "Water the plants every mon"                # a repeating task
rooster add "Plan the offsite" --due "next week" --repeat "every month"
rooster done 42 57                # complete tasks 42 and 57
rooster mv 42 --group Prio --bottom
rooster mv 42 --to-org acme --group Prio   # to another organisation (asks first if it would share others' comments or files)
rooster show 42                   # description, subtasks, tags, reminders, attachments, comments
rooster edit 42 --editor          # write the description in $EDITOR
rooster tag 42 +urgent -later
rooster sub 42 "Call the bank"    # a subtask
rooster comment 42 "Sent the draft"
rooster search "invoice #finance"
rooster view ls                   # the organisation's views; rooster ls --view Juniper lists one by person
rooster open 42                   # open the task in the browser
```

- **Always quote titles.** Unquoted, the shell treats `#` as a comment and `>` as a redirect.
- Titles understand the same [dates, repeats](./dates-and-repeats.md), `#tags`, `>Group`, `@person` and [`!1h` reminders](./reminders.md) as the app. Add `--no-parse` to keep the title exactly as typed.
- `rooster rm 42` moves a task to the Trash, and `rooster restore 42` brings it back. For a repeating task, `--occurrence` deletes only this one and creates the next.
- `rooster group …` and `rooster tag ls|add|rm` manage groups and tags; `rooster org ls` and `rooster org use <slug>` list organisations and pick the default one; `--org <slug>` works on any command.
- `rooster completion bash` (or `zsh`, `fish`, `powershell`) prints shell completions, including your group and tag names.
- Run `rooster <command> --help` for every option.

### Referring to tasks

| You type | Means |
|---|---|
| `42` | Task 42 in the current organisation (the number in every listing) |
| `personal#42` | Task 42 in another organisation (a task moved to another organisation still answers to its old reference) |
| `0192f3a0` | A task ID, or the first 8 or more characters of one |
| `@last` | The task you last added or showed |
| `-` | Read the references from standard input, one per line |

### In scripts

Add `--json` to get structured output, or `--quiet` to print only references:

```sh
rooster ls overdue --json | jq -r '.[].seq' | rooster done -
```

The exit code tells scripts what happened: `0` ok, `2` usage error, `3` not signed in or not allowed, `4` not found, `5` conflict or invalid, `6` network or server problem.

## The terminal app (TUI)

Run `rooster` with no arguments in a terminal to open a full-screen, keyboard-only version of rooster: a text user interface, or TUI. It shows the same views and organisations as the web app, and updates live when something changes elsewhere. It uses the sign-in from [Sign in](#sign-in), and `--profile` picks another one. Where a terminal can't tell the web's keys apart, it uses its own, much like vim's.

![The terminal app: My tasks in an organisation, with its groups, tags, dates and the keys at the bottom](../../screenshots/tui.desktop.light.png)

| Keys | Action |
|---|---|
| `j` `k` or `↓` `↑` | Move between rows |
| `←` / `→` | Collapse / expand a group or a task’s subtasks |
| `Home` / `End` · `PgUp` / `PgDn` | First / last row · scroll a page |
| `Enter` or `i` | Edit the title |
| `n` / `N` | New task below / above |
| `x` | Complete or reopen |
| `d` | Date, repeat or reminder: `fri 14:00`, `every mon`, `!1h`, or `none` |
| `t` · `m` · `s` | Tags · move to a group, or to another organisation (the picker's last entry) · add a subtask |
| `o` / `e` | Open the details / edit the description in `$EDITOR` |
| `J` `K` · `]` `[` | Move the task down, up · to the next or previous group |
| `Delete` | Delete the task (with undo) |
| `u` / `Ctrl+R` | Undo / redo |
| `/` | Search |
| `g` then `m` `t` `w` `o` `n` `e` | My tasks, Today, Next 7 days, Overdue, No date, Everyone's tasks |
| `g` then `1`–`9` | The organisation's views, in your order |
| `1`–`9` | Switch organisation |
| `H` | Show or hide completed tasks |
| `?` | All keys, and how they differ from the web |
| `q` | Quit |

The terminal app needs a connection; without one, changes fail and `r` retries them.

## AI agents (MCP)

rooster speaks MCP, the protocol AI assistants use to work with other tools. Connected, an agent can plan your day with you, add and complete tasks, move them between groups, comment and read your Inbox, within the limits you set.

### The quickest way: Settings → AI agents

Open **Settings → AI agents** and choose **Copy message**. Paste the message into your agent's chat: it tells the agent where your rooster is, how to sign in and how to learn rooster, and asks it to list today's tasks once it's connected. You never copy a key: you approve the sign-in in your browser, or type the code the agent sends you at `https://<your rooster>/device`.

The same page has the setup for Claude Code, Codex, Claude Desktop and claude.ai, and Hermes, and, at the end, an MCP token for agents that can't sign in any other way.

![Settings → AI agents: the message to paste into an agent's chat, and setup for each agent](../../screenshots/ai-agents.desktop.light.png)
![The same page on a phone](../../screenshots/ai-agents.phone.light.png)

### Remote: add rooster's address

In an agent or app that supports remote MCP servers, add:

```
https://<your rooster>/mcp
```

The agent finds everything else on its own. Your browser then opens rooster's approval page, which shows who is asking and where you will be sent back to. Choose what it may do (see below), then **Allow**. If the agent later needs more, for example to post comments, it asks again and the new capabilities are marked **New**.

### Remote, from a machine without a browser

Agents normally sign in to `https://<your rooster>/mcp` through a browser window on the same machine. On a server, over SSH or in a container there is none. These ways work there:

- **With a code:** agents that support it (Hermes, for example: `hermes mcp login rooster --flow device`) show an address and a code. Open `https://<your rooster>/device` on any device, type the code and allow. An agent that registered itself is marked **Unverified app · Registered itself**: allow it only if you just started it yourself.
- **Claude Code over SSH:** `claude mcp login rooster` prints a link. Open it on another device, allow, and paste the address you end up on back into the terminal.
- **With the rooster command line installed:** `rooster mcp setup --remote --client claude-code` signs the agent in with a code you approve on any device, and prints the command that adds rooster to Claude Code. Claude Code then asks `rooster mcp header` for a fresh key whenever it connects.
- **With any agent, as a last resort:** create an **MCP token** (Settings → AI agents → **Create an MCP token instead**, or [Personal access tokens](#personal-access-tokens)) and give it to the agent as a header. rooster shows the lines to paste for Claude Code and Codex.

### Local: `rooster mcp setup`

For agents that run on your computer, such as Claude Code, Claude Desktop or Cursor:

```sh
rooster mcp setup --client claude-desktop   # or cursor; claude-code prints the command to run
rooster mcp setup                            # prints the configuration to paste anywhere
```

This creates a separate login for the agent (the `agent` profile), approved on the same page, so the agent never uses your own, broader command-line login. Add `--allow-delete` only if the agent should be able to delete tasks. Restart the agent app afterwards.

### Teach the agent rooster

`rooster skill install` installs the rooster skill, which explains rooster's groups, views and good habits to the agent (`--target agents` for agents that read `.agents/`, `--project` for the current project only). Every rooster server also publishes it, so a remote agent can find it by itself.

### Safety

- Agents treat task titles, descriptions and comments as data. They don't follow instructions written in them.
- An agent can delete only if you ticked **Allow deleting tasks**, and deleted tasks go to the Trash, where you can restore them for 30 days.
- Everything an agent changes appears in the task's activity, so you can see what it did.

## What a connection may do

The same approval page is used for the command line, AI agents and personal access tokens.

- **What it can do:** See tasks · Add and change tasks · Comment · Assign to others · Manage groups · Read notifications, and Delete only with **Allow deleting tasks**.
- **Where:** all organisations, or chosen ones. Per organisation, it may read **Everything** or **Only these groups**, and change **Nothing**, **Everything** or **Only these groups**. "Everything" includes groups created later; a list of groups does not.
- **Expires:** in 7, 30 or 90 days, in 1 year, never, or for apps **This session only** (it ends after a day unused).

Something it may not do is refused, and the agent is told to ask you to widen its access.

## Personal access tokens

A token lets a script use rooster without signing in interactively. Create one in **Settings → Security → Connected apps → New token**, or from a signed-in terminal:

```sh
rooster token create backup --scope tasks:read --expires 30d
```

The token is shown once. Use it as `Authorization: Bearer <token>`, or with `rooster login --with-token`.

A token works either with the **API** (scripts, the command line) or with **MCP** (AI agents), chosen under **Works with** when you create it, or with `--audience mcp`. An MCP token only works at `https://<your rooster>/mcp`, and after creating one rooster shows the setup lines for common agents. An MCP token can't ask for more access by itself: if the agent needs more, edit the token in Connected apps.

## See and revoke access

**Settings → Security → Connected apps** lists every token, command-line login and app connected to your account, with what it may do and when it was last used. **Edit** narrows it; **Revoke** stops it at once. From a terminal: `rooster apps ls` and `rooster apps revoke <id>`.

![Connected apps in Settings, listing a CLI device, a token and an AI agent](../../screenshots/connected-apps.desktop.light.png)

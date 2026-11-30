# ADR 0078: A lead time for recurring tasks in My tasks

- Status: accepted
- Date: 2026-11-30
- Amends: ADR 0068 (decisions 1, 2 and 9), 01 FR-REC-5, 02 §4 (Recurring), 05 §2 (`user.prefs`), FR-SET-2
- Code: `packages/core/src/upcoming.ts` (`UpcomingWindow`, `returnDay`, `isUpcoming`), `packages/core/src/limits.ts` (`RECURRING_LEAD_DAYS`), `schemas/user.ts` (`prefs.recurringLeadDays`); web `features/settings/behaviour-page.tsx`, `features/dates/use-viewer-date-context.ts`, `features/list/{model/rows.ts,controller.ts,upcoming.ts}`, `features/views/view-counts.tsx`; CLI `output/format.ts` (`DateContext.recurringLeadDays`); MCP `context.ts`, `format.ts`, `server.ts`, `skill.ts`

## Context
ADR 0068 held a recurring task in My tasks' Recurring section until its day. A task due tomorrow was therefore missing from its group (maintainer, 2026-11-30: "it has tomorrow set as date. but it does not show up under prio"), and only Next 7 days showed it. ADR 0068 had considered a per-task lead time and left it out.

## Decision
1. **One per-user pref, `prefs.recurringLeadDays`** (0–28, default **7**): a held recurring task is back in its group this many days before its day (start date, else due date). 0 is the old behaviour, on the day itself.
2. **Settings → Behaviour → Recurring tasks → "Back in their group"**: On the day, 1 day, 3 days, 1 week (default) or 2 weeks before. A value set through the API (`PATCH /me`) is shown as a choice of its own.
3. **One rule everywhere My tasks is shown.** `isUpcoming(task, { today, leadDays })` replaces `isUpcoming(task, today)`, so no caller can leave the lead time out: the web list, the My tasks badge (`viewCounts`), the TUI, `rooster ls` and MCP. Clients read it from `/me`; a server from before this ADR sends none, which means 0.
4. **"In Recurring until Mon"** names the day the task is back in its group (`returnDay`), not its own day. "Next: Mon · in Recurring" after a completion still names the next instance's date.
5. A held task goes back to its own group (its placement), as before: the one it was created in unless it was moved.

## Consequences
- With the default, a weekly task is never held: its next instance is due within the week. Monthly and yearly tasks wait until a week before.
- Existing users get 7 days on upgrade (prefs merge over `DEFAULT_PREFS`); tests that check the "on its day" rule set 0.

## Considered
- **A lead time per task:** more control, and a field on every task for what is a reading preference.
- **Leaving the default at 0:** keeps ADR 0068 unchanged, but tomorrow's task stays out of its group, which is what prompted this.

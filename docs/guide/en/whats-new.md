# What's new

What changed for you in each version of rooster, newest first. After an update, rooster offers this page once. You can open it at any time from Settings or the guide's page list. The notes for whoever runs rooster (upgrades, settings, security) are in the [changelog](../../../CHANGELOG.md).

## 1.15.3

_2026-12-14_

- **Emails sorted by organisation.** If you're in more than one organisation, notification emails now say which one a task is in, a collected email lists each organisation's notifications under its name, and the daily digest keeps each organisation's tasks together, all in your sidebar's order.

## 1.15.2

_2026-12-12_

- **Security updates.** rooster now runs on the latest Node.js security release. Nothing changes in how you use it.

## 1.15.1

_2026-12-05_

- **Adding a group from the list's ⋯ menu puts you in its name again,** and on iPhones a swipe past the last organisation no longer opens the organisation list.
- **Agents that sign in with a code get the access you choose.** When an agent such as Hermes doesn't say what it needs, the approval page now offers everything an app may do, starting at read only, so you tick the rest. Before, it could only get read access. In Connected apps, an agent that registered itself now says so instead of showing `127.0.0.1`, and AI agents show the **MCP** badge.

## 1.15.0

_2026-12-03_

- **Connect an AI agent without copying a key.** Settings → **AI agents** has a message to paste into your agent's chat. The agent then signs in itself: you approve it in your browser, or type the code it sends you. The page also has the setup for Claude Code, Codex, Claude Desktop and claude.ai, and Hermes. Agents that registered themselves are marked **Registered itself** when you approve them. See [AI agents](./cli-tui-mcp.md#the-quickest-way-settings--ai-agents).

## 1.14.1

_2026-12-02_

- **Deleting an unassigned task works again.** In the detail pane of a task that isn't yours (unassigned, or someone else's), Delete, Duplicate, the due date and tags did nothing. They work now, and Undo brings the task back.

## 1.14.0

_2026-12-01_

- **From a new task's name straight to its description.** Press **Alt+Enter** (⌥+Enter on a Mac) instead of Enter: the task is created and opens in the detail pane, ready for its description. A new row shows the key once you've typed a name. Tab+R does the same, and now also works while you're still typing the name. See [Add and edit tasks](./my-tasks.md#add-and-edit-tasks).

## 1.13.0

_2026-11-30_

- **Repeating tasks show up in their group a week ahead.** A repeating task used to wait under ↻ Recurring until its very day, so one due tomorrow was missing from its group. Now it's back in its group a week before its day. Choose how early (or on the day, as before) with **Back in their group** in Settings → Behaviour. See [The Recurring section](./dates-and-repeats.md#the-recurring-section).
- **Clearer names for screen readers and voice control.** Buttons and links now say what they show, for example "Send test to iOS" and "Allow again: Google".

## 1.12.0

_2026-11-30_

- **A smaller date picker, with Repeat easy to find.** The date picker no longer grows with Repeat and Reminders below the calendar. Two rows under the calendar show how the task repeats and when your next reminder is; each opens its own panel in the picker (**Alt+P** for Repeat, **Alt+R** for Reminders), and **‹** takes you back to the date. A repeat preset is saved as soon as you choose it. In the detail pane, the **Repeat** line and **Add reminder** open just that panel. See [Dates and repeating tasks](./dates-and-repeats.md#set-a-repeat).

## 1.11.4

_2026-11-18_

- **Messages at the bottom go away again.** "Completed … · Undo" and the other messages now disappear after a few seconds, as they should; after you had clicked one, they used to stay until you closed them. "New version available" still stays until you close it.

## 1.11.3

_2026-11-18_

- **Matching sidebar lines.** The line beside an organisation's views is now the same faint grey for every organisation.

## 1.11.2

_2026-11-18_

- **A view that can't load says so.** If a view's list can't be loaded, for example offline before you've opened it, rooster now says it couldn't load instead of saying the view is gone.
- **New pictures in this guide** for All organisations and views.
- **Emails show where the logo goes.** Gmail shows the logo at the top of rooster's emails a moment after the text; until then its place is lightly shaded instead of empty.

## 1.11.1

_2026-11-18_

- **A clearer sidebar with several organisations.** Each organisation now has a proper heading with its icon and an arrow to fold it, a thin line separates the sections, and the views under an organisation are indented along a line in its colour. With three organisations or more, only the one you're in starts open; fold or open any section yourself and it stays that way. All organisations folds too. See [Getting started](./getting-started.md).

## 1.11.0

_2026-11-17_

- **Views and projects.** Save a set of filters (tags, person, due date, status) as a view in the sidebar: private, or shared with everyone in the organisation. A view with one tag is a project: tasks you add get the tag and the person you typed them under, the header shows how many are open and done, and you archive it when the project is over. Create one with **+ New view**, or with **Save as view** from a filter or a palette search. See [Views and projects](./views-and-search.md#views-and-projects).
- **All organisations.** In more than one organisation? The top of the sidebar now has Today, Next 7 days and Overdue across all of them, with each task's organisation shown as a small chip. Tasks you add there go to your default organisation, or to another one if you type `^` and its name. In Settings → Behaviour you can choose the default organisation and open rooster on All organisations · Today. See [All organisations](./views-and-search.md#all-organisations).
- **Move a task to another organisation.** Created a task in the wrong organisation? Choose **Move to organisation…** in the task's menu, in the palette (Ctrl+K) or in the bar for selected tasks, then the organisation and the group. Subtasks, comments and attachments come along, and Undo moves it back. See [Move to another organisation](./my-tasks.md#move-to-another-organisation). The command line has `rooster mv --to-org`.

## 1.10.1

_2026-11-12_

- **Security updates.** Updated components with known security problems. Nothing changes in how rooster works.

## 1.10.0

_2026-11-11_

- **Repeating tasks wait for their day.** When you complete a repeating task, the next one no longer sits in your list all week: it waits under **↻ Recurring** at the end of My tasks and comes back to its group on its day. Today and Next 7 days show it as before.
- **Move a new task on your phone.** Type its name, then press and hold the name: the task is added and you can drag it where it belongs.
- **Know when an older rooster CLI signs in.** Approving a sign-in from an older version of the rooster command line now puts the same "was connected to your account" notice in your inbox (and email) as newer versions do.

## 1.9.0

_2026-11-02_

- **Drag a task while you're still typing it.** Once a new task has a name, grab its handle and drag it where it belongs; it's created as you drag.

## 1.8.2

_2026-11-02_

- **See what you type on your phone.** A new task's row now moves to the top of the list, so the keyboard never hides it.

## 1.8.1

_2026-10-23_

- **No more flickering date sheet on Android.** Tapping the calendar on a new task's row opens the date sheet once, and you can keep typing the task's name afterwards.
- **No more stray empty rows.** With the detail pane open, adding a task could leave an empty row in the list that you couldn't remove until you reloaded the page. That's fixed.

## 1.8.0

_2026-10-22_

- **Sign in on machines without a browser.** `rooster login` and AI agents set up with `rooster mcp setup --remote` show a code; type it on rooster's **Connect a device** page on any device. The page shows who is asking and from where, and your Inbox tells you when a device was connected.
- **MCP tokens for AI agents.** Create a token that works with MCP under Settings → Security → Connected apps → New token, and paste the setup line rooster shows into Claude Code or Codex.
- **New tasks open in the detail pane.** When the pane is open, a task you add shows there as soon as you press Enter, so you can write its description right away.
- **Clear a due date with one click.** An **×** next to the due date in the detail pane removes it.

## 1.7.2

_2026-10-19_

- **"Syncing…" really clears now.** If another rooster tab on the same phone or computer stops sending your changes, the app in front takes over after a short while.
- **Updates don't get stuck.** If your changes can't be sent, Reload still installs the update after a few seconds. Your changes stay on the device and are sent by the new version.

## 1.7.1

_2026-10-19_

- **No more endless "Syncing…".** On some phones, changes could stay on "Syncing…" without ever being saved, and were lost when the app was closed. They are now sent even when the browser's storage stops answering.

## 1.7.0

_2026-10-16_

- **Switch organisations with a swipe.** On a phone, swipe the organisation name at the top left to go to the next or previous organisation, or hold it and slide your finger to the one you want. You stay on the same view.
- **Open links on your phone.** Tap a link in a task's description to see where it goes, then tap the address to open it. You can also edit or remove the link from there.

## 1.6.2

_2026-10-13_

- **Tomorrow is blue.** A task due tomorrow has a blue date instead of an orange one, so only overdue tasks look red.
- **A slightly smaller layout on large screens.** On screens 1600 pixels wide or more, everything is now the same size as on screens from 1440 pixels, a step smaller than before. If you had zoomed your browser out to make rooster smaller, you can set it back to 100 %.

## 1.6.1

_2026-10-12_

- **Picking a date in the list stays in the list.** Choosing a day in a task's date picker sets the date without opening the task's details.
- **A larger logo in emails.**

## 1.6.0

_2026-10-12_

- **Search the guide.** Type in the field above the guide's page list to find every section about something, with the words highlighted. Accents don't matter, and it works offline too. The command palette (Ctrl+K, or **Search** on a phone) shows the best matches from the guide under **Help**, after your tasks.
- **The guide's header says Help**, and the page list beside it shows which page you're on.
- **The terminal app (TUI) is easier to find in the guide.** Its page shows a picture of it and lists all of its keys.
- **Tags no longer run into the icons on a row.** When a row is too narrow for all of its tags, for example with the details open beside the list, the tags that don't fit are left out instead of overlapping the icons next to them. The details always show every tag.
- **Emails show rooster's logo** in their header, the same as in the app.
- **Admins can send a test email** from Admin → System, to check that rooster's email works.
- **A lighter tab icon.** rooster's icon in the browser tab has a thinner line, closer to the logo in the app.

## 1.5.3

_2026-10-12_

- **What's new:** this page. After an update, rooster offers it once in a message at the bottom of the screen, and Settings links to it at any time.
- **On a phone, a new task's row shows its calendar.** Tap it to give the task a date while you type its name, just like the **Date** button above the keyboard. The date shows on the row at once, and this also works for a new subtask.
- **Screenshots in this guide show at their real size.** Phone screens are no longer blown up to the full width, and on wide screens two phone pictures sit side by side.

## 1.5.2

_2026-10-11_

- **Give a new task a date while you type its name:** click the calendar on the right of the row, or press **Tab+D**. The name stays open, and Enter creates the task with that date.
- **Pages open at their top.** Settings sections, Admin and guide pages no longer start where the previous page was scrolled to. Back and Forward still return you to where you were.
- **The settings menu stays in place** while a section scrolls, and no longer shifts sideways between sections.
- **On phones and tablets,** rows without a date show a faint calendar where the date goes, and tags show their remove button, since there is no hover to reveal them.
- **Pull to refresh** on a phone shows its spinner for at least half a second, so you can see that it ran.

## 1.5.1

_2026-10-11_

- The Android app icon shows the rooster larger and centred, and the logo is a bit bigger in the sidebar and on phones.

## 1.5.0

_2026-10-10_

- **This guide**, in English and Swedish, at Help (G then H). It works offline too.
- **The list's ⋯ menu:** add a group, show completed tasks, collapse or expand all groups, export, and print just the list (Ctrl/⌘+P).
- **Settings → Behaviour:** turn off date recognition in task names, and choose how long completed tasks stay in the list.
- **Settings → Data** shows how much attachment storage you use.
- **Removed sign-ins stay removed:** a sign-in method you unlink in Settings → Security can't sign you in again until you allow it there.
- **Apps and tokens no longer see your colleagues' email addresses.** Assigning by name still works.
- **Faster with long lists:** the list stays quick with 2,000 tasks.
- **Accessibility:** screen readers get full names for rows and groups, and focus and touch targets are easier to see and hit.

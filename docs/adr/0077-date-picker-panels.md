# ADR 0077: Repeat and Reminders as panels of the date picker

- Status: accepted
- Date: 2026-11-30
- Amends: 02 §7 (date popover items 4–5, commit rules), 02 §9.2 (the pane's Repeat and Reminders lines), 03 §3.4
- Code: `features/dates/date-popover.tsx` (`DatePanel` pages, `SummaryRow`, `PanelHeader`), `repeat-section.tsx`, `reminder-section.tsx`, `quick-dates.ts` (`repeatChord`), `keymap.ts` (`dateRepeat`)

## Context
The P10 picker stacked everything in one 320 px column: the date input, five quick chips, the calendar, the Time / Start date footer, then "↻ Repeat" and "🔔 Reminder" as ghost buttons on a row of their own, which expanded the Repeat presets (and the whole Custom… editor) and the Reminders section below the calendar. With both open the popover was about 1,000 px tall and scrolled inside itself; the repeat entry sat under the fold, so it was not obvious that a repeat is set in the date picker at all (maintainer, 2026-11-30). The phone sheet already listed Repeat and Reminders as rows of their own.

A repeat is tied to the date: its presets come from the due date ("Weekly on Wednesday"), a repeat without a date sets the first occurrence, and the date and the rule are saved as one change with one undo step. So the repeat cannot simply move to an unrelated dialog.

## Decision
1. **The date page** keeps the input, the chips, the calendar and the "+ Time" / "+ Start date" footer. Below it, two always-visible **summary rows** replace the ghost buttons and the stacked sections: "↻ Repeat" with the rule ("Weekly on Wednesday") and "🔔 Reminders" with the next pending reminder ("Tomorrow 15:00"), each with its key hint and a chevron. A row with nothing set shows no value.
2. **Panels:** a summary row (or **Alt+P** for Repeat, **Alt+R** for Reminders) swaps the date page for that panel at the same width, with a header holding "‹" (back to the date page), the panel's name and, on Repeat, "Stop repeating". The same chord, or "‹", goes back. Focus moves to the panel's first control, and back to the summary row on return. The date page stays mounted while hidden, so its draft (time, start date, typed text) survives. Esc still closes the whole picker without saving (02 §7).
3. **On their own:** the detail pane's Repeat line and "Add reminder" open the panel alone, anchored to the button, without the date page or "‹". The phone date sheet's Repeat and Reminders rows do the same inside the sheet.
4. **Repeat panel:** the presets are a single-choice menu with a check on the current one; arrow keys move, Enter or a click chooses. **Choosing a preset saves at once** (with any date draft, in one change) and closes the picker; without a date it also sets the first occurrence. "Custom…" opens the editor, whose changes are a draft saved by **Done**, or by a click outside as before. "Stop repeating" saves at once and closes.
5. **Reminders panel:** unchanged; adding or removing a reminder keeps the picker open.
6. The reminder summary is `task.nextReminderAt`; a task with only paused reminders (no due date) shows no value rather than claiming none.

## Consequences
- The popover is as tall as the date page on every opening; the longest panel (Custom…) is shorter than the old stacked picker.
- Setting a date and a repeat from the row takes the date first (a day pick closes) and then the repeat, or the repeat alone (it picks the first date), or a title phrase (`every mon`). A Custom… draft is the exception: going back from the Repeat panel and picking a day saves both together. A date drafted under Time or Start date goes with a preset.
- In a short window the date page scrolls; the footer and the summary rows are pinned to the bottom of the popover, so the panels are always in reach (e2e: "in a short window the Repeat and Reminders rows stay in view").
- `DatePanelProps.showReminders` is gone; callers pass `nextReminderAt`.
- Alt+P is new in the picker scope; the keyboard page is regenerated.

## Considered
- **Tabs (Date · Repeat · Reminders)** at the top: discoverable, but a row more on every opening and the date input no longer first.
- **A side flyout** next to the popover: both visible at once, but 640 px does not fit tablets or a narrow pane.
- **A separate Repeat dialog only**, with no link from the date picker: the list row has only the date cell, so Repeat would need a new row shortcut and would be harder to find.
- **Radios that save on change** (the old control): arrow keys change a radio group's value, so moving through the presets would have saved the first one reached.

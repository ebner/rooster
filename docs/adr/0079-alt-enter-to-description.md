# ADR 0079: Alt+Enter goes from a title to its description

- Status: accepted
- Date: 2026-12-01
- Amends: ADR 0064, 02 §3.2, §3.4 and §6 (List: both modes)
- Code: `apps/web/src/keymap.ts` (`focusDescription`), `features/list/my-list-view.tsx` (`openPane`, the `created` effect), `features/list/title-input.tsx` (autocomplete), `features/pane/pane-title.tsx`, `state/pane-store.ts` and `features/pane/detail-pane.tsx` (focus requests per task)

## Context
Adding a task with a description took a detour. Enter creates the task and opens a new row below it. With the pane open, the pane switches to the new task (ADR 0064), but the caret stays in the new row. With the pane closed, the user had to go back up to the task and open it. Tab+R was meant to be the direct path, but pressed while a new task's title was still being typed it didn't work: the title was committed, but the row still read as a draft at that moment. The pane then stayed closed, or the caret went to the description of the task the pane showed before.

Opening the pane on the first keystroke of a title was considered and rejected. Most new tasks have no description, the pane would change while the user types quickly through a list, and the task doesn't exist until its title is committed (ADR 0064, Considered).

## Decisions
1. **Alt+Enter is a second key for "Edit the description"** (`focusDescription`, next to Tab+R), in the `list` scope. In a list title it commits the title and opens the pane on the task with the caret in the description. For a new row, the task is created and no new row is added below it. From Navigate it acts on the selected task, as Tab+R does. On a Mac it is ⌥+Enter.
2. **The pane opens after the next render.** `openPane` recognises the draft it has just committed (`created` in the list store; the task keeps the draft's id) and ends its edit as a blur would. Otherwise the task row's own input would take focus back. It leaves the opening to the `created` effect, which runs once the list's rows include the task. This fixes Tab+R while a title is typed too.
3. **Only a task this list shows takes the pane.** A task created for someone else (`@name`) or one that doesn't match a view leaves the list, although the list's state holds it for a moment. The pane then stays as it was, for Enter as well (ADR 0064 §1 said so, but the check read the state, not the rows).
4. **A focus request names its task.** A pane that still shows another task leaves the request waiting until it has switched; before, the previous task's description took the caret, and lost it again when the pane switched.
5. **An open autocomplete (`#tag`, `@person`, `^org`) is accepted first**, as Enter does, and Alt+Enter goes on to the description in the same keystroke. Tab+R doesn't: Tab accepts the suggestion and starts no chord. With the paste chip shown (several lines pasted), Alt+Enter is Enter: it creates one task per line.
6. **In the pane's title, Alt+Enter saves it and moves to the description.** Enter still only saves.
7. **A hint on new rows.** On desktop, a new row in a list with a pane shows a muted "⌥↵ Add description" (Alt+Enter on Windows and Linux) at the end of its title once the title has text. The key comes from the keymap. It is hidden while an autocomplete, the colon chip or the paste chip is shown, on existing tasks (Enter there opens no new row), in the pane's subtask list, and on touch screens. It is static text, never announced as it appears.

## Considered
- **Shift+Tab:** it moves focus backwards. Repurposing it in a text field breaks the reverse tab order keyboard and screen-reader users rely on (02 §6: a released Tab keeps its native behaviour), it points the wrong way, and it is the natural outdent key.
- **Ctrl/⌘+Enter:** it already completes the task.
- **Opening the pane as the title is typed:** see Context.
- **Hiding the hint once the key has been used:** the hint is small and muted; remembering it per user is more state than it is worth.

## Consequences
- The cheat sheet and `keyboard.md` list both keys. Tooltips keep showing Tab+R, the first key.
- Phones are unchanged: there is no Alt key, and the sheet opens with a tap.
- Tab+Enter while a new title is typed still creates the task and a new row (the title input takes Enter first); only Alt+Enter and Tab+R open the pane from there.
- Some Linux window managers and terminals take Alt+Enter for themselves; Tab+R is the fallback.

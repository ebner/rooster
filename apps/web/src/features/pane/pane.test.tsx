import { todayIn } from '@rooster/core/dates';
import type { ListOp } from '@rooster/core/reducers';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useMemo, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ListTransportContext } from '../../data/list';
import { createFixtureTransport, type FixtureOptions } from '../../data/pipeline/fixture-transport';
import { queryKeys } from '../../data/query-keys';
import { useListStore } from '../../state/list-store';
import { usePaneStore } from '../../state/pane-store';
import { useUndoStore } from '../../state/undo-store';
import { clearToasts, ToastRegion } from '../../ui/toast';
import { useKeymap } from '../../use-keymap';
import { MyListView } from '../list/my-list-view';
import { fixtureMe } from '../shell/fixtures';
import { DetailPane } from './detail-pane';
import { SplitView } from './split-view';
import { createPaneControls, focusListCursor } from './tasks-screen';

const userId = fixtureMe.user.id;
const orgId = '01900000-0000-7000-8000-0000000000aa';

function KeymapRoot() {
  useKeymap();
  return null;
}

interface Nav {
  href: string;
  replace: boolean;
}

/** TasksScreen without the router: the URL is a recorded list of navigations. */
function Harness({
  navs,
  shared = false,
  initialTask = null,
}: {
  navs: Nav[];
  shared?: boolean;
  initialTask?: string | null;
}) {
  const [taskId, setTaskId] = useState<string | null>(initialTask);
  const ref = useRef<string | null>(null);
  ref.current = taskId;
  const pane = useMemo(
    () =>
      createPaneControls({
        current: () => ref.current,
        setCurrent: (id) => {
          ref.current = id;
          setTaskId(id);
        },
        go: (href, replace) => navs.push({ href, replace }),
        orgSlug: 'personal',
        focusList: focusListCursor,
      }),
    [navs],
  );
  return (
    <SplitView
      label="Task details"
      list={
        <MyListView orgId={orgId} userId={userId} label="My tasks" pane={pane} shared={shared} />
      }
      pane={
        taskId ? (
          <DetailPane
            orgId={orgId}
            orgSlug="personal"
            userId={userId}
            taskId={taskId}
            pane={pane}
            fullScreen={false}
            onFocusList={focusListCursor}
          />
        ) : null
      }
    />
  );
}

async function setup(
  options: Partial<FixtureOptions> = {},
  open?: (transport: ReturnType<typeof createFixtureTransport>) => string,
) {
  const transport = createFixtureTransport({
    userId,
    tasks: { 1: ['Alpha', 'Beta'] },
    ...options,
  });
  const sent: ListOp[] = [];
  const send = transport.send;
  transport.send = (op, org) => {
    sent.push(op);
    return send(op, org);
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(queryKeys.me, fixtureMe);
  queryClient.setQueryData(queryKeys.orgMembers(orgId), options.members ?? []);
  const navs: Nav[] = [];
  render(
    <QueryClientProvider client={queryClient}>
      <ListTransportContext.Provider value={transport}>
        <KeymapRoot />
        <Harness
          navs={navs}
          shared={options.members !== undefined}
          initialTask={open ? open(transport) : null}
        />
        <ToastRegion />
      </ListTransportContext.Provider>
    </QueryClientProvider>,
  );
  await screen.findByRole('treegrid', { name: 'My tasks' });
  return { transport, sent, navs };
}

const list = () => screen.getByRole('treegrid', { name: 'My tasks' });
const rowOf = (title: string) =>
  within(list())
    .getAllByTestId('task-row')
    .find((r) => r.querySelector('[data-focus-target]')?.textContent === title) as HTMLElement;
const titleOf = (title: string) => rowOf(title).querySelector('[data-focus-target]') as HTMLElement;
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });

function activeInput(): HTMLInputElement {
  const el = document.activeElement;
  if (!(el instanceof HTMLInputElement)) throw new Error('no input focused');
  return el;
}

function type(text: string) {
  const input = activeInput();
  input.value = text;
  input.setSelectionRange(text.length, text.length);
  fireEvent.input(input);
}

beforeEach(() => {
  useListStore.getState().reset();
  useUndoStore.getState().clear();
  usePaneStore.setState({ fullScreen: false, focus: null });
});

afterEach(() => clearToasts());

describe('detail pane (02 §9)', () => {
  test('a row body click opens the pane with focus kept in the list; ↓ follows with replace', async () => {
    const { transport, navs } = await setup();
    const alpha = Object.values(transport.state(orgId).tasks).find((t) => t.title === 'Alpha');
    fireEvent.click(rowOf('Alpha'));
    const title = await screen.findByTestId('pane-title');
    expect(title).toHaveProperty('value', 'Alpha');
    expect(navs).toEqual([{ href: `/o/personal/t/${alpha?.id}`, replace: false }]);
    await waitFor(() => expect(document.activeElement).toBe(titleOf('Alpha')));
    press('ArrowDown');
    await waitFor(() => expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Beta'));
    expect(navs.at(-1)?.replace).toBe(true);
  });

  test('O focuses the pane title; Esc returns focus to the row; Esc again closes', async () => {
    const { navs } = await setup();
    fireEvent.click(rowOf('Beta'));
    await screen.findByTestId('pane-title');
    await waitFor(() => expect(document.activeElement).toBe(titleOf('Beta')));
    press('o');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('pane-title')));
    press('Escape');
    await waitFor(() => expect(document.activeElement).toBe(titleOf('Beta')));
    expect(screen.getByTestId('detail-pane')).toBeTruthy();
    press('Escape');
    await waitFor(() => expect(screen.queryByTestId('detail-pane')).toBeNull());
    expect(navs.at(-1)).toEqual({ href: '/o/personal/my', replace: true });
  });

  test('the pane title commits on Enter through the pipeline, with undo', async () => {
    const { sent } = await setup();
    fireEvent.click(rowOf('Alpha'));
    const title = (await screen.findByTestId('pane-title')) as HTMLTextAreaElement;
    title.focus();
    fireEvent.change(title, { target: { value: 'Alpha  renamed ' } });
    fireEvent.keyDown(title, { key: 'Enter' });
    await waitFor(() => expect(titleOf('Alpha renamed')).toBeTruthy());
    await waitFor(() => expect(sent.map((op) => op.kind)).toContain('task.patch'));
    expect(sent.find((op) => op.kind === 'task.patch')?.payload).toEqual({
      title: 'Alpha renamed',
    });
    expect(useUndoStore.getState().undo.at(-1)?.label).toBe('Task edited');
  });

  test('Enter in a pane subtask creates a sibling under the pane task', async () => {
    const { sent, transport } = await setup({
      tasks: { 1: [{ title: 'Parent', subtasks: ['First', 'Second'] }] },
    });
    const parent = Object.values(transport.state(orgId).tasks).find((t) => t.title === 'Parent');
    fireEvent.click(rowOf('Parent'));
    const subtasks = await screen.findByRole('treegrid', { name: 'Subtasks' });
    const first = within(subtasks).getByText('First');
    fireEvent.click(first);
    press('Enter');
    type('Between');
    press('Enter');
    press('Escape');
    await waitFor(() =>
      expect(
        within(subtasks)
          .getAllByTestId('task-row')
          .map((r) => r.textContent),
      ).toEqual(['First', 'Between', 'Second']),
    );
    const create = sent.find((op) => op.kind === 'task.create');
    expect(create?.payload).toMatchObject({ title: 'Between', parentId: parent?.id });
    await waitFor(() => expect(screen.getByTestId('pane-subtask-count').textContent).toBe('0/3'));
  });
});

describe('the pane on a task outside this list (an unassigned task)', () => {
  const loose = (transport: ReturnType<typeof createFixtureTransport>) =>
    Object.values(transport.state(orgId).tasks).find((t) => t.title === 'Loose')?.id as string;
  const pressInPane = (key: string) => {
    const title = screen.getByTestId('pane-title');
    fireEvent.keyDown(title, { key: 'Tab' });
    fireEvent.keyDown(title, { key });
    fireEvent.keyUp(title, { key: 'Tab' });
  };

  test('Delete sends the delete, says so and can be undone', async () => {
    const { sent, transport } = await setup(
      { tasks: { 1: ['Alpha', { title: 'Loose', assignee: null }] } },
      loose,
    );
    const id = loose(transport);
    await waitFor(() => expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Loose'));
    expect(within(list()).queryByText('Loose')).toBeNull();
    pressInPane('Delete');
    await waitFor(() =>
      expect(sent.some((op) => op.kind === 'task.delete' && op.entityId === id)).toBe(true),
    );
    expect(await screen.findByText('Task deleted')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(sent.some((op) => op.kind === 'task.restore' && op.entityId === id)).toBe(true),
    );
  });
});

describe('the pane on a task outside this list: date and duplicate', () => {
  const loose = (transport: ReturnType<typeof createFixtureTransport>) =>
    Object.values(transport.state(orgId).tasks).find((t) => t.title === 'Loose')?.id as string;

  test('the X clears its date, and the pane shows it', async () => {
    const today = todayIn(fixtureMe.user.timezone, Date.now());
    const { sent, transport } = await setup(
      {
        timezone: fixtureMe.user.timezone,
        tasks: { 1: ['Alpha', { title: 'Loose', assignee: null, dueDate: today }] },
      },
      loose,
    );
    const id = loose(transport);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove due date' }));
    await waitFor(() =>
      expect(
        sent.find((op) => op.kind === 'task.patch' && op.entityId === id)?.payload,
      ).toMatchObject({ dueDate: null }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Remove due date' })).toBeNull(),
    );
  });

  test('Ctrl+D duplicates it', async () => {
    const { sent, transport } = await setup(
      { tasks: { 1: ['Alpha', { title: 'Loose', assignee: null }] } },
      loose,
    );
    const id = loose(transport);
    const title = await screen.findByTestId('pane-title');
    await waitFor(() => expect(title).toHaveProperty('value', 'Loose'));
    fireEvent.keyDown(title, { key: 'd', ctrlKey: true });
    await waitFor(() =>
      expect(sent.some((op) => op.kind === 'task.duplicate' && op.entityId === id)).toBe(true),
    );
  });
});

describe('the pane and new tasks (ADR 0064)', () => {
  test('a task created while the pane is open takes the pane; Tab+R writes its description', async () => {
    const { sent } = await setup();
    fireEvent.click(rowOf('Alpha'));
    await waitFor(() => expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Alpha'));
    await waitFor(() => expect(document.activeElement).toBe(titleOf('Alpha')));
    press('Enter');
    press('Enter');
    type('Gamma');
    press('Enter');
    await waitFor(() => expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Gamma'));
    const create = sent.find((op) => op.kind === 'task.create');
    expect(create?.payload).toMatchObject({ title: 'Gamma' });
    // The caret waits in the next, empty row; Tab+R still reaches the new task's description.
    const draft = activeInput();
    fireEvent.keyDown(draft, { key: 'Tab' });
    fireEvent.keyDown(draft, { key: 'r' });
    fireEvent.keyUp(draft, { key: 'Tab' });
    await waitFor(() =>
      expect(screen.getByTestId('description-field').contains(document.activeElement)).toBe(true),
    );
    expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Gamma');
  });

  test('Esc after typing a new title also moves the pane to the new task', async () => {
    await setup();
    fireEvent.click(rowOf('Beta'));
    await waitFor(() => expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Beta'));
    await waitFor(() => expect(document.activeElement).toBe(titleOf('Beta')));
    press('Enter');
    press('Enter');
    type('Delta');
    press('Escape');
    await waitFor(() => expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Delta'));
  });

  const inDescription = () =>
    screen.getByTestId('description-field').contains(document.activeElement);

  test('Alt+Enter while a new title is typed creates the task and opens its description (ADR 0079)', async () => {
    const { sent } = await setup();
    titleOf('Alpha').focus();
    press('Enter');
    press('Enter');
    type('Gamma #work');
    expect(screen.queryByTestId('pane-title')).toBeNull();
    press('Enter', { altKey: true });
    await waitFor(() => expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Gamma'));
    await waitFor(() => expect(inDescription()).toBe(true));
    expect(sent.filter((op) => op.kind === 'task.create')).toHaveLength(1);
    expect(sent.find((op) => op.kind === 'task.create')?.payload).toMatchObject({
      title: 'Gamma',
    });
    // No new row below it: Alt+Enter is not Enter.
    expect(within(list()).queryByRole('textbox')).toBeNull();
  });

  test('Tab+R while a new title is typed creates the task and opens its description', async () => {
    const { sent } = await setup();
    titleOf('Beta').focus();
    press('Enter');
    press('Enter');
    type('Delta');
    const draft = activeInput();
    fireEvent.keyDown(draft, { key: 'Tab' });
    fireEvent.keyDown(draft, { key: 'r' });
    fireEvent.keyUp(draft, { key: 'Tab' });
    await waitFor(() => expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Delta'));
    await waitFor(() => expect(inDescription()).toBe(true));
    expect(sent.filter((op) => op.kind === 'task.create')).toHaveLength(1);
  });

  test('Alt+Enter with the pane open moves it from the shown task to the new one', async () => {
    await setup();
    fireEvent.click(rowOf('Alpha'));
    await waitFor(() => expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Alpha'));
    await waitFor(() => expect(document.activeElement).toBe(titleOf('Alpha')));
    press('Enter');
    press('Enter');
    type('Epsilon');
    press('Enter', { altKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Epsilon'),
    );
    await waitFor(() => expect(inDescription()).toBe(true));
  });

  const anna = '01900000-0000-7000-8000-0000000000b1';
  const members = [
    { userId, name: 'Jannik Lunde', email: 'jannik@example.com', image: null, role: 'owner' },
    {
      userId: anna,
      name: 'Anna Lindqvist',
      email: 'anna@example.com',
      image: null,
      role: 'member',
    },
  ] as const;

  test('Enter on a new task for someone else leaves the pane on the task it showed (ADR 0064)', async () => {
    const { sent } = await setup({ members: [...members] });
    fireEvent.click(rowOf('Alpha'));
    await waitFor(() => expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Alpha'));
    await waitFor(() => expect(document.activeElement).toBe(titleOf('Alpha')));
    press('Enter');
    press('Enter');
    type('Call the bank @An');
    await screen.findByTestId('member-suggest');
    press('Enter');
    press('Enter');
    await waitFor(() =>
      expect(sent.find((op) => op.kind === 'task.create')?.payload).toMatchObject({
        assigneeId: anna,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Alpha');
  });

  test('Alt+Enter on a new task for someone else leaves the pane on the task it showed', async () => {
    const { sent } = await setup({ members: [...members] });
    fireEvent.click(rowOf('Alpha'));
    await waitFor(() => expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Alpha'));
    await waitFor(() => expect(document.activeElement).toBe(titleOf('Alpha')));
    press('Enter');
    press('Enter');
    // An open suggestion is taken first (ADR 0079 §3), then the task is created for Anna.
    type('Call the bank @An');
    await screen.findByTestId('member-suggest');
    press('Enter', { altKey: true });
    await waitFor(() =>
      expect(sent.find((op) => op.kind === 'task.create')?.payload).toMatchObject({
        assigneeId: anna,
      }),
    );
    // The new task left this list: Alpha's description must not take the caret.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.getByTestId('pane-title')).toHaveProperty('value', 'Alpha');
    expect(inDescription()).toBe(false);
  });

  test('a new row shows the Alt+Enter hint once its title has text, not while a suggestion is open', async () => {
    await setup({ members: [...members] });
    titleOf('Alpha').focus();
    press('Enter');
    press('Enter');
    expect(screen.queryByTestId('description-hint')).toBeNull();
    type('Call the bank');
    const hint = await screen.findByTestId('description-hint');
    expect(hint.textContent).toContain('Add description');
    type('Call the bank @An');
    await screen.findByTestId('member-suggest');
    expect(screen.queryByTestId('description-hint')).toBeNull();
    press('Escape');
    type('Call the bank');
    await screen.findByTestId('description-hint');
    // An existing task's title has no hint: Enter there opens no new row to skip.
    press('ArrowUp');
    await waitFor(() => expect(activeInput().value).toBe('Alpha'));
    expect(screen.queryByTestId('description-hint')).toBeNull();
  });

  test('Alt+Enter in the pane title saves it and moves to the description', async () => {
    const { sent } = await setup();
    fireEvent.click(rowOf('Alpha'));
    const title = (await screen.findByTestId('pane-title')) as HTMLTextAreaElement;
    title.focus();
    fireEvent.input(title, { target: { value: 'Alpha renamed' } });
    press('Enter', { altKey: true });
    await waitFor(() => expect(inDescription()).toBe(true));
    await waitFor(() =>
      expect(sent.find((op) => op.kind === 'task.patch')?.payload).toMatchObject({
        title: 'Alpha renamed',
      }),
    );
  });

  test('the X next to the due date clears it like "No date"', async () => {
    const today = todayIn(fixtureMe.user.timezone, Date.now());
    const { sent } = await setup({
      timezone: fixtureMe.user.timezone,
      tasks: { 1: [{ title: 'Dated', dueDate: today }] },
    });
    fireEvent.click(rowOf('Dated'));
    await screen.findByTestId('pane-title');
    fireEvent.click(screen.getByRole('button', { name: 'Remove due date' }));
    await waitFor(() => expect(sent.some((op) => op.kind === 'task.patch')).toBe(true));
    expect(sent.find((op) => op.kind === 'task.patch')?.payload).toMatchObject({
      dueDate: null,
      dueTime: null,
      startDate: null,
    });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Remove due date' })).toBeNull(),
    );
    expect(useUndoStore.getState().undo.length).toBeGreaterThan(0);
  });
});

describe('subtasks in the list (02 §3.1)', () => {
  test('Enter in an expanded subtask creates a sibling subtask, and → / ← walk the tree', async () => {
    const { sent, transport } = await setup({
      tasks: { 1: [{ title: 'Parent', expanded: true, subtasks: ['One', 'Two'] }, 'After'] },
    });
    const parent = Object.values(transport.state(orgId).tasks).find((t) => t.title === 'Parent');
    const one = Object.values(transport.state(orgId).tasks).find((t) => t.title === 'One');
    expect(rowOf('One').getAttribute('aria-level')).toBe('3');
    fireEvent.click(titleOf('One'));
    press('Enter');
    type('Sibling');
    press('Enter');
    press('Escape');
    await waitFor(() => expect(rowOf('Sibling').getAttribute('aria-level')).toBe('3'));
    expect(sent.find((op) => op.kind === 'task.create')?.payload).toMatchObject({
      parentId: parent?.id,
      afterId: one?.id,
    });
    act(() => useListStore.getState().select(parent?.id as string));
    press('ArrowLeft');
    await waitFor(() => expect(rowOf('Parent').getAttribute('aria-expanded')).toBe('false'));
    expect(sent.at(-1)).toMatchObject({ kind: 'task.expanded', payload: { expanded: false } });
    press('ArrowRight');
    await waitFor(() => expect(rowOf('Parent').getAttribute('aria-expanded')).toBe('true'));
    press('ArrowRight');
    await waitFor(() => expect(useListStore.getState().cursor).toBe(one?.id));
  });
});

describe('#tag tokens (02 §3.4)', () => {
  test('autocomplete completes a known tag; committing tags the task and creates new names', async () => {
    const { sent, transport } = await setup({ tags: [{ name: 'urgent' }] });
    const urgent = transport.tags(orgId)[0];
    fireEvent.click(screen.getAllByRole('button', { name: 'Add task' })[0] as HTMLElement);
    type('Fix login #ur');
    const options = await screen.findByRole('listbox', { name: 'Tag suggestions' });
    expect(within(options).getAllByRole('option')[0]?.textContent).toBe('urgent');
    press('Enter');
    expect(activeInput().value).toBe('Fix login #urgent ');
    type('Fix login #urgent #brandnew');
    // The suggestion for an unknown name is "Create …"; Escape dismisses it.
    press('Escape');
    press('Enter');
    press('Escape');
    await waitFor(() => expect(sent.some((op) => op.kind === 'task.create')).toBe(true));
    const create = sent.find((op) => op.kind === 'task.create');
    expect(create?.payload).toMatchObject({
      title: 'Fix login',
      tagIds: [urgent?.id],
      tagNames: ['brandnew'],
    });
    await waitFor(() =>
      expect(rowOf('Fix login').querySelector('[data-tag-chips]')?.textContent).toContain(
        'brandnew',
      ),
    );
  });
});

describe('P10: repeat, reminders and the recurring delete in the pane', () => {
  const today = () => todayIn(fixtureMe.user.timezone, Date.now());

  test('the Repeat row and the Reminders line under the due date', async () => {
    const { sent } = await setup({
      timezone: fixtureMe.user.timezone,
      tasks: {
        1: [
          { title: 'Weekly', dueDate: today(), recurrence: 'FREQ=DAILY', reminders: [60] },
          'Plain',
        ],
      },
    });
    fireEvent.click(rowOf('Weekly'));
    await screen.findByTestId('pane-title');
    expect(screen.getByTestId('pane-repeat').textContent).toBe('Daily');
    const reminders = screen.getByTestId('pane-reminders');
    const chip = await within(reminders).findByTestId('reminder-chip');
    expect(chip.textContent).toContain('1 h before');
    fireEvent.click(within(chip).getByRole('button', { name: /^Remove reminder/ }));
    await waitFor(() => expect(sent.some((op) => op.kind === 'reminder.delete')).toBe(true));
    await waitFor(() => expect(within(reminders).queryByTestId('reminder-chip')).toBeNull());

    fireEvent.click(within(reminders).getByRole('button', { name: 'Add reminder' }));
    const section = await screen.findByTestId('reminder-section');
    fireEvent.click(within(section).getByRole('button', { name: '15 min before' }));
    await waitFor(() => expect(sent.some((op) => op.kind === 'reminder.create')).toBe(true));
    await waitFor(() => expect(within(reminders).getByTestId('reminder-chip')).toBeTruthy());
    // Adding keeps the picker open (02 §7); Esc closes it.
    fireEvent.keyDown(within(section).getAllByRole('button')[0] as HTMLElement, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('reminder-section')).toBeNull());

    fireEvent.click(rowOf('Plain'));
    await waitFor(() =>
      expect(screen.getByTestId('pane-repeat').textContent).toBe('Doesn’t repeat'),
    );
  });

  test('Tab+Delete on a repeating task asks first; "this task" skips it', async () => {
    const { sent } = await setup({
      tasks: { 1: [{ title: 'Standup', dueDate: today(), recurrence: 'FREQ=DAILY' }] },
    });
    fireEvent.click(rowOf('Standup'));
    await screen.findByTestId('pane-title');
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Delete/ }));
    const prompt = await screen.findByTestId('recurring-delete');
    fireEvent.click(within(prompt).getByTestId('recurring-delete-this'));
    await waitFor(() => expect(sent.some((op) => op.kind === 'task.skip')).toBe(true));
    expect(sent.some((op) => op.kind === 'task.delete')).toBe(false);
  });

  test('FR-REC-4 Tab+Delete on a repeating subtask in the pane asks first; Esc cancels', async () => {
    const { sent } = await setup({
      tasks: {
        1: [
          {
            title: 'Parent',
            subtasks: [{ title: 'Water', dueDate: today(), recurrence: 'FREQ=DAILY' }],
          },
        ],
      },
    });
    fireEvent.click(rowOf('Parent'));
    const subtasks = await screen.findByRole('treegrid', { name: 'Subtasks' });
    const tabDelete = () => {
      fireEvent.click(within(subtasks).getByText('Water'));
      const input = activeInput();
      fireEvent.keyDown(input, { key: 'Tab' });
      fireEvent.keyDown(input, { key: 'Delete' });
      fireEvent.keyUp(input, { key: 'Tab' });
    };
    tabDelete();
    let prompt = await screen.findByTestId('recurring-delete');
    expect(within(prompt).getByTestId('recurring-delete-this')).toBe(document.activeElement);
    press('Escape');
    await waitFor(() => expect(screen.queryByTestId('recurring-delete')).toBeNull());
    expect(sent.some((op) => op.kind === 'task.delete' || op.kind === 'task.skip')).toBe(false);

    tabDelete();
    prompt = await screen.findByTestId('recurring-delete');
    fireEvent.click(within(prompt).getByTestId('recurring-delete-this'));
    await waitFor(() => expect(sent.some((op) => op.kind === 'task.skip')).toBe(true));
    expect(sent.some((op) => op.kind === 'task.delete')).toBe(false);
  });
});

import { inboxOf } from '@rooster/core/reducers';
import type { Task } from '@rooster/core/schemas';
import { type SmartView, selectView } from '@rooster/core/views';
import { useQueryClient } from '@tanstack/react-query';
import { Keyboard, X } from 'lucide-react';
import {
  memo,
  type ReactElement,
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useOrgLists } from '../../data/all-views';
import { everyoneKey, useEveryone, useEveryoneStatus } from '../../data/everyone';
import { myListKey, useListPipeline, useMyList, useMyListStatus } from '../../data/list';
import { useMe } from '../../data/me';
import { useOrgMembers } from '../../data/orgs';
import { syncEngine } from '../../data/sync/engine';
import { useTags } from '../../data/tags';
import type { Org, OrgMember } from '../../data/types';
import { cn } from '../../lib/cn';
import { preloadWhenIdle } from '../../lib/lazy';
import {
  type Draft,
  persistShowCompleted,
  selectedIds,
  useListStore,
} from '../../state/list-store';
import type { PaneFocusTarget } from '../../state/pane-store';
import { useSyncStore } from '../../state/sync-store';
import { setTags, useTagsStore } from '../../state/tags-store';
import { iconStrokeWidth } from '../../ui/button';
import { IconButton } from '../../ui/icon-button';
import { Kbd } from '../../ui/kbd';
import { SkeletonRows } from '../../ui/skeleton';
import { toast } from '../../ui/toast';
import { useIsMobile } from '../../ui/use-media';
import {
  eventZone,
  type ShortcutHandler,
  type ShortcutHandlers,
  useKeymapHandlers,
} from '../../use-keymap';
import { useViewerDateContext } from '../dates';
import { ListMoveOrgHost } from '../move-org/list-host';
import { openMoveOrg, useCanMoveToOrg } from '../move-org/store';
import { type PaletteCommands, usePaletteCommands } from '../palette/commands';
import type { PaneControls } from '../pane/pane-controls';
import { useEveryoneFilters } from '../people/everyone-filters';
import { everyoneSections, sectionAssignee } from '../people/everyone-model';
import { buildEveryoneRows } from '../people/everyone-rows';
import { LazyAssigneePicker } from '../people/lazy';
import { MemberSectionHeader } from '../people/member-section-header';
import { sortMembers } from '../people/members';
import { toggleCheatSheet } from '../shell/cheat-sheet';
import { AddGroupRowView, AddSubtaskRowView, AddTaskRow, FirstRunHint } from './add-row';
import { announce, ListLiveRegion } from './announcer';
import { BulkBar } from './bulk-bar';
import {
  type ControllerPrefs,
  completionHoldMs,
  ListController,
  type Translate,
  type ViewModel,
} from './controller';
import { GroupHeader } from './group-header';
import { LazyMoveToPopover, LazyRecurringDeletePopover, LazyTagPicker } from './lazy';
import { ListContext, type ListContextValue } from './list-context';
import { MobileListChrome } from './mobile-list-chrome';
import { buildRows, type Row, type RowCache } from './model/rows';
import { buildViewRows } from './model/view-rows';
import { PullToRefresh } from './pull-to-refresh';
import { ChunkAssigner, isChunk, RowChunkView } from './row-chunks';
import { SectionHeader } from './section-header';
import { TaskRow } from './task-row';
import { useUpcomingOpen } from './upcoming';
import { UpcomingHeader } from './upcoming-header';
import { type AssignDrop, ListDnd } from './use-list-dnd';
import { ViewEmptyState } from './view-empty';

/** Rows map straight to their memoised components (no wrapper per row). */
function rowElement(row: Row) {
  switch (row.kind) {
    case 'group':
      return <GroupHeader key={row.id} row={row} />;
    case 'task':
      return <TaskRow key={row.id} row={row} />;
    case 'add':
      return <AddTaskRow key={row.id} row={row} />;
    case 'hint':
      return <FirstRunHint key={row.id} row={row} />;
    case 'addGroup':
      return <AddGroupRowView key={row.id} row={row} />;
    case 'addSubtask':
      return <AddSubtaskRowView key={row.id} row={row} />;
    case 'section':
      return row.assigneeId !== undefined ? (
        <MemberSectionHeader key={row.id} row={row} />
      ) : (
        <SectionHeader key={row.id} row={row} />
      );
    case 'empty':
      return <ViewEmptyState key={row.id} row={row} />;
    case 'upcoming':
      return <UpcomingHeader key={row.id} row={row} />;
  }
}

export function draftPlaceholder(orgId: string, userId: string, draft: Draft): Task {
  return {
    id: draft.id,
    orgId,
    seq: null,
    parentId: draft.parentId ?? null,
    subtaskPosition: null,
    title: '',
    assigneeId: userId,
    createdBy: userId,
    dueDate: draft.due?.dueDate ?? null,
    dueTime: draft.due?.dueTime ?? null,
    dueTz: draft.due?.dueTz ?? null,
    startDate: draft.due?.startDate ?? null,
    tagIds: [],
    completedAt: null,
    hasDescription: false,
    counts: { subtasks: 0, subtasksDone: 0, comments: 0, attachments: 0 },
    placement: draft.parentId ? null : { groupId: draft.groupId, position: '' },
    createdAt: 0,
    updatedAt: 0,
  };
}

/** What a smart view's selector needs besides the list: the viewer's clock and zone. */
interface ViewClock {
  today: string;
  nowMs: number;
  viewerTz: string;
}

interface ListRowsProps {
  orgId: string;
  userId: string;
  rowsRef: RefObject<readonly Row[]>;
  /** A smart view (02 §10) and its clock; null for My tasks. */
  view: SmartView | null;
  clock: ViewClock | null;
  /** Written with the sections on screen (the controller adds drafts to them). */
  viewRef: RefObject<ViewModel | null>;
  /** Everyone's tasks (02 §11): its members (me first), else null. */
  everyone: readonly OrgMember[] | null;
  /** Written with Everyone's tasks by ID (the controller's `extraTasks`). */
  extraRef: RefObject<Readonly<Record<string, Task>> | null>;
}

/**
 * The rows, subscribed to the list data and the UI store on their own: a keystroke re-renders
 * this component (and only the rows whose model changed), not the layers above (AC-2.12).
 */
const ListRows = memo(function ListRows({
  orgId,
  userId,
  rowsRef,
  view,
  clock,
  viewRef,
  everyone,
  extraRef,
}: ListRowsProps) {
  const { i18n } = useTranslation();
  const list = useMyList(orgId);
  const everyoneList = useEveryone(orgId, everyone !== null).data;
  const everyoneFilters = useEveryoneFilters();
  const dateCtx = useViewerDateContext();
  const drafts = useListStore((s) => s.drafts);
  const showCompleted = useListStore((s) => s.showCompleted);
  const hiding = useListStore((s) => s.hiding);
  const dragCollapsed = useListStore((s) => s.dragCollapsed);
  const hoverExpanded = useListStore((s) => s.hoverExpanded);
  const tagFilter = useListStore((s) => s.tagFilter);
  // ADR 0068: My tasks holds upcoming recurring tasks in a section at the end until their day.
  const upcomingOpen = useUpcomingOpen(userId, orgId);
  const today = dateCtx.today;
  const datePicker = useListStore((s) => (s.popover?.kind === 'date' ? s.popover.rowId : null));
  const rowCache = useRef<{ orgId: string; cache: RowCache }>({ orgId, cache: new Map() });
  if (rowCache.current.orgId !== orgId) rowCache.current = { orgId, cache: new Map() };
  const draftTasks = useRef(new Map<string, Task>());
  // Rows still in their completion hold stay in place: completed tasks keep their section.
  const holding = Object.keys(hiding).length > 0;
  const sections = useMemo(() => {
    if (!view || !clock || !list.data) return null;
    return selectView(list.data, view, {
      viewerId: userId,
      showCompleted: showCompleted || holding,
      ...clock,
    });
  }, [view, clock, list.data, userId, showCompleted, holding]);
  const everyoneById = useMemo(
    () => (everyoneList ? Object.fromEntries(everyoneList.map((t) => [t.id, t])) : null),
    [everyoneList],
  );
  extraRef.current = everyone ? everyoneById : null;
  const memberSections = useMemo(() => {
    if (!everyone || !everyoneList) return null;
    return everyoneSections(everyoneList, {
      viewerId: userId,
      members: everyone,
      locale: i18n.language,
      filters: { due: everyoneFilters.due, members: everyoneFilters.members },
      tagIds: tagFilter,
      due: { today: dateCtx.today, nowMs: dateCtx.nowMs, viewerTz: dateCtx.timezone },
      // 02 §11: open tasks only; a task completed here keeps its row through the hold.
      showCompleted: false,
      keep: hiding,
    });
  }, [
    everyone,
    everyoneList,
    userId,
    i18n.language,
    everyoneFilters.due,
    everyoneFilters.members,
    tagFilter,
    dateCtx.today,
    dateCtx.nowMs,
    dateCtx.timezone,
    hiding,
  ]);
  viewRef.current = memberSections
    ? { view: 'everyone', sections: memberSections }
    : view && sections
      ? { view, sections }
      : null;
  const rows = useMemo(() => {
    if (!list.data) return [];
    const draftTask = (draft: Draft) => {
      let task = draftTasks.current.get(draft.id);
      if (
        !task ||
        task.placement?.groupId !== (draft.parentId ? undefined : draft.groupId) ||
        task.parentId !== (draft.parentId ?? null) ||
        task.dueDate !== (draft.due?.dueDate ?? null) ||
        task.dueTime !== (draft.due?.dueTime ?? null) ||
        task.startDate !== (draft.due?.startDate ?? null)
      ) {
        task = draftPlaceholder(orgId, userId, draft);
        draftTasks.current.set(draft.id, task);
      }
      return task;
    };
    if (memberSections && everyoneById) {
      return buildEveryoneRows(
        memberSections,
        {
          // My list carries parents for breadcrumbs that are not open rows here.
          tasks: { ...list.data.tasks, ...everyoneById },
          drafts,
          draftTask,
          inboxId: inboxOf(list.data)?.id ?? '',
        },
        rowCache.current.cache,
      );
    }
    if (view && sections) {
      return buildViewRows(
        list.data,
        sections,
        { view, drafts, showCompleted, hiding, tagFilter, draftTask },
        rowCache.current.cache,
      );
    }
    return buildRows(
      list.data,
      {
        drafts,
        showCompleted,
        hiding,
        dragCollapsed,
        hoverExpanded,
        tagFilter,
        draftTask,
        today,
        recurringLeadDays: dateCtx.recurringLeadDays,
        upcomingCollapsed: !upcomingOpen,
        inPlace: datePicker,
      },
      rowCache.current.cache,
    );
  }, [
    list.data,
    view,
    sections,
    memberSections,
    everyoneById,
    drafts,
    showCompleted,
    hiding,
    dragCollapsed,
    hoverExpanded,
    tagFilter,
    today,
    upcomingOpen,
    datePicker,
    orgId,
    userId,
  ]);
  rowsRef.current = rows;
  return useRowElements(rows);
});

/**
 * The rows' elements (ADR 0055): the same row object keeps its element, so React skips it
 * without even a memo comparison, and task rows render in chunks (AC-11.4); the focused and
 * edited rows keep theirs.
 */
export function useRowElements(rows: readonly Row[]): ReactNode[] {
  const elements = useRef(new WeakMap<Row, ReactElement>());
  const element = useRef((row: Row) => {
    let cached = elements.current.get(row);
    if (!cached) {
      cached = rowElement(row);
      elements.current.set(row, cached);
    }
    return cached;
  }).current;
  const chunks = useRef(new ChunkAssigner()).current;
  const ui = useListStore.getState();
  const pinned = new Set<string>();
  if (ui.cursor) pinned.add(ui.cursor);
  if (ui.editing) pinned.add(ui.editing.rowId);
  return chunks
    .assign(rows, pinned)
    .map((item) =>
      isChunk(item) ? (
        <RowChunkView key={item.key} rows={item.rows} element={element} />
      ) : (
        element(item)
      ),
    );
}

/** The list's own text input has focus: commit it before a chord acts on the row. */
export function activeTitle(): { rowId: string; raw: string } | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLInputElement) || !el.matches('[data-list-input]')) return null;
  const rowId = el.closest<HTMLElement>('[data-row-id]')?.dataset.rowId;
  return rowId ? { rowId, raw: el.value } : null;
}

function inForeignInput(): boolean {
  const el = document.activeElement;
  return (
    (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
    !el.matches('[data-list-input]')
  );
}

/** Queue length for tests and tooling (`data-pending`); renders nothing visible. */
function SyncMarker() {
  const pending = useSyncStore((s) => s.pending);
  return <span hidden data-testid="sync-state" data-pending={pending} />;
}

const shortcutHintKey = 'rooster.list.shortcutHintDismissed';

const ShortcutHint = memo(function ShortcutHint() {
  const { t } = useTranslation('list');
  const [dismissed, setDismissed] = useState(() => {
    try {
      return globalThis.localStorage?.getItem(shortcutHintKey) === '1';
    } catch {
      return false;
    }
  });
  if (dismissed) return null;
  return (
    <div className="fixed right-6 bottom-6 z-(--z-sticky) hidden items-center in-data-pane-open:hidden! gap-1 rounded-full border border-border bg-bg-elevated py-1 ps-3 pe-1 text-sm text-text-secondary shadow-sm desktop:flex">
      <button
        type="button"
        className="flex items-center gap-2"
        onClick={() => toggleCheatSheet(true)}
      >
        <Keyboard className="size-4" strokeWidth={iconStrokeWidth} aria-hidden />
        {t('cheatSheet.hint')}
        <Kbd shortcut="?" />
      </button>
      <IconButton
        icon={X}
        size="sm"
        aria-label={t('cheatSheet.dismissHint')}
        onPress={() => {
          setDismissed(true);
          try {
            globalThis.localStorage?.setItem(shortcutHintKey, '1');
          } catch {
            // Storage blocked: hidden for this session only.
          }
        }}
      />
    </div>
  );
});

export interface MyListViewProps {
  orgId: string;
  userId: string;
  /** Accessible name of the tree grid. */
  label: string;
  /** The detail pane this list drives (02 §9); absent in the kitchen sink. */
  pane?: PaneControls | undefined;
  /** A smart view of the same list (02 §10); My tasks when absent. */
  view?: SmartView | undefined;
  /** A shared org (P6): assignment and `@name`; false hides them all (FR-COL-6). */
  shared?: boolean | undefined;
  /** Everyone's tasks (02 §11, shared orgs) instead of My tasks or a smart view. */
  everyone?: boolean | undefined;
}

/** Keys pressed with focus in the pane are the pane's (02 §9.1). */
function listOnly(handlers: ShortcutHandlers): ShortcutHandlers {
  const out: ShortcutHandlers = {};
  // Undo and redo are app-wide (02 §3.7): the pane's edits are on the same stack.
  const anywhere = new Set<string>(['undo', 'redo']);
  for (const [id, handler] of Object.entries(handlers) as [
    keyof ShortcutHandlers,
    ShortcutHandler,
  ][]) {
    if (anywhere.has(id)) {
      out[id] = handler;
      continue;
    }
    out[id] = (event) => {
      const zone = eventZone(event);
      return zone === 'pane' || zone === 'paneList' ? false : handler(event);
    };
  }
  return out;
}

/**
 * My tasks (02 §3–§5): the flat row model rendered as a tree grid, with Navigate/Edit modes,
 * drafts, selection and the bulk bar, drag and drop, and every list key bound to the
 * controller. All writes go through the mutation pipeline.
 */
export function MyListView({
  orgId,
  userId,
  label,
  pane,
  view,
  shared = false,
  everyone: everyoneView = false,
}: MyListViewProps) {
  const { t } = useTranslation('list');
  const everyone = shared && everyoneView;
  const myStatus = useMyListStatus(orgId);
  const everyoneStatus = useEveryoneStatus(orgId, everyone);
  const status = {
    ready: myStatus.ready && everyoneStatus.ready,
    error: myStatus.error ?? everyoneStatus.error,
  };
  // Shared orgs only: a personal org has nobody to assign to (FR-COL-6).
  const membersData = useOrgMembers(shared ? orgId : undefined).data;
  const members = useMemo(
    () => (shared ? sortMembers(membersData ?? [], userId) : null),
    [shared, membersData, userId],
  );
  const membersRef = useRef(members);
  membersRef.current = members;
  const pipeline = useListPipeline();
  const queryClient = useQueryClient();
  const dateCtx = useViewerDateContext();
  /** Written by `ListRows` on every render: the controller always sees the current rows. */
  const rowsRef = useRef<readonly Row[]>([]);
  /** Written by `ListRows`: the smart view's sections on screen. */
  const viewRef = useRef<ViewModel | null>(null);
  /** Written by `ListRows`: Everyone's tasks by ID. */
  const extraRef = useRef<Readonly<Record<string, Task>> | null>(null);
  const dateRef = useRef(dateCtx);
  dateRef.current = dateCtx;
  // Re-renders only when the org's tags (or queued tag creations) change.
  const tags = useTags(orgId).data;
  useEffect(() => setTags(tags ?? []), [tags]);
  const paneRef = useRef(pane);
  paneRef.current = pane;
  const prefsRef = useLivePrefs();

  const controller = useMemo(
    () =>
      new ListController({
        orgId,
        userId,
        pipeline,
        t: t as unknown as Translate,
        rows: () => rowsRef.current,
        dateContext: () => dateRef.current,
        prefs: () => prefsRef.current,
        tags: () => Object.values(useTagsStore.getState().byId),
        pane: {
          isOpen: () => Boolean(paneRef.current?.taskId()),
          close: () => paneRef.current?.close(),
        },
        view: () => viewRef.current,
        extraTasks: () => extraRef.current ?? undefined,
        ...(shared ? { members: () => membersRef.current ?? [] } : {}),
      }),
    [orgId, userId, pipeline, t, shared, prefsRef],
  );

  const refresh = useMemo(
    () => async () => {
      // 02 §13.2: flush the outbox (through the leader tab) and refetch.
      syncEngine()?.syncNow();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: myListKey(orgId) }),
        everyone ? queryClient.invalidateQueries({ queryKey: everyoneKey(orgId) }) : null,
      ]);
    },
    [queryClient, orgId, everyone],
  );

  // The smart view's clock: today and the minute (timed overdue), in the viewer's zone.
  const clock = useMemo<ViewClock | null>(
    () =>
      view ? { today: dateCtx.today, nowMs: dateCtx.nowMs, viewerTz: dateCtx.timezone } : null,
    [view, dateCtx.today, dateCtx.nowMs, dateCtx.timezone],
  );
  // Stable: data changes re-render only `ListRows`, never the DnD and context layers above it.
  const rowsElement = useMemo(
    () => (
      <ListRows
        orgId={orgId}
        userId={userId}
        rowsRef={rowsRef}
        view={view ?? null}
        clock={clock}
        viewRef={viewRef}
        everyone={everyone ? members : null}
        extraRef={extraRef}
      />
    ),
    [orgId, userId, view, clock, everyone, members],
  );
  const membersFor = useCallback(() => members, [members]);
  // ADR 0072: with a second org, tasks can move there (Everyone's tasks: from the pane only).
  const canMoveOrg = useCanMoveToOrg() && !everyone;

  return (
    <ListViewCore
      controller={controller}
      status={status}
      label={label}
      pane={pane}
      view={view}
      shared={shared}
      everyone={everyone}
      rowsRef={rowsRef}
      rowsElement={rowsElement}
      membersFor={membersFor}
      refresh={refresh}
      canMoveOrg={canMoveOrg}
      resetKey={`${orgId}|${view ?? ''}|${everyone}`}
    />
  );
}

/** Title parsing, the completion hold and the all-day reminder time, read live (02 §3.6, §8.1). */
export function useLivePrefs(): RefObject<ControllerPrefs> {
  const prefs = useMe().data?.prefs;
  const livePrefs = {
    parseTitles: prefs?.parseTitleDates ?? true,
    holdMs: prefs?.completeHideMs ?? completionHoldMs,
    // P10: optimistic reminder times for all-day tasks (ReducerContext).
    ...(prefs?.allDayReminderTime ? { allDayReminderTime: prefs.allDayReminderTime } : {}),
  };
  const prefsRef = useRef(livePrefs);
  prefsRef.current = livePrefs;
  return prefsRef;
}

export interface ListViewCoreProps {
  controller: ListController;
  status: { ready: boolean; error: Error | null };
  /** Accessible name of the tree grid. */
  label: string;
  pane?: PaneControls | undefined;
  /** A smart view (02 §10, or All organisations' views); My tasks when absent. */
  view?: SmartView | undefined;
  shared: boolean;
  everyone: boolean;
  rowsRef: RefObject<readonly Row[]>;
  /** The rows (subscribed to the data on their own). */
  rowsElement: ReactNode;
  /** The people the assignee picker offers for these tasks; null when nobody can be. */
  membersFor: (ids: readonly string[]) => readonly OrgMember[] | null;
  /** Pull to refresh (02 §13.2). */
  refresh: () => Promise<void>;
  /** ADR 0072: the selection can move to another org from the list. */
  canMoveOrg: boolean;
  /** A new list (org, view): drafts and selection start over. */
  resetKey: string;
  /** Phase 13: All organisations' orgs by id (row chips). */
  orgs?: ReadonlyMap<string, Org> | undefined;
  /**
   * Phase 13 (ADR 0073 B4): a sorted list without a smart view (a view of the org): no drag
   * to reorder and no groups to add or fold, as in the smart views.
   */
  sorted?: boolean | undefined;
}

/**
 * The list screen shared by My tasks, the smart views, Everyone's tasks and (Phase 13) All
 * organisations: context, keys, selection, focus, the bulk bar, popovers and the phone chrome.
 */
export function ListViewCore({
  controller,
  status,
  label,
  pane,
  view,
  shared,
  everyone,
  rowsRef,
  rowsElement,
  membersFor,
  refresh,
  canMoveOrg,
  resetKey,
  orgs,
  sorted = false,
}: ListViewCoreProps) {
  const { t } = useTranslation('list');
  const pipeline = useListPipeline();
  const dateCtx = useViewerDateContext();
  const selectedCount = useListStore((s) => Object.keys(s.selected).length);
  const popover = useListStore((s) => s.popover);
  const cursor = useListStore((s) => s.cursor);
  const focusSeq = useListStore((s) => s.focusSeq);
  const mode = useListStore((s) => s.mode);
  const dragging = useListStore((s) => s.dragging !== null);
  const mobile = useIsMobile();
  const root = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const prefs = useMe().data?.prefs;
  const paneRef = useRef(pane);
  paneRef.current = pane;
  const orgId = controller.orgId;
  const context = useMemo<ListContextValue>(
    () => ({
      controller,
      dateCtx,
      parseTitles: prefs?.parseTitleDates ?? true,
      dragEnabled: !view && !everyone && !sorted,
      onOpenTask: (id, focus) => paneRef.current?.open(id, focus ? 'title' : null),
      mobile,
      view,
      shared,
      everyone,
      orgs,
      descriptionHint: pane !== undefined && !mobile,
    }),
    [
      controller,
      dateCtx,
      prefs?.parseTitleDates,
      mobile,
      view,
      shared,
      everyone,
      orgs,
      sorted,
      pane,
    ],
  );

  useEffect(() => {
    if (shared) preloadWhenIdle([LazyAssigneePicker.preload]);
  }, [shared]);

  // Selection mode is a phone mode; it ends when the layout grows past it.
  useEffect(() => {
    if (!mobile && useListStore.getState().selectionMode) controller.exitSelectionMode();
  }, [mobile, controller]);

  const onLongPress = useMemo(
    () =>
      mobile
        ? (rowId: string) => {
            if (controller.task(rowId)) controller.enterSelectionMode(rowId);
          }
        : undefined,
    [mobile, controller],
  );
  // D-29: the open pane follows the selection; a multi-selection closes it (02 §3.3).
  useEffect(() => {
    const p = paneRef.current;
    if (!p?.taskId()) return;
    if (selectedCount > 1) {
      p.close();
      return;
    }
    if (cursor && controller.task(cursor) && !cursor.startsWith('group:')) {
      if (p.taskId() !== cursor) p.open(cursor, null);
    }
  }, [cursor, selectedCount, controller]);

  // A task created while the pane is open takes the pane, so its details can be added at once.
  // Its row keeps the draft's id: the cursor effect above never sees it become a task. A pane
  // key pressed on the draft's title (`openPane`) opens the pane on it whether it was open or
  // not (ADR 0079). Either way only a task this list shows: one created for someone else has
  // left it (ADR 0064), and its state still holds the task for a moment.
  const created = useListStore((s) => s.created);
  const paneAfterCreate = useRef<{ id: string; focus: PaneFocusTarget | null } | null>(null);
  useEffect(() => {
    if (!created) return;
    useListStore.getState().set({ created: null });
    const asked = paneAfterCreate.current?.id === created ? paneAfterCreate.current : null;
    paneAfterCreate.current = null;
    const p = paneRef.current;
    if (!p) return;
    if (!asked && (!p.taskId() || selectedIds(useListStore.getState()).length > 1)) return;
    const shown = controller.rows().some((r) => r.kind === 'task' && !r.draft && r.id === created);
    if (!shown) return;
    if (asked) p.open(created, asked.focus);
    else if (p.taskId() !== created) p.open(created, null);
  }, [created, controller]);

  // A different org or view starts with a clean slate (drafts and selection are per list).
  useEffect(() => {
    useListStore.getState().set({
      drafts: [],
      selected: {},
      cursor: null,
      anchor: null,
      editing: null,
      mode: 'navigate',
      popover: null,
      hiding: {},
      selectionMode: false,
      created: null,
    });
  }, [resetKey]);

  useEffect(
    () =>
      pipeline.onDropped((dropped) =>
        toast({ message: controller.describeDropped(dropped), tone: 'danger' }),
      ),
    [pipeline, controller],
  );

  // Navigate keeps DOM focus on the cursor row (its title or header name). A request made while
  // a popover is open waits for it to close: a date picked there can send its task to Upcoming
  // (ADR 0068), and the cursor then moves on to the next row.
  const focusPending = useRef(false);
  const focusCursor = () => {
    const { cursor: id, mode: now, popover: open } = useListStore.getState();
    focusPending.current = false;
    if (now !== 'navigate' || !id) return;
    const el = root.current?.querySelector<HTMLElement>(
      `[data-row-id="${id}"] [data-focus-target]`,
    );
    if (!el || document.activeElement === el) return;
    if (open) {
      focusPending.current = true;
      return;
    }
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: 'nearest' });
  };
  useEffect(focusCursor, [cursor, focusSeq, mode]);
  const popoverOpen = popover !== null;
  useEffect(() => {
    if (!popoverOpen && focusPending.current) focusCursor();
  }, [popoverOpen]);

  const ready = status.ready;
  const withTitle = <T,>(fn: () => T): T => {
    const pending = activeTitle();
    if (pending) controller.commitTitle(pending.rowId, pending.raw);
    return fn();
  };
  const cursorTask = () => {
    const row = controller.cursorRow();
    return row?.kind === 'task' && !row.draft ? row : null;
  };

  const openPane = (focus: PaneFocusTarget | null) => {
    if (!pane) return false;
    const row = controller.cursorRow();
    const draftId = row?.kind === 'task' && row.draft ? row.id : null;
    const store = useListStore.getState();
    if (draftId && store.created === draftId) {
      // `withTitle` has just created the task from this draft (it keeps the draft's id). Its
      // row comes with the next render, and the `created` effect opens the pane on it then.
      // The edit ends here, as a blur would: the task row's own input would take focus back.
      paneAfterCreate.current = { id: draftId, focus };
      if (store.editing?.rowId === draftId) store.set({ editing: null, mode: 'navigate' });
      return;
    }
    // On a new row without a title yet (Enter just created the task above it), the keys reach
    // the task the open pane shows: the new task's description can be written right away.
    const id = cursorTask()?.id ?? (draftId ? pane.taskId() : null);
    if (!id) return false;
    pane.open(id, focus);
  };
  /** Tab+A / A (02 §6): the assignee picker on the selection; shared orgs only. */
  const openAssign = () => {
    if (!shared) return false;
    const ids = controller.selectedTaskIds();
    if (ids.length === 0) return false;
    // All organisations: people belong to one org (ADR 0073 A3).
    if (controller.refuseAcrossOrgs(ids)) return;
    if (!membersFor(ids)) return false;
    useListStore
      .getState()
      .set({ popover: { kind: 'assign', rowId: ids.length > 1 ? 'bulk' : (ids[0] as string) } });
  };
  const openTagPicker = () => {
    const ids = controller.selectedTaskIds();
    if (ids.length === 0) return false;
    // All organisations: tags belong to one org (ADR 0073 A3); the controller says so.
    if (controller.refuseAcrossOrgs(ids)) return;
    const store = useListStore.getState();
    store.set({ popover: { kind: 'tag', rowId: ids.length > 1 ? 'bulk' : (ids[0] as string) } });
  };

  useKeymapHandlers(
    listOnly({
      undo: () => (inForeignInput() ? false : controller.undo() || undefined),
      redo: () => (inForeignInput() ? false : controller.redo() || undefined),
      selectPrevious: () => controller.step(-1),
      selectNext: () => controller.step(1),
      extendUp: () => controller.extend(-1),
      extendDown: () => controller.extend(1),
      selectFirst: () => controller.selectEdge('first'),
      selectLast: () => controller.selectEdge('last'),
      selectAll: () => controller.selectAll(),
      toggleInSelection: () => {
        const id = useListStore.getState().cursor;
        if (!id) return false;
        controller.toggleInSelection(id);
      },
      collapse: () => controller.collapseCursor(true),
      expand: () => controller.collapseCursor(false),
      toggleCompleted: () => {
        const next = !useListStore.getState().showCompleted;
        useListStore.getState().set({ showCompleted: next });
        persistShowCompleted(next);
        announce(t(next ? 'header.completedShown' : 'header.completedHidden'));
      },
      editTitle: () => {
        const row = controller.cursorRow();
        if (row?.kind === 'task') useListStore.getState().edit(row.id, 'end');
        else if (row?.kind === 'group') controller.startRename(row.group.id);
        else return false;
      },
      newBelowNavigate: () => controller.newBelow(),
      newAboveNavigate: () => controller.newAbove(),
      quickAddNavigate: () => controller.quickAdd(),
      quickAdd: () => withTitle(() => controller.quickAdd()),
      dateNavigate: () => {
        const row = cursorTask();
        if (!row) return false;
        useListStore.getState().set({ popover: { kind: 'date', rowId: row.id } });
      },
      datePicker: () => {
        // In a draft, the picker sets the date it is created with; the title stays in edit.
        const store = useListStore.getState();
        const editing = store.editing?.rowId;
        if (!mobile && editing && store.drafts.some((d) => d.id === editing)) {
          store.set({ suspendedEdit: editing, popover: { kind: 'date', rowId: editing } });
          return;
        }
        return withTitle(() => {
          const row = cursorTask() ?? controller.cursorRow();
          if (row?.kind !== 'task') return false;
          useListStore.getState().set({ popover: { kind: 'date', rowId: row.id } });
        });
      },
      moveToNavigate: () => {
        // Everyone's tasks has no groups of mine to move other people's tasks into.
        if (everyone || controller.selectedTaskIds().length === 0) return false;
        // Nothing in Upcoming moves (ADR 0068); the controller says so.
        if (controller.movable(controller.selectedTaskIds()).length === 0) return;
        if (controller.refuseAcrossOrgs(controller.selectedTaskIds())) return;
        useListStore
          .getState()
          .set({ popover: { kind: 'moveTo', rowId: useListStore.getState().cursor ?? '' } });
      },
      moveTo: () =>
        withTitle(() => {
          if (everyone || controller.selectedTaskIds().length === 0) return false;
          if (controller.movable(controller.selectedTaskIds()).length === 0) return;
          if (controller.refuseAcrossOrgs(controller.selectedTaskIds())) return;
          useListStore
            .getState()
            .set({ popover: { kind: 'moveTo', rowId: useListStore.getState().cursor ?? '' } });
        }),
      // ADR 0072: the palette's "Move to organisation…" on the selection.
      ...(canMoveOrg
        ? {
            moveToOrg: () =>
              withTitle(() => {
                if (controller.selectedTaskIds().length === 0) return false;
                // A task the server doesn't have yet (a queued create) can't move (ADR 0072 §21).
                const ids = controller.movableToOrg(controller.selectedTaskIds());
                if (ids.length === 0) return;
                openMoveOrg({ orgId, ids, anchor: ids.length > 1 ? 'bulk' : 'cursor' });
              }),
          }
        : {}),
      deleteNavigate: () => controller.deleteTasks(),
      deleteTask: () => {
        const store = useListStore.getState();
        const editing = store.editing?.rowId;
        if (editing && store.drafts.some((d) => d.id === editing)) {
          controller.backspaceEmpty(editing, false);
          return;
        }
        controller.deleteTasks();
      },
      complete: () => withTitle(() => controller.toggleComplete()),
      moveUp: () => withTitle(() => controller.keyboardMove('up')),
      moveDown: () => withTitle(() => controller.keyboardMove('down')),
      moveToPreviousGroup: () => withTitle(() => controller.keyboardMove('previousGroupEnd')),
      moveToNextGroup: () => withTitle(() => controller.keyboardMove('nextGroupStart')),
      moveToGroupTop: () => withTitle(() => controller.keyboardMove('groupTop')),
      moveToGroupBottom: () => withTitle(() => controller.keyboardMove('groupBottom')),
      newGroup: () => {
        const pending = activeTitle();
        controller.newGroupAtCursor(pending ? { ...pending, ignored: [] } : undefined);
      },
      escape: () => controller.escape(),
      addSubtaskNavigate: () => controller.addSubtask() || undefined,
      addSubtask: () => withTitle(() => controller.addSubtask() || undefined),
      tagPickerNavigate: () => openTagPicker(),
      tagPicker: () => withTitle(() => openTagPicker()),
      assignNavigate: () => openAssign(),
      assign: () => withTitle(() => openAssign()),
      // P6: the comment composer is the pane's (02 §9.2).
      commentNavigate: () => openPane('comment'),
      focusComment: () => withTitle(() => openPane('comment')),
      duplicate: () => withTitle(() => (controller.duplicate().length > 0 ? undefined : false)),
      openPane: () => openPane('title'),
      openPaneFocus: () => withTitle(() => openPane('title')),
      focusDescription: () => withTitle(() => openPane('description')),
      peekPane: () => {
        if (!pane) return false;
        if (pane.taskId()) pane.close();
        else return openPane(null);
      },
      paneFullScreen: () =>
        withTitle(() => {
          if (!pane) return false;
          if (!pane.taskId() && openPane(null) === false) return false;
          pane.toggleFullScreen();
        }),
      // The header ⋯ (02 §2): smart views and Everyone's tasks have no groups to add or fold.
      ...(view || everyone || sorted
        ? {}
        : {
            collapseAllGroups: () => controller.setAllCollapsed(true),
            expandAllGroups: () => controller.setAllCollapsed(false),
            addGroupAtEnd: () => withTitle(() => controller.addGroupAtEnd()),
          }),
    }),
    ready,
  );

  // "Make subtask of…" in the palette acts on this list's selection (ADR 0008).
  const selectionKey = useListStore((s) => `${selectedIds(s).sort().join(',')}|${s.cursor}`);
  const paletteCommands = useMemo<PaletteCommands | null>(() => {
    if (!pane) return null;
    const store = useListStore.getState();
    const picked = selectedIds(store).filter((id) => controller.task(id));
    const ids =
      picked.length > 0 ? picked : [store.cursor ?? ''].filter((id) => controller.task(id));
    // All organisations: "Make subtask of…" searches one org's tasks (ADR 0073 A3).
    const scoped = controller.scoped(ids);
    return scoped
      ? {
          orgId: scoped.orgId,
          selectedTaskIds: ids,
          makeSubtaskOf: (parentId) => {
            controller.makeSubtaskOf(ids, parentId);
          },
        }
      : { orgId, selectedTaskIds: ids };
  }, [pane, orgId, controller, selectionKey]);
  usePaletteCommands(paletteCommands);

  // 02 §11: a drag between member sections reassigns; the picker is the keyboard path.
  const assignDrop = useMemo<AssignDrop | undefined>(
    () =>
      everyone
        ? {
            sectionOf: (row) =>
              row.kind === 'task' || row.kind === 'add' || row.kind === 'section'
                ? (row.sectionId ?? null)
                : null,
            commit: (ids, sectionId) => {
              const assigneeId = sectionAssignee(sectionId);
              return assigneeId !== undefined && controller.assign(ids, assigneeId);
            },
          }
        : undefined,
    [everyone, controller],
  );
  const ids = selectedCount > 1 && !mobile ? controller.selectedTaskIds() : [];
  const moveAnchor =
    popover?.kind === 'moveTo' && popover.rowId !== 'bulk' && !mobile
      ? root.current?.querySelector(`[data-row-id="${popover.rowId}"]`)
      : null;
  const tagAnchor =
    popover?.kind === 'tag' && !mobile
      ? popover.rowId === 'bulk'
        ? document.querySelector('[data-bulk-tag]')
        : root.current?.querySelector(
            `[data-row-id="${popover.rowId}"] [data-focus-target], [data-row-id="${popover.rowId}"] input`,
          )
      : null;
  const tagIds = popover?.kind === 'tag' ? controller.selectedTaskIds() : [];
  // FR-REC-4: anchored to the row's title (phones ask in a sheet, MobileListChrome).
  const recurringAnchor =
    popover?.kind === 'recurringDelete' && !mobile
      ? root.current?.querySelector(
          `[data-row-id="${popover.rowId}"] [data-focus-target], [data-row-id="${popover.rowId}"] input, [data-row-id="${popover.rowId}"]`,
        )
      : null;
  const assignIds = popover?.kind === 'assign' ? controller.selectedTaskIds() : [];
  const members = assignIds.length > 0 ? membersFor(assignIds) : null;
  const assignAnchor =
    popover?.kind === 'assign' && !mobile && members
      ? popover.rowId === 'bulk'
        ? (document.querySelector('[data-bulk-assign]') ??
          root.current?.querySelector(
            `[data-row-id="${useListStore.getState().cursor}"] [data-focus-target]`,
          ))
        : root.current?.querySelector(
            `[data-row-id="${popover.rowId}"] [data-focus-target], [data-row-id="${popover.rowId}"] input`,
          )
      : null;

  if (status.error && !status.ready) {
    return (
      <div
        role="alert"
        className="flex flex-col items-start gap-2 py-8 text-sm text-text-secondary"
      >
        {t('state.loadFailed')}
      </div>
    );
  }

  if (!status.ready) {
    return (
      <div className="flex flex-col" aria-busy="true">
        {[0, 1, 2].map((group) => (
          <div key={group} className={cn('flex flex-col', group > 0 && 'mt-6')}>
            <div className="flex h-group items-center ps-8">
              <span className="block h-3 w-24 rounded-xs skeleton-shimmer" />
            </div>
            <SkeletonRows count={3} />
          </div>
        ))}
      </div>
    );
  }

  return (
    <ListContext.Provider value={context}>
      {mobile && (
        <PullToRefresh
          enabled
          onRefresh={refresh}
          isBlocked={() => useListStore.getState().dragging !== null}
          blocked={dragging}
        />
      )}
      <div ref={layer} className="relative">
        <ListDnd
          rowsRef={rowsRef}
          label={label}
          rootRef={root}
          reorder={context.dragEnabled}
          onLongPress={onLongPress}
          assignDrop={assignDrop}
        >
          {rowsElement}
        </ListDnd>
      </div>
      {mobile && (
        <MobileListChrome
          rootRef={root}
          layerRef={layer}
          canAdd={view !== 'overdue'}
          membersFor={shared ? membersFor : null}
          swipePrefs={{
            // Everyone's tasks has no groups of mine to move other people's tasks into.
            swipeLeft:
              everyone && prefs?.swipeLeft === 'move' ? 'none' : (prefs?.swipeLeft ?? 'date'),
            swipeRight:
              everyone && prefs?.swipeRight === 'move' ? 'none' : (prefs?.swipeRight ?? 'complete'),
          }}
        />
      )}
      {ids.length > 1 && <BulkBar ids={ids} />}
      {/* All organisations moves tasks to another org from the pane only. */}
      {orgId !== '' && (
        <ListMoveOrgHost
          orgId={orgId}
          controller={controller}
          pane={pane}
          mobile={mobile}
          rootRef={root}
        />
      )}
      {moveAnchor && (
        <Suspense fallback={null}>
          <LazyMoveToPopover anchor={moveAnchor} ids={controller.selectedTaskIds()} />
        </Suspense>
      )}
      {recurringAnchor && popover && (
        <Suspense fallback={null}>
          <LazyRecurringDeletePopover
            anchor={recurringAnchor}
            title={controller.task(popover.rowId)?.title ?? ''}
            onChoose={(choice) => controller.deleteRecurring(popover.rowId, choice)}
            onCancel={() =>
              controller.ui().set({ popover: null, focusSeq: controller.ui().focusSeq + 1 })
            }
          />
        </Suspense>
      )}
      {tagAnchor && tagIds.length > 0 && (
        <RowTagPicker anchor={tagAnchor} ids={tagIds} controller={controller} />
      )}
      {assignAnchor && members && (
        <RowAssigneePicker
          anchor={assignAnchor}
          ids={assignIds}
          members={members}
          controller={controller}
        />
      )}
      <ListLiveRegion />
      <SyncMarker />
      <ShortcutHint />
    </ListContext.Provider>
  );
}

/** The tag picker for the selected rows (Tab+T / T / #, a click on the chips). */
export function RowTagPicker({
  anchor,
  ids,
  controller,
}: {
  anchor: Element;
  ids: string[];
  controller: ListController;
}) {
  const { t } = useTranslation('tags');
  const byId = useTagsStore((s) => s.byId);
  // The tags of the tasks' own org: the store holds every org's while All organisations is
  // behind the pane (ADR 0073 A3).
  const scope = controller.scoped(ids) ?? controller;
  const tags = useMemo(
    () => Object.values(byId).filter((tag) => tag.orgId === scope.orgId),
    [byId, scope],
  );
  // Re-render on list changes so the checks follow the toggles.
  useOrgLists(controller.orgIds());
  const tasks = ids.map((id) => controller.task(id)).filter((x): x is Task => x !== undefined);
  const applied = tags
    .filter((tag) => tasks.length > 0 && tasks.every((task) => task.tagIds.includes(tag.id)))
    .map((tag) => tag.id);
  const close = () => {
    controller.ui().set({ popover: null, focusSeq: controller.ui().focusSeq + 1 });
  };
  return (
    <Suspense fallback={null}>
      <LazyTagPicker
        anchor={anchor}
        tags={tags}
        applied={applied}
        label={
          tasks.length === 1
            ? t('picker.label', { title: tasks[0]?.title ?? '' })
            : t('picker.labelMany', { count: tasks.length })
        }
        onToggle={(tagId) => controller.toggleTag(ids, tagId)}
        onCreate={(name) => controller.createTagFor(ids, name)}
        onClose={close}
      />
    </Suspense>
  );
}

/** The assignee picker for the selected rows (Tab+A / A, the bulk bar's Assign). */
export function RowAssigneePicker({
  anchor,
  ids,
  members,
  controller,
}: {
  anchor: Element;
  ids: string[];
  members: readonly OrgMember[];
  controller: ListController;
}) {
  const { t } = useTranslation('people');
  const tasks = ids.map((id) => controller.task(id)).filter((x): x is Task => x !== undefined);
  const first = tasks[0];
  const current =
    first && tasks.every((task) => task.assigneeId === first.assigneeId)
      ? first.assigneeId
      : undefined;
  const close = () => {
    controller.ui().set({ popover: null, focusSeq: controller.ui().focusSeq + 1 });
  };
  if (tasks.length === 0) return null;
  return (
    <Suspense fallback={null}>
      <LazyAssigneePicker
        anchor={anchor}
        members={members}
        meId={controller.deps.userId}
        current={current}
        label={
          tasks.length === 1
            ? t('picker.label', { title: first?.title ?? '' })
            : t('picker.labelMany', { count: tasks.length })
        }
        onPick={(assigneeId) => controller.assign(ids, assigneeId)}
        onClose={close}
        placement={anchor.closest('[data-bulk-bar]') ? 'top' : 'bottom start'}
      />
    </Suspense>
  );
}

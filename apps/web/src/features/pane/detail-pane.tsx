import { uuidv7 } from '@rooster/core/ids';
import { ancestorsOf, type ListState, listOps, orderedGroups } from '@rooster/core/reducers';
import type { Comment, Task } from '@rooster/core/schemas';
import {
  Bell,
  Building2,
  Check,
  ChevronDown,
  Copy,
  FolderInput,
  Hash,
  Link2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Plus,
  Repeat,
  SquareArrowOutUpRight,
  Trash2,
  X,
} from 'lucide-react';
import { type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button as AriaButton, type ButtonProps as AriaButtonProps } from 'react-aria-components';
import { useTranslation } from 'react-i18next';
import { errorCode, useDisplayPrefs, useMe, useOrgMembers } from '../../data';
import { useListPipeline, useMyListSelect } from '../../data/list';
import { useTaskDetail } from '../../data/task-detail';
import { primaryKeys } from '../../keymap';
import { cn } from '../../lib/cn';
import { formatTimeAgo } from '../../lib/format';
import { createListStore } from '../../state/list-store';
import { type PaneFocusTarget, usePaneStore } from '../../state/pane-store';
import { useTagsStore } from '../../state/tags-store';
import { useUndoStore } from '../../state/undo-store';
import { Button, iconStrokeWidth } from '../../ui/button';
import { ChipGroup } from '../../ui/chip';
import { IconButton } from '../../ui/icon-button';
import {
  Menu,
  MenuItem,
  MenuPopover,
  MenuSeparator,
  MenuTrigger,
  SubmenuTrigger,
} from '../../ui/menu';
import { SegmentedControl } from '../../ui/segmented-control';
import { Select } from '../../ui/select';
import { SkeletonRows } from '../../ui/skeleton';
import { toast } from '../../ui/toast';
import { useIsMobile, useKeyboardInset } from '../../ui/use-media';
import {
  eventZone,
  type ShortcutHandler,
  type ShortcutHandlers,
  useKeymapHandlers,
} from '../../use-keymap';
import { AttachmentsSection } from '../attachments/attachments-section';
import { useActivityFilter } from '../collab/activity-filter';
import { CommentComposer, type CommentComposerHandle } from '../collab/comment-composer';
import { FollowerStack, FollowToggle } from '../collab/followers';
import { LazyPaneActivity } from '../collab/lazy';
import { DateCell, DateLabel, type DueValue, useViewerDateContext } from '../dates';
import type { ReminderSlotProps } from '../dates/date-popover';
import { LazyDatePopover } from '../dates/lazy';
import { QuickDateSheet } from '../dates/quick-date-sheet';
import { useRuleText } from '../dates/recurrence-text';
import { ReminderChips, useReminderViews } from '../dates/reminder-chips';
import { completionHoldMs, ListController, type Translate } from '../list/controller';
import { motionMs } from '../list/gestures';
import { GroupSheet } from '../list/group-sheet';
import {
  LazyRecurringDeletePopover,
  LazyRecurringDeleteSheet,
  LazyTagPicker,
  LazyTaskReminders,
} from '../list/lazy';
import type { ListContextValue } from '../list/list-context';
import type { Row } from '../list/model/rows';
import { LazyMoveOrgPopover, LazyMoveOrgSheet } from '../move-org/lazy';
import type { MoveOrgTarget } from '../move-org/move-org-picker';
import { forgetFollowed, noteFollowed, paneOrgRedirect, useCanMoveToOrg } from '../move-org/store';
import { AssigneeField } from '../people/assignee-field';
import { TagSheet } from '../tags/tag-sheet';
import { DescriptionField } from './description-field';
import type { PaneControls } from './pane-controls';
import { PaneSubtasks } from './pane-subtasks';
import { PaneTitle, type PaneTitleHandle } from './pane-title';
import { SaveState } from './save-state';
import { SheetHeader } from './sheet-header';

/**
 * What the pane needs from the list: its task (without the sort key, which a move changes),
 * the full parent chain when the list knows it, and the groups. Structurally shared.
 */
function paneSlice(state: ListState, taskId: string) {
  const task = state.tasks[taskId];
  const known = task ? ancestorsOf(state, taskId).reverse() : [];
  const complete = known.length > 0 && known[0]?.parentId === null;
  return {
    task: task && {
      ...task,
      placement: task.placement && { groupId: task.placement.groupId, position: '' },
    },
    chain: complete ? known.map((a) => ({ id: a.id, title: a.title })) : null,
    groups: orderedGroups(state).map((g) => ({ id: g.id, name: g.name })),
  };
}

export interface DetailPaneProps {
  orgId: string;
  orgSlug: string;
  userId: string;
  taskId: string;
  pane: PaneControls;
  fullScreen: boolean;
  /** Esc in the pane (02 §9.1): focus goes back to the list. */
  onFocusList: () => void;
}

/** Keys pressed with focus in the pane act on the pane's task. */
function inPane(handlers: ShortcutHandlers): ShortcutHandlers {
  const out: ShortcutHandlers = {};
  for (const [id, handler] of Object.entries(handlers) as [
    keyof ShortcutHandlers,
    ShortcutHandler,
  ][]) {
    out[id] = (event) => (eventZone(event) === 'pane' ? handler(event) : false);
  }
  return out;
}

export function taskUrl(orgSlug: string, taskId: string): string {
  return `${globalThis.location?.origin ?? ''}/o/${orgSlug}/t/${taskId}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * The detail pane (02 §9, FR-DET): toolbar, breadcrumb, title, properties, description and
 * subtasks of one task. Every edit goes through the mutation pipeline; the content crossfades
 * when the task changes.
 */
export function DetailPane(props: DetailPaneProps) {
  const { taskId } = props;
  // A fresh subtree per task: pending title edits commit on unmount, focus state resets.
  return <PaneContent key={taskId} {...props} />;
}

function PaneContent({
  orgId,
  orgSlug,
  userId,
  taskId,
  pane,
  fullScreen,
  onFocusList,
}: DetailPaneProps) {
  const { t } = useTranslation('pane');
  const { t: tList } = useTranslation('list');
  const { t: tDates } = useTranslation('dates');
  const pipeline = useListPipeline();
  const list = useMyListSelect(
    orgId,
    useCallback((state: ListState) => paneSlice(state, taskId), [taskId]),
  );
  const inList = useMyListSelect(
    orgId,
    useCallback((state: ListState) => taskId in state.tasks, [taskId]),
  ).data;
  const detail = useTaskDetail(taskId, orgId, userId, inList === true);
  const dateCtx = useViewerDateContext();
  const prefs = useMe().data?.prefs;
  const display = useDisplayPrefs();
  const members = useOrgMembers(orgId);
  const allTagsById = useTagsStore((s) => s.byId);
  // All organisations holds every org's tags (ADR 0073): the pane offers its task's org's.
  const orgTags = useMemo(
    () => Object.values(allTagsById).filter((tag) => tag.orgId === orgId),
    [allTagsById, orgId],
  );
  const focus = usePaneStore((s) => s.focus);
  const titleRef = useRef<PaneTitleHandle>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const tagButton = useRef<HTMLSpanElement>(null);
  const subRows = useRef<readonly Row[]>([]);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [assigneeOpen, setAssigneeOpen] = useState(false);
  /** P10: the picker opened on its Repeat or Reminder section (the pane's own rows). */
  const [dateSection, setDateSection] = useState<'repeat' | 'reminder' | null>(null);
  /** P10 (FR-REC-4): "Delete this task / this and following" is showing. */
  const [askDelete, setAskDelete] = useState(false);
  /** ADR 0072: the move-to-organisation picker is open. */
  const [moveOrgOpen, setMoveOrgOpen] = useState(false);
  const repeatButton = useRef<HTMLButtonElement>(null);
  const reminderButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLSpanElement>(null);
  const ruleText = useRuleText(dateCtx);
  const [activityFilter, setActivityFilter] = useActivityFilter(userId);
  const composerRef = useRef<CommentComposerHandle>(null);
  const keyboard = useKeyboardInset();
  const me = useMe().data;
  // FR-COL-6: personal orgs hide the assignee and the followers (comments stay).
  const shared = me?.orgs.find((o) => o.id === orgId)?.isPersonal === false;
  const multiOrg = useCanMoveToOrg();
  const mobile = useIsMobile();
  const dateRef = useRef(dateCtx);
  dateRef.current = dateCtx;
  const tagsRef = useRef(orgTags);
  tagsRef.current = orgTags;

  const slice = list.data;
  const listTask = slice?.task;
  const task: Task | undefined = listTask ?? detail.data;
  const description = detail.data?.description ?? listTask?.description ?? '';
  const chain = slice?.chain ?? detail.data?.parentChain ?? [];
  // A task outside My tasks (unassigned, or someone else's opened from Everyone's tasks) is
  // known to the controllers through its detail. Their commands act only on tasks they know:
  // without it, Delete, Duplicate, the date and the tags did nothing, without a word.
  const extra = useRef<{ source: Task | undefined; tasks: Readonly<Record<string, Task>> }>({
    source: undefined,
    tasks: {},
  });
  if (extra.current.source !== detail.data) {
    extra.current = {
      source: detail.data,
      tasks: detail.data ? { [detail.data.id]: detail.data } : {},
    };
  }

  const controller = useMemo(
    () =>
      new ListController({
        orgId,
        userId,
        pipeline,
        t: tList as unknown as Translate,
        rows: () => subRows.current,
        dateContext: () => dateRef.current,
        prefs: () => ({
          parseTitles: prefs?.parseTitleDates ?? true,
          holdMs: prefs?.completeHideMs ?? completionHoldMs,
          ...(prefs?.allDayReminderTime ? { allDayReminderTime: prefs.allDayReminderTime } : {}),
        }),
        tags: () => tagsRef.current,
        store: createListStore({ showCompleted: true }),
        rootTaskId: taskId,
        extraTasks: () => extra.current.tasks,
      }),
    [
      orgId,
      userId,
      pipeline,
      tList,
      taskId,
      prefs?.parseTitleDates,
      prefs?.completeHideMs,
      prefs?.allDayReminderTime,
    ],
  );

  const context = useMemo<Omit<ListContextValue, 'controller' | 'baseLevel'>>(
    () => ({
      dateCtx,
      parseTitles: prefs?.parseTitleDates ?? true,
      dragEnabled: true,
      onOpenTask: (id, withFocus) => pane.open(id, withFocus ? 'title' : null),
    }),
    [dateCtx, prefs?.parseTitleDates, pane],
  );

  // Focus requests (O / Tab+Enter: the title; Tab+R: the description), once the task is here.
  useEffect(() => {
    if (!focus || !task) return;
    // Meant for the task the pane is switching to (a new task's Alt+Enter, ADR 0079).
    if (focus.taskId !== undefined && focus.taskId !== taskId) return;
    applyFocus(focus.target);
    usePaneStore.getState().clearFocus();
  }, [focus, task, taskId]);

  const applyFocus = (target: PaneFocusTarget) => {
    if (target === 'title') titleRef.current?.focus();
    else if (target === 'description') {
      bodyRef.current
        ?.querySelector<HTMLElement>('[data-testid="description-field"] [contenteditable="true"]')
        ?.focus();
    } else if (target === 'tags') setTagsOpen(true);
    else if (target === 'date') setDateOpen(true);
    else if (target === 'subtask') controller.addSubtask(taskId);
    else if (target === 'assignee') {
      if (shared) setAssigneeOpen(true);
    } else if (target === 'comment') composerRef.current?.focus();
  };

  const commitTitle = () => titleRef.current?.commit();
  const run = (label: string, specs: Parameters<ListController['run']>[1]) =>
    controller.run(label, specs);

  const toggleComplete = () => {
    if (!task) return;
    commitTitle();
    const complete = task.completedAt === null;
    if (listTask) controller.toggleComplete([taskId]);
    else {
      // P10: a recurring task names its next instance, so the undo can remove it again.
      const nextId = complete && task.recurrence && task.dueDate ? uuidv7() : undefined;
      run(tList('undo.edited'), [listOps.completeTask(taskId, complete, nextId)]);
    }
  };
  const duplicate = () => {
    commitTitle();
    controller.duplicate([taskId]);
  };
  const remove = () => {
    // FR-REC-4: a repeating task asks "this / this and following" first.
    if (task?.recurrence && task.dueDate && task.completedAt === null) {
      setAskDelete(true);
      return;
    }
    controller.deleteTasks([taskId]);
    pane.close();
  };
  const removeRecurring = (choice: 'this' | 'following') => {
    setAskDelete(false);
    const [label, op] =
      choice === 'this'
        ? [tList('undo.skipped'), listOps.skipTask(taskId, uuidv7())]
        : [tList('undo.seriesDeleted'), listOps.deleteTask(taskId)];
    controller.run(label, [op], { toast: true });
    pane.close();
  };
  /** The reminder section of the date picker (02 §7 item 5), as the row's picker shows it. */
  const renderReminders = (slot: ReminderSlotProps) => (
    <Suspense fallback={null}>
      <LazyTaskReminders taskId={taskId} controller={controller} ctx={dateCtx} slot={slot} />
    </Suspense>
  );
  // ADR 0072: its own controller, which also knows a task outside My tasks (from its detail).
  const mover = useMemo(
    () =>
      new ListController({
        ...controller.deps,
        store: createListStore({ showCompleted: true }),
        extraTasks: () => extra.current.tasks,
      }),
    [controller],
  );
  /** ADR 0072 §22: the move leaves this org; the pane follows the task to its new one. */
  const moveToOrg = (target: MoveOrgTarget) => {
    commitTitle();
    const moved = mover.moveToOrg(
      { orgId: target.orgId, orgName: target.orgName, groupId: target.groupId },
      [taskId],
    );
    if (!moved) return;
    noteFollowed(taskId, target.orgId);
    pane.followToOrg(target.orgSlug);
  };
  const copyLink = async () => {
    if (await copyText(taskUrl(orgSlug, taskId))) toast({ message: t('toolbar.linkCopied') });
  };
  const copyId = async () => {
    if (await copyText(taskId)) toast({ message: t('toolbar.idCopied') });
  };

  // Comments and follow go through the pipeline (ADR 0028): they work offline and sync later.
  const postComment = (body: string) =>
    pipeline.enqueue(orgId, [listOps.createComment(taskId, { id: uuidv7(), body })], { userId });
  const editComment = (comment: Comment, body: string) =>
    pipeline.enqueue(orgId, [listOps.patchComment(comment.id, taskId, { body })], { userId });
  const deleteComment = (comment: Comment) => {
    const remove = listOps.deleteComment(comment.id, taskId);
    pipeline.enqueue(orgId, [remove], { userId });
    // Undone by the restore route (06 §2.6, ADR 0028), from the toast or with Ctrl+Z.
    const entry = {
      orgId,
      label: t('activity.commentDeleted'),
      inverseOps: [listOps.restoreComment(comment.id, taskId)],
      redoOps: [remove],
    };
    useUndoStore.getState().push(entry);
    toast({
      message: entry.label,
      action: { label: tList('undo.action'), onAction: () => controller.undoEntry(entry) },
    });
  };
  const setFollowing = (following: boolean) =>
    pipeline.enqueue(orgId, [listOps.setFollowing(taskId, following)], { userId });

  /**
   * The phone sheet's ‹ back and swipe down (02 §13.4): it slides away (250 ms), then the
   * route closes it. The system back gesture closes it through the history entry instead.
   */
  const closeSheet = () => {
    commitTitle();
    const sheet = bodyRef.current?.closest<HTMLElement>('[data-pane-root]');
    const ms = motionMs('slow');
    if (!sheet || ms === 0) {
      pane.close();
      return;
    }
    if (!sheet.style.transform) {
      sheet.style.transition = 'transform var(--dur-slow) var(--ease-exit)';
      sheet.style.transform = 'translateY(100%)';
    }
    setTimeout(() => pane.close(), ms);
  };

  /** 02 §9.1: Esc leaves full screen first, then returns focus to the list. */
  const leavePane = () => {
    if (usePaneStore.getState().fullScreen) {
      usePaneStore.getState().setFullScreen(false);
      return;
    }
    commitTitle();
    onFocusList();
  };

  // Stable callbacks: the editor (the pane's heaviest part) re-renders only for a new value.
  const latest = useRef({ leavePane, toggleComplete });
  latest.current = { leavePane, toggleComplete };
  const inComposer = (event: KeyboardEvent) =>
    event.target instanceof Element && event.target.closest('[data-comment-composer]') !== null;
  const memberList = members.data;
  const person = useCallback(
    (id: string) => {
      const member = memberList?.find((m) => m.userId === id);
      if (member) return { name: member.name, image: member.image };
      return id === me?.user.id ? { name: me.user.name, image: me.user.image } : undefined;
    },
    [memberList, me?.user],
  );
  // Everyone but the author can be mentioned (FR-COL-3); personal orgs have no one else.
  const candidates = useMemo(
    () =>
      (memberList ?? [])
        .filter((m) => m.userId !== userId)
        .map((m) => ({ userId: m.userId, name: m.name, email: m.email, image: m.image })),
    [memberList, userId],
  );
  const descriptionCallbacks = useMemo(
    () => ({
      onChange: (markdown: string) =>
        pipeline.enqueue(orgId, [listOps.patchTask(taskId, { description: markdown })], {
          userId,
        }),
      onEscape: () => latest.current.leavePane(),
      onModEnter: () => latest.current.toggleComplete(),
    }),
    [pipeline, orgId, taskId, userId],
  );

  // P10: the viewer's reminders on the task (personal; ADR 0049 §2.4).
  const reminderViews = useReminderViews(
    detail.data?.reminders,
    { dueDate: task?.dueDate ?? null, dueTime: task?.dueTime ?? null },
    dateCtx,
  );
  const removeReminder = (reminder: Parameters<ListController['removeReminder']>[1]) =>
    controller.removeReminder(taskId, reminder);
  const clearDue = () => controller.setDue([taskId], null);

  useKeymapHandlers(
    inPane({
      escape: leavePane,
      complete: () => toggleComplete(),
      duplicate: () => duplicate(),
      deleteTask: () => remove(),
      datePicker: () => setDateOpen(true),
      tagPicker: () => setTagsOpen(true),
      addSubtask: () => {
        commitTitle();
        controller.addSubtask(taskId);
      },
      focusDescription: () => applyFocus('description'),
      // Tab+Enter in the comment composer posts (02 §9.2 item 8, keymap `postComment`).
      openPaneFocus: (event) =>
        inComposer(event) ? composerRef.current?.submit() : applyFocus('title'),
      paneFullScreen: () => pane.toggleFullScreen(),
      assign: () => applyFocus('assignee'),
      focusComment: () => applyFocus('comment'),
      // ADR 0072: the palette's "Move to organisation…" with focus in the pane.
      ...(multiOrg && task && !task.deletedAt && mover.movableToOrg([taskId]).length > 0
        ? { moveToOrg: () => setMoveOrgOpen(true) }
        : {}),
    }),
  );

  // ADR 0072 §23: a task that lives in another org than the URL's (an old link, a move made
  // elsewhere) is shown under its own org, so the pane never edits it in the wrong one.
  const redirect = paneOrgRedirect({
    taskId,
    urlOrgId: orgId,
    taskOrgId: listTask ? orgId : detail.data?.orgId,
    orgs: me?.orgs ?? [],
  });
  useEffect(() => {
    if (redirect) pane.followToOrg(redirect);
  }, [redirect, pane]);
  const detailOrgId = detail.data?.orgId;
  useEffect(() => {
    if (detailOrgId === orgId) forgetFollowed(taskId);
  }, [detailOrgId, orgId, taskId]);

  if (!task) {
    const missing = errorCode(detail.error) === 'not_found' || detail.error;
    return (
      <div className="flex flex-col">
        {mobile ? (
          <SheetHeader onBack={() => pane.close()} />
        ) : (
          <PaneToolbarShell fullScreen={fullScreen} pane={pane} />
        )}
        <p
          role={missing ? 'alert' : 'status'}
          className="p-6 text-sm text-text-secondary"
          aria-busy={!missing}
        >
          {missing
            ? errorCode(detail.error) === 'not_found' ||
              errorCode(detail.error) === 'invalid_parent'
              ? t('notFound')
              : t('loadFailed')
            : t('loading')}
        </p>
      </div>
    );
  }

  const done = task.completedAt !== null;
  const groups = slice?.groups ?? [];
  // A task the server doesn't have yet (a queued create) can't move (ADR 0072 §21).
  const canMoveOrg = multiOrg && !task.deletedAt && mover.movableToOrg([taskId]).length > 0;
  const creator =
    task.createdBy === userId
      ? t('props.you')
      : (members.data?.find((m) => m.userId === task.createdBy)?.name ?? '');
  const tagItems = task.tagIds.flatMap((id) => {
    const tag = allTagsById[id];
    return tag ? [{ id: tag.id, name: tag.name, color: tag.color }] : [];
  });
  const followerIds = detail.data?.followers ?? [];
  const following = followerIds.includes(userId);
  const followers = followerIds.flatMap((id) => {
    const found = person(id);
    return found ? [{ id, name: found.name, image: found.image }] : [];
  });
  const due: DueValue = {
    dueDate: task.dueDate,
    dueTime: task.dueTime,
    dueTz: task.dueTz,
    startDate: task.startDate,
    recurrence: task.recurrence ?? null,
    recurrenceBasis: task.recurrenceBasis ?? null,
  };
  const repeatLabel = task.recurrence
    ? ruleText(task.recurrence, task.recurrenceBasis)
    : tDates('repeat.none');

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="detail-pane" data-task-id={taskId}>
      {mobile ? (
        <SheetHeader
          onBack={closeSheet}
          menu={
            <>
              <MenuItem icon={Link2} onAction={copyLink}>
                {t('toolbar.copyLink')}
              </MenuItem>
              <MenuItem icon={Copy} onAction={duplicate}>
                {t('toolbar.duplicate')}
              </MenuItem>
              {task.placement && groups.length > 0 && (
                <MenuItem icon={FolderInput} onAction={() => setGroupOpen(true)}>
                  {t('toolbar.moveTo')}
                </MenuItem>
              )}
              {canMoveOrg && (
                <MenuItem icon={Building2} onAction={() => setMoveOrgOpen(true)}>
                  {tList('moveToOrg.action')}
                </MenuItem>
              )}
              <MenuItem icon={Hash} onAction={copyId}>
                {t('toolbar.copyId')}
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={Trash2} tone="danger" onAction={remove}>
                {t('toolbar.delete')}
              </MenuItem>
            </>
          }
        />
      ) : (
        <div
          role="toolbar"
          aria-label={t('toolbar.label')}
          className="flex h-toolbar shrink-0 items-center gap-1 border-b border-border px-3"
        >
          <Button
            size="sm"
            variant="secondary"
            icon={Check}
            onPress={toggleComplete}
            aria-pressed={done}
            data-testid="pane-complete"
            className={cn(done && 'border-transparent bg-bg-success-subtle text-text-success')}
          >
            {done ? t('toolbar.completed') : t('toolbar.complete')}
          </Button>
          <SaveState orgId={orgId} taskId={taskId} />
          <span className="flex-1" />
          <IconButton icon={Link2} aria-label={t('toolbar.copyLink')} onPress={copyLink} />
          <IconButton
            icon={Copy}
            aria-label={t('toolbar.duplicate')}
            shortcut={primaryKeys('duplicate')}
            onPress={duplicate}
          />
          <FullScreenButton fullScreen={fullScreen} pane={pane} />
          {askDelete && moreButton.current && (
            <Suspense fallback={null}>
              <LazyRecurringDeletePopover
                anchor={moreButton.current}
                title={task.title}
                onChoose={removeRecurring}
                onCancel={() => {
                  setAskDelete(false);
                  moreButton.current?.querySelector('button')?.focus();
                }}
              />
            </Suspense>
          )}
          {moveOrgOpen && !mobile && moreButton.current && (
            <Suspense fallback={null}>
              <LazyMoveOrgPopover
                anchor={moreButton.current}
                ids={[taskId]}
                sourceOrgId={orgId}
                placement="bottom end"
                onMove={moveToOrg}
                onClose={() => {
                  setMoveOrgOpen(false);
                  moreButton.current?.querySelector('button')?.focus();
                }}
              />
            </Suspense>
          )}
          <span ref={moreButton} className="inline-flex">
            <MenuTrigger>
              <IconButton icon={MoreHorizontal} aria-label={t('toolbar.more')} />
              <MenuPopover placement="bottom end">
                <Menu aria-label={t('toolbar.more')}>
                  {task.placement && groups.length > 0 && (
                    <SubmenuTrigger>
                      <MenuItem icon={FolderInput}>{t('toolbar.moveTo')}</MenuItem>
                      <MenuPopover placement="start top">
                        <Menu
                          aria-label={t('toolbar.moveTo')}
                          selectionMode="single"
                          selectedKeys={[task.placement.groupId]}
                          onAction={(key) => controller.moveToGroup(String(key), [taskId])}
                        >
                          {groups.map((g) => (
                            <MenuItem key={g.id} id={g.id}>
                              {g.name}
                            </MenuItem>
                          ))}
                        </Menu>
                      </MenuPopover>
                    </SubmenuTrigger>
                  )}
                  {canMoveOrg && (
                    <MenuItem
                      icon={Building2}
                      onAction={() => setMoveOrgOpen(true)}
                      data-testid="pane-move-org"
                    >
                      {tList('moveToOrg.action')}
                    </MenuItem>
                  )}
                  <MenuItem icon={Hash} onAction={copyId}>
                    {t('toolbar.copyId')}
                  </MenuItem>
                  <MenuItem
                    icon={SquareArrowOutUpRight}
                    onAction={() => window.open(taskUrl(orgSlug, taskId), '_blank', 'noopener')}
                  >
                    {t('toolbar.openInNewTab')}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    icon={Trash2}
                    tone="danger"
                    shortcut={primaryKeys('deleteTask')}
                    onAction={remove}
                  >
                    {t('toolbar.delete')}
                  </MenuItem>
                </Menu>
              </MenuPopover>
            </MenuTrigger>
          </span>
          <IconButton
            icon={X}
            aria-label={t('toolbar.close')}
            shortcut={primaryKeys('escape')}
            onPress={() => pane.close()}
          />
        </div>
      )}
      <div
        ref={bodyRef}
        data-pane-scroller
        className="flex min-h-0 flex-1 animate-fade-in flex-col gap-6 overflow-y-auto p-6 max-tablet:px-4 max-tablet:pt-4"
      >
        {mobile && (
          <div className="flex items-center gap-2">
            <Button
              size="lg"
              variant="secondary"
              icon={Check}
              onPress={toggleComplete}
              aria-pressed={done}
              data-testid="pane-complete"
              className={cn(done && 'border-transparent bg-bg-success-subtle text-text-success')}
            >
              {done ? t('toolbar.completed') : t('toolbar.complete')}
            </Button>
            <SaveState orgId={orgId} taskId={taskId} />
          </div>
        )}
        <div className="flex flex-col gap-2">
          {chain.length > 0 && (
            <nav aria-label={t('breadcrumb')} data-testid="pane-breadcrumb">
              <ol className="flex flex-wrap items-center gap-1 text-sm text-text-muted">
                {chain.map((link, i) => (
                  <li key={link.id} className="flex min-w-0 items-center gap-1">
                    {i > 0 && <span aria-hidden>›</span>}
                    <button
                      type="button"
                      className="max-w-64 truncate rounded-xs hover:text-text-secondary hover:underline focus-visible:outline-2 focus-visible:outline-border-focus"
                      onClick={() => pane.open(link.id, null)}
                    >
                      {link.title}
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
          )}
          <PaneTitle
            ref={titleRef}
            value={task.title}
            done={done}
            onCommit={(title) => run(tList('undo.edited'), [listOps.patchTask(taskId, { title })])}
            onEscape={leavePane}
          />
        </div>

        {mobile ? (
          <dl
            aria-label={t('props.label')}
            className="flex flex-col text-md"
            data-testid="sheet-props"
          >
            {shared && (
              <MobileProp label={t('props.assignee')}>
                <AssigneeField
                  orgId={orgId}
                  task={task}
                  variant="sheet"
                  isOpen={assigneeOpen}
                  onOpenChange={setAssigneeOpen}
                />
              </MobileProp>
            )}
            <MobileProp label={t('props.due')}>
              <PropButton onPress={() => setDateOpen(true)} data-testid="sheet-due">
                {task.dueDate ? (
                  <DateLabel value={due} ctx={dateCtx} completed={done} />
                ) : (
                  <span className="text-text-muted">{tDates('cell.set')}</span>
                )}
              </PropButton>
              {task.dueDate && <RemoveDue onPress={clearDue} />}
            </MobileProp>
            <MobileProp label={t('props.reminders')}>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 py-2">
                <ReminderChips views={reminderViews} ctx={dateCtx} onRemove={removeReminder} />
                <IconButton
                  icon={Plus}
                  aria-label={tDates('reminder.addReminder')}
                  onPress={() => setDateSection('reminder')}
                />
              </div>
            </MobileProp>
            <MobileProp label={t('props.repeat')}>
              <PropButton onPress={() => setDateSection('repeat')} data-testid="sheet-repeat">
                <span className={cn('min-w-0 truncate', !task.recurrence && 'text-text-muted')}>
                  {repeatLabel}
                </span>
              </PropButton>
            </MobileProp>
            {task.placement && groups.length > 0 && (
              <MobileProp label={t('props.group')}>
                <PropButton
                  onPress={() => setGroupOpen(true)}
                  aria-label={t('props.groupButton', {
                    group: groups.find((g) => g.id === task.placement?.groupId)?.name ?? '',
                  })}
                >
                  <span className="min-w-0 truncate">
                    {groups.find((g) => g.id === task.placement?.groupId)?.name}
                  </span>
                  <ChevronDown
                    className="size-4 shrink-0 text-text-secondary"
                    strokeWidth={iconStrokeWidth}
                    aria-hidden
                  />
                </PropButton>
              </MobileProp>
            )}
            <MobileProp label={t('props.tags')}>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 py-2">
                {tagItems.length > 0 && (
                  <ChipGroup
                    label={t('props.tags')}
                    items={tagItems}
                    onRemove={(tagId) => controller.removeTag(taskId, tagId)}
                  />
                )}
                <IconButton
                  icon={Plus}
                  aria-label={t('props.addTag')}
                  onPress={() => setTagsOpen(true)}
                />
              </div>
            </MobileProp>
            <MobileProp label={t('props.created')}>
              <span className="min-w-0 truncate text-sm text-text-muted">
                {t('props.createdBy', {
                  name: creator,
                  ago: formatTimeAgo(
                    task.createdAt,
                    Date.now(),
                    display.locale,
                    t('props.justNow'),
                  ),
                })}
              </span>
            </MobileProp>
          </dl>
        ) : (
          <dl
            aria-label={t('props.label')}
            className="grid grid-cols-[var(--w-label-col)_minmax(0,1fr)] items-center gap-x-3 text-sm"
          >
            {shared && (
              <>
                <dt className="flex h-property-row items-center text-text-muted">
                  {t('props.assignee')}
                </dt>
                <dd className="flex h-property-row min-w-0 items-center">
                  <AssigneeField
                    orgId={orgId}
                    task={task}
                    variant="pane"
                    isOpen={assigneeOpen}
                    onOpenChange={setAssigneeOpen}
                  />
                </dd>
              </>
            )}
            <dt className="flex h-property-row items-center self-start text-text-muted">
              {t('props.due')}
            </dt>
            <dd className="flex min-w-0 flex-col items-start">
              <div className="flex h-property-row min-w-0 items-center">
                <DateCell
                  value={due}
                  startDate={task.startDate}
                  ctx={dateCtx}
                  completed={done}
                  rowHovered
                  isOpen={dateOpen}
                  onOpenChange={setDateOpen}
                  onChange={(next) => controller.setDue([taskId], next)}
                  className="justify-start"
                  repeatable
                  renderReminders={renderReminders}
                  nextReminderAt={task.nextReminderAt}
                />
                {task.dueDate && <RemoveDue onPress={clearDue} />}
              </div>
              {/* 02 §7 (P10): the viewer's reminders, under the due date. */}
              <fieldset
                className="flex min-w-0 flex-wrap items-center gap-1.5 pb-1"
                data-testid="pane-reminders"
              >
                <legend className="sr-only">{t('props.reminders')}</legend>
                <ReminderChips
                  views={reminderViews}
                  ctx={dateCtx}
                  onRemove={removeReminder}
                  className="contents"
                />
                <Button
                  ref={reminderButton}
                  size="sm"
                  variant="ghost"
                  icon={Bell}
                  onPress={() => setDateSection('reminder')}
                  className="-ms-2"
                >
                  {tDates('reminder.addReminder')}
                </Button>
              </fieldset>
            </dd>
            <dt className="flex h-property-row items-center text-text-muted">
              {t('props.repeat')}
            </dt>
            <dd className="flex h-property-row min-w-0 items-center">
              <Button
                ref={repeatButton}
                size="sm"
                variant="ghost"
                icon={Repeat}
                onPress={() => setDateSection('repeat')}
                className={cn('-ms-2 max-w-full', !task.recurrence && 'text-text-muted')}
                data-testid="pane-repeat"
              >
                <span className="truncate">{repeatLabel}</span>
              </Button>
            </dd>
            {dateSection !== null && !mobile && (
              <Suspense fallback={null}>
                <LazyDatePopover
                  triggerRef={dateSection === 'repeat' ? repeatButton : reminderButton}
                  isOpen
                  onOpenChange={(open) => !open && setDateSection(null)}
                  value={due}
                  onChange={(next) => controller.setDue([taskId], next)}
                  ctx={dateCtx}
                  placement="bottom start"
                  repeatable
                  renderReminders={renderReminders}
                  initialSection={dateSection}
                />
              </Suspense>
            )}
            {task.placement && groups.length > 0 && (
              <>
                <dt className="flex h-property-row items-center text-text-muted">
                  {t('props.group')}
                </dt>
                <dd className="flex min-h-property-row min-w-0 items-center">
                  <Select
                    label={t('props.groupLabel')}
                    hideLabel
                    options={groups.map((g) => ({ id: g.id, label: g.name }))}
                    value={task.placement.groupId}
                    onChange={(groupId) => controller.moveToGroup(groupId, [taskId])}
                    className="min-w-0"
                  />
                </dd>
              </>
            )}
            <dt className="flex h-property-row items-center text-text-muted">{t('props.tags')}</dt>
            <dd className="flex min-h-property-row min-w-0 flex-wrap items-center gap-1.5 py-1">
              {tagItems.length > 0 && (
                <ChipGroup
                  label={t('props.tags')}
                  items={tagItems}
                  onRemove={(tagId) => controller.removeTag(taskId, tagId)}
                />
              )}
              <span ref={tagButton} className="inline-flex">
                <IconButton
                  icon={Plus}
                  size="sm"
                  aria-label={t('props.addTag')}
                  shortcut={primaryKeys('tagPicker')}
                  onPress={() => setTagsOpen(true)}
                />
              </span>
              {tagsOpen && !mobile && tagButton.current && (
                <Suspense fallback={null}>
                  <LazyTagPicker
                    anchor={tagButton.current}
                    tags={orgTags}
                    applied={task.tagIds}
                    label={t('props.tags')}
                    onToggle={(tagId) => controller.toggleTag([taskId], tagId)}
                    onCreate={(name) => controller.createTagFor([taskId], name)}
                    onClose={() => {
                      setTagsOpen(false);
                      tagButton.current?.querySelector('button')?.focus();
                    }}
                  />
                </Suspense>
              )}
            </dd>
            <dt className="flex h-property-row items-center text-text-muted">
              {t('props.created')}
            </dt>
            <dd className="flex h-property-row min-w-0 items-center text-text-muted">
              <span className="truncate">
                {t('props.createdBy', {
                  name: creator,
                  ago: formatTimeAgo(
                    task.createdAt,
                    Date.now(),
                    display.locale,
                    t('props.justNow'),
                  ),
                })}
              </span>
            </dd>
          </dl>
        )}

        <section aria-label={t('description.label')}>
          <DescriptionField
            value={description}
            onChange={descriptionCallbacks.onChange}
            onEscape={descriptionCallbacks.onEscape}
            onModEnter={descriptionCallbacks.onModEnter}
          />
        </section>

        <section aria-labelledby="pane-subtasks-heading" className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <h2
              id="pane-subtasks-heading"
              className="flex items-baseline gap-2 text-sm font-semibold text-text"
            >
              {t('subtasks.heading')}
              {task.counts.subtasks > 0 && (
                <span
                  className="font-normal text-text-muted tabular-nums"
                  data-testid="pane-subtask-count"
                >
                  {t('subtasks.progress', {
                    done: task.counts.subtasksDone,
                    total: task.counts.subtasks,
                  })}
                </span>
              )}
            </h2>
            <IconButton
              icon={Plus}
              size="sm"
              aria-label={t('subtasks.add')}
              shortcut={primaryKeys('addSubtask')}
              onPress={() => controller.addSubtask(taskId)}
            />
          </div>
          <PaneSubtasks
            orgId={orgId}
            userId={userId}
            task={task}
            fallback={detail.data?.subtasks ?? []}
            controller={controller}
            context={context}
            rowsRef={subRows}
            onEscapeOut={leavePane}
          />
        </section>

        <AttachmentsSection
          orgId={orgId}
          taskId={taskId}
          userId={userId}
          assigneeId={task.assigneeId}
          attachments={detail.data?.attachments}
          paneRef={bodyRef}
        />

        <section aria-labelledby="pane-activity-heading" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="pane-activity-heading" className="text-sm font-semibold text-text">
              {t('activity.heading')}
            </h2>
            <SegmentedControl
              label={t('activity.filter')}
              hideLabel
              options={[
                { id: 'comments', label: t('activity.commentsOnly') },
                { id: 'all', label: t('activity.all') },
              ]}
              value={activityFilter}
              onChange={setActivityFilter}
            />
          </div>
          <Suspense fallback={<SkeletonRows count={2} />}>
            <LazyPaneActivity
              orgId={orgId}
              taskId={taskId}
              viewerId={userId}
              filter={activityFilter}
              person={person}
              locale={display.locale}
              dateCtx={dateCtx}
              onEdit={editComment}
              onDelete={deleteComment}
            />
          </Suspense>
        </section>
      </div>
      <footer
        className="shrink-0 border-t border-border bg-bg-elevated px-6 pt-3 pb-3 max-tablet:px-4 max-tablet:pb-safe"
        style={mobile && keyboard > 0 ? { marginBottom: keyboard, paddingBottom: 0 } : undefined}
        data-testid="pane-composer"
      >
        <CommentComposer
          ref={composerRef}
          taskId={taskId}
          candidates={candidates}
          onPost={postComment}
          onEscape={mobile ? undefined : leavePane}
          touch={mobile}
          footer={
            shared ? (
              <>
                <FollowerStack followers={followers} />
                <FollowToggle following={following} onToggle={setFollowing} />
              </>
            ) : null
          }
        />
      </footer>
      {mobile && (
        <>
          <QuickDateSheet
            isOpen={dateOpen || dateSection !== null}
            onOpenChange={(open) => {
              if (open) return;
              setDateOpen(false);
              setDateSection(null);
            }}
            value={due}
            ctx={dateCtx}
            subject={task.title}
            onCommit={(next) => controller.setDue([taskId], next)}
            repeatable
            renderReminders={renderReminders}
            initialSection={dateSection ?? undefined}
          />
          {askDelete && (
            <Suspense fallback={null}>
              <LazyRecurringDeleteSheet
                isOpen
                title={task.title}
                onChoose={removeRecurring}
                onCancel={() => setAskDelete(false)}
              />
            </Suspense>
          )}
          {moveOrgOpen && (
            <Suspense fallback={null}>
              <LazyMoveOrgSheet
                isOpen
                onOpenChange={setMoveOrgOpen}
                ids={[taskId]}
                sourceOrgId={orgId}
                subject={task.title}
                onMove={moveToOrg}
              />
            </Suspense>
          )}
          <GroupSheet
            isOpen={groupOpen}
            onOpenChange={setGroupOpen}
            title={t('toolbar.moveTo')}
            groups={groups}
            current={task.placement?.groupId}
            subject={task.title}
            onPick={(groupId) => controller.moveToGroup(groupId, [taskId])}
          />
          <TagSheet
            isOpen={tagsOpen}
            onOpenChange={setTagsOpen}
            tags={orgTags}
            applied={task.tagIds}
            subject={task.title}
            onToggle={(tagId) => controller.toggleTag([taskId], tagId)}
            onCreate={(name) => controller.createTagFor([taskId], name)}
          />
        </>
      )}
    </div>
  );
}

/** A 48 px property row of the phone sheet (02 §13.4): label column, then the value. */
/** The X next to a due date: clears it like the picker's "No date" (start date and repeat too). */
function RemoveDue({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation('dates');
  return (
    <IconButton
      size="sm"
      icon={X}
      aria-label={t('dueDate.remove')}
      onPress={onPress}
      data-testid="pane-remove-due"
    />
  );
}

function MobileProp({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-property-row-mobile items-center gap-3 border-b border-border last:border-b-0">
      <dt className="w-label-col shrink-0 text-sm text-text-muted">{label}</dt>
      <dd className="flex min-w-0 flex-1 items-center">{children}</dd>
    </div>
  );
}

/** The tappable value of a sheet property: opens the matching bottom sheet. */
function PropButton({
  children,
  ...props
}: { children: ReactNode } & Omit<AriaButtonProps, 'children' | 'className'>) {
  return (
    <AriaButton
      {...props}
      className={cn(
        'flex h-property-row-mobile min-w-0 flex-1 cursor-default items-center gap-2 rounded-sm text-start text-md',
        'pressed:bg-bg-subtle outline-none focus-ring:outline-2 focus-ring:outline-border-focus',
      )}
    >
      {children}
    </AriaButton>
  );
}

function FullScreenButton({ fullScreen, pane }: { fullScreen: boolean; pane: PaneControls }) {
  const { t } = useTranslation('pane');
  return (
    <IconButton
      icon={fullScreen ? Minimize2 : Maximize2}
      aria-label={fullScreen ? t('toolbar.exitFullScreen') : t('toolbar.fullScreen')}
      shortcut={primaryKeys('paneFullScreen')}
      onPress={() => pane.toggleFullScreen()}
      className="max-tablet:hidden"
    />
  );
}

/** The toolbar while the task loads or is missing: close and full screen only. */
function PaneToolbarShell({ fullScreen, pane }: { fullScreen: boolean; pane: PaneControls }) {
  const { t } = useTranslation('pane');
  return (
    <div className="flex h-toolbar shrink-0 items-center justify-end gap-1 border-b border-border px-3">
      <FullScreenButton fullScreen={fullScreen} pane={pane} />
      <IconButton icon={X} aria-label={t('toolbar.close')} onPress={() => pane.close()} />
    </div>
  );
}

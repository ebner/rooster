import { compareKeys } from '@rooster/core/ordering';
import { type ListState, normalizeMyList, tasksInGroup } from '@rooster/core/reducers';
import type { Group, Task } from '@rooster/core/schemas';
import { parseSseInvalidate } from '@rooster/core/sse';
import { returnDay } from '@rooster/core/upcoming';
import type { ViewCounts } from '@rooster/core/views';
import {
  type Me,
  type Member,
  type Org,
  RoosterApiError,
  type RoosterClient,
  type Tag,
  type TaskDetail,
  unwrap,
} from '../api.ts';
import { applyDueFlags, type DueChange, isNone } from '../dates.ts';
import { CliError, EXIT } from '../errors.ts';
import { describeApiError } from '../grant-info.ts';
import { type Locale, withLocale } from '../i18n.ts';
import { clean } from '../output/color.ts';
import {
  count,
  type DateContext,
  dateContext,
  dayLabel,
  dueLabel,
  inUpcoming,
} from '../output/format.ts';
import { splitReminderTokens } from '../reminders.ts';
import { type Runtime, withRuntime } from '../runtime.ts';
import { fetchViews, fetchViewTasks, type SavedView, viewQuery } from '../saved-views.ts';
import type { TuiTranslate } from './i18n.ts';
import { type MutationIdentity, mutationIdentity, withMutationIdentity } from './idempotency.ts';
import { editLine, type LineInput, lineInput } from './input.ts';
import {
  type CommandId,
  commandFor,
  GO_KEYS,
  GO_TIMEOUT_MS,
  goViewIndex,
  type KeyInfo,
} from './keymap.ts';
import {
  type BuiltinView,
  buildLines,
  type CreateTarget,
  counts,
  createTarget,
  indexOfKey,
  keepSelection,
  type Line,
  type ListView,
  type MoveDirection,
  type MovePlan,
  planMove,
  restorePlan,
  stepSelection,
  type TaskLine,
  UPCOMING_KEY,
  upcomingIn,
  type ViewId,
} from './model.ts';
import type { SseMessage, SseState } from './sse.ts';

export type ActivityItem = {
  kind: 'comment' | 'activity';
  comment?: { id: string; authorId: string; body: string; createdAt: number };
  activity?: {
    id: string;
    actorId: string | null;
    via: string;
    createdAt: number;
    type: string;
    data: Record<string, unknown>;
  };
};

export type Mode =
  | { kind: 'navigate' }
  | { kind: 'edit'; taskId: string; input: LineInput; original: string }
  | { kind: 'draft'; target: CreateTarget; input: LineInput }
  | { kind: 'date'; taskId: string; input: LineInput; choice: number; error: string | null }
  | { kind: 'tag'; taskId: string; input: LineInput; choice: number }
  | { kind: 'group'; taskId: string; input: LineInput; choice: number }
  /** ADR 0072: "Another organisation…" in the move picker, then the org's groups. */
  | { kind: 'org'; taskId: string; input: LineInput; choice: number }
  | {
      kind: 'orgGroup';
      taskId: string;
      org: Org;
      /** My groups in `org`, Inbox first; null while they load. */
      groups: Group[] | null;
      error: string | null;
      input: LineInput;
      choice: number;
    }
  /** The move would show other people's comments or files to new people (ADR 0072 §13). */
  | {
      kind: 'orgConfirm';
      taskId: string;
      org: Org;
      groupId: string;
      comments: number;
      files: number;
    }
  | { kind: 'search'; input: LineInput }
  | { kind: 'help'; scroll: number };

/** The modes that show a list of options to filter and choose from. */
export type PickerMode = Extract<Mode, { kind: 'tag' | 'group' | 'org' | 'orgGroup' }>;

/** Groups as the pickers list them: the Inbox first, then in my order. */
function pickerGroups(groups: Iterable<Group>): Group[] {
  return [...groups].sort((a, b) =>
    a.kind === b.kind
      ? compareKeys(a.position, b.position) || compareKeys(a.id, b.id)
      : a.kind === 'inbox'
        ? -1
        : 1,
  );
}

export interface Message {
  text: string;
  tone: 'info' | 'error';
  /** A failed change that `r` sends again (07 §5: mutations fail with a retry prompt). */
  retry: boolean;
  /** A change that `u` undoes (the web's undo toast). */
  undo?: boolean;
}

export interface DetailState {
  taskId: string;
  task: TaskDetail | null;
  activity: ActivityItem[] | null;
  error: string | null;
  scroll: number;
}

export type Connection = 'connecting' | 'live' | 'offline';

export interface TuiState {
  me: Me;
  org: Org;
  view: ViewId;
  /** The list view to return to from search results. */
  listView: ListView;
  list: ListState | null;
  tags: Tag[];
  members: Member[] | null;
  everyone: Task[] | null;
  /** The org's views in my order (ADR 0073 B12): the view bar's tabs after the built-in ones. */
  views: SavedView[];
  /** The open view when `view` is `saved`. */
  savedViewId: string | null;
  /** Its rows (`GET /views/:id/tasks`). */
  viewTasks: Task[] | null;
  search: { query: string; hits: Task[] } | null;
  dates: DateContext;
  lines: Line[];
  counts: ViewCounts | null;
  selected: string | null;
  showCompleted: boolean;
  mode: Mode;
  detail: DetailState | null;
  goPending: boolean;
  connection: Connection;
  saving: number;
  message: Message | null;
}

interface UndoEntry {
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

/** The web's session undo stack holds 50 operations (02 §3.7). */
export const UNDO_LIMIT = 50;
/** How long a search waits for more typing before it asks the server. */
export const SEARCH_DEBOUNCE_MS = 200;
/** Invalidations within this window are one refresh (the server coalesces 50 ms bursts too). */
export const REFRESH_DEBOUNCE_MS = 30;

export interface ControllerDeps {
  runtime: Runtime;
  /** The TUI's own client (`X-Rooster-Client: tui/…`, so activity says "via the terminal app"). */
  api: RoosterClient;
  locale: Locale;
  t: TuiTranslate;
  clientId: string;
  me: Me;
  org: Org;
  now: () => number;
  /** Runs `$EDITOR` on `text` with the terminal handed over; the new text or undefined. */
  editText: (text: string) => Promise<string | undefined>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

type Listener = () => void;

const DATE_SUGGESTIONS = ['today', 'tomorrow', 'weekend', 'nextWeek', 'nextMonth', 'none'] as const;
export type DateSuggestion = (typeof DATE_SUGGESTIONS)[number];

/**
 * What the date picker would do (P10): the new due unit (with the rule when the phrase was a
 * recurrence, "every mon"), or null when the phrase only held reminder tokens; and the
 * `!15m`-style reminders to add, as minutes before the due moment.
 */
export interface DatePreview {
  due: DueChange | null;
  offsets: number[];
}

const NO_DUE: DueChange = { dueDate: null, dueTime: null, dueTz: null, startDate: null };

/** Orgs in the user's sidebar order (1–9 switch to them). */
export function orgsInOrder(me: Me): Org[] {
  return [...me.orgs].sort(
    (a, b) => compareKeys(a.position, b.position) || compareKeys(a.id, b.id),
  );
}

/** The server said no (a 4xx other than auth), as opposed to being unreachable. */
const isRefusal = (error: unknown) =>
  error instanceof RoosterApiError &&
  [404, 409, 410, 422].includes(error.status) &&
  error.code !== 'same_org';

const isNetwork = (error: unknown) => error instanceof CliError && error.exitCode === EXIT.network;

/** `fn` for a timer: a throw goes to `onError` instead of escaping to the event loop. */
export function guarded(fn: () => void, onError: (error: unknown) => void): () => void {
  return () => {
    try {
      fn();
    } catch (error) {
      onError(error);
    }
  };
}

/**
 * The TUI's state and every action on it. Ink only renders `getState()` and forwards keys to
 * `key()`; everything else (API calls, the undo stack, live updates) lives here, so it is
 * testable without a terminal.
 */
export class TuiController {
  private state: TuiState;
  private readonly listeners = new Set<Listener>();
  private readonly undoStack: UndoEntry[] = [];
  private readonly redoStack: UndoEntry[] = [];
  /** Session overrides of the server's collapse and expand state, so a toggle sticks at once. */
  private readonly collapsed = new Map<string, boolean>();
  private readonly expanded = new Map<string, boolean>();
  /** The orgs whose Upcoming is open; it starts collapsed, and this session remembers it. */
  private readonly upcomingOpen = new Set<string>();
  private readonly keep = new Set<string>();
  private failed: (() => Promise<void>) | null = null;
  private inFlight = 0;
  private epoch = 0;
  private refreshing: Promise<void> | null = null;
  private refreshAgain = false;
  private refreshTimer: unknown = null;
  private searchTimer: unknown = null;
  private goTimer: unknown = null;
  private pageSize = 10;
  private exitFn: () => void = () => {};
  private reconnectFn: () => void = () => {};
  private clockTimer: unknown = null;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private closed = false;
  /** Set by a view or org switch: select the first task unless the selected one is shown. */
  private preferFirst = false;
  /**
   * Bumped by every org switch: late answers of changes sent in the previous org neither fill
   * the undo stack nor leave a retry behind here.
   */
  private orgGeneration = 0;
  /** Bumped by every search and by leaving search: older answers are dropped. */
  private searchGeneration = 0;
  private searchInFlight = false;
  /** Keys typed while a draft is being saved; replayed once it is (or dropped if it fails). */
  private typeahead: { input: string; key: KeyInfo }[] | null = null;
  /** Which create owns `typeahead`: a stale create's completion never touches a newer buffer. */
  private typeaheadOwner = 0;

  constructor(private readonly deps: ControllerDeps) {
    const schedule =
      deps.setTimer ??
      ((fn: () => void, ms: number) => {
        // UI timers never keep the process alive after quitting.
        const handle = setTimeout(fn, ms);
        handle.unref?.();
        return handle;
      });
    // A timer runs outside every caller's error handling: a failure becomes the usual cleaned
    // error line instead of an uncaught exception printed raw by Node.
    this.setTimer = (fn, ms) =>
      schedule(
        guarded(fn, (error) => this.fail(error)),
        ms,
      );
    this.clearTimer =
      deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.state = {
      me: deps.me,
      org: deps.org,
      view: 'my',
      listView: 'my',
      list: null,
      tags: [],
      members: null,
      everyone: null,
      views: [],
      savedViewId: null,
      viewTasks: null,
      search: null,
      dates: dateContext(deps.me, deps.locale, deps.now()),
      lines: [],
      counts: null,
      selected: null,
      showCompleted: false,
      mode: { kind: 'navigate' },
      detail: null,
      goPending: false,
      connection: 'connecting',
      saving: 0,
      message: null,
    };
  }

  // ------------------------------------------------------------------------------------------
  // Store

  readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getState = (): TuiState => this.state;

  private set(patch: Partial<TuiState>, derive = false): void {
    if (this.closed) return;
    const previous = this.state;
    this.state = { ...this.state, ...patch };
    if (derive) {
      try {
        this.derive();
      } catch (error) {
        // All or nothing: a value derivation can't use (a server's bad timezone) never stays.
        this.state = previous;
        throw error;
      }
    }
    for (const listener of this.listeners) listener();
  }

  /** Recomputes the lines and counts, keeping the selection on the same task. */
  private derive(): void {
    const s = this.state;
    const dates = dateContext(s.me, this.deps.locale, this.deps.now());
    if (s.list === null) {
      this.state = { ...s, dates, lines: [], counts: null };
      return;
    }
    const lines = buildLines({
      view: s.view,
      list: s.list,
      viewerId: s.me.id,
      dates,
      showCompleted: s.showCompleted,
      keep: this.keep,
      expanded: new Set(this.expandedIds(s.list)),
      collapsed: (group) => this.collapsed.get(group.id) ?? group.collapsed,
      upcomingOpen: this.upcomingOpen.has(s.org.id),
      members: s.members,
      everyone: s.everyone,
      saved: this.savedRows(s),
      isPersonal: s.org.isPersonal,
      viewerLocale: s.me.locale,
      search: s.search,
      t: this.deps.t,
    });
    const previous = Math.max(0, indexOfKey(s.lines, s.selected));
    // A fresh list starts on its first task rather than on a header.
    const shown = lines.some((line) => line.key === s.selected);
    const selected =
      s.selected === null || (this.preferFirst && !shown)
        ? (lines.find((line) => line.kind === 'task')?.key ?? keepSelection(lines, null, 0))
        : keepSelection(lines, s.selected, previous);
    this.preferFirst = false;
    this.state = { ...s, dates, lines, counts: counts(s.list, s.me.id, dates), selected };
    this.syncDetail();
  }

  /**
   * The details always show the selected task (D-29): when the selection moves on its own (a
   * completed row leaving, a refresh), they follow, so `x` or Delete never act on a task other
   * than the one shown. With no task selected they close.
   */
  private syncDetail(): void {
    const { detail, lines, selected } = this.state;
    if (detail === null) return;
    const line = lines.find((l) => l.key === selected);
    if (line === undefined) {
      this.state = { ...this.state, detail: null };
      return;
    }
    if (line.kind !== 'task' || line.task.id === detail.taskId) return;
    const taskId = line.task.id;
    this.state = {
      ...this.state,
      detail: { taskId, task: null, activity: null, error: null, scroll: 0 },
    };
    queueMicrotask(() => void this.loadDetail(taskId));
  }

  /** The open view and its rows, when one is shown. */
  private savedRows(s: TuiState): { view: SavedView; tasks: Task[] } | null {
    if (s.view !== 'saved' || s.viewTasks === null) return null;
    const view = s.views.find((v) => v.id === s.savedViewId);
    return view === undefined ? null : { view, tasks: s.viewTasks };
  }

  private expandedIds(list: ListState): string[] {
    const ids = new Set(list.expandedTaskIds);
    for (const [id, open] of this.expanded) {
      if (open) ids.add(id);
      else ids.delete(id);
    }
    return [...ids];
  }

  /** Runs `fn` in the CLI's locale and runtime context (`t()`, `describeApiError`). */
  private ctx<T>(fn: () => Promise<T>): Promise<T> {
    return withLocale(this.deps.locale, () => withRuntime(this.deps.runtime, fn));
  }

  private get api(): RoosterClient {
    return this.deps.api;
  }

  private t(key: string, values?: Record<string, unknown>): string {
    return this.deps.t(key, values);
  }

  /** The user-facing text of a failure: the server's explanation, never a stack. */
  private async describe(error: unknown): Promise<string> {
    if (error instanceof RoosterApiError) {
      const described = await this.ctx(() => describeApiError(this.deps.runtime, error)).catch(
        () => null,
      );
      return clean(described?.message ?? error.message);
    }
    if (error instanceof CliError) return clean(error.message);
    return clean(String(error instanceof Error ? error.message : error));
  }

  // ------------------------------------------------------------------------------------------
  // Lifecycle and loading

  /** Called by the Ink app once mounted. */
  attach(options: { exit: () => void }): void {
    this.exitFn = options.exit;
  }

  /** How `r` reconnects the live stream while offline (the session's `SseClient`). */
  setReconnect(reconnect: () => void): void {
    this.reconnectFn = reconnect;
  }

  /** The list area's height, for page moves. */
  setPageSize(rows: number): void {
    this.pageSize = Math.max(1, rows - 1);
  }

  async start(): Promise<void> {
    this.tickClock();
    await this.loadOrg(this.state.org);
  }

  /** Relative dates and the smart views move on at midnight without a key being pressed. */
  private tickClock(): void {
    this.clockTimer = this.setTimer(() => {
      if (this.closed) return;
      // Re-armed first, so one failed tick does not stop the clock.
      this.tickClock();
      this.set({}, true);
    }, 60_000);
  }

  close(): void {
    this.closed = true;
    this.clearTimer(this.clockTimer);
    this.clearTimer(this.refreshTimer);
    this.clearTimer(this.searchTimer);
    this.clearTimer(this.goTimer);
  }

  quit(): void {
    this.close();
    this.exitFn();
  }

  private async fetchMyList(orgId: string): Promise<ListState> {
    const list = await unwrap(
      this.api.GET('/api/v1/orgs/{orgId}/my-list', { params: { path: { orgId } } }),
    );
    return normalizeMyList(orgId, list);
  }

  private async fetchEveryone(orgId: string, showCompleted: boolean): Promise<Task[]> {
    const out: Task[] = [];
    let cursor: string | undefined;
    do {
      const page = await unwrap(
        this.api.GET('/api/v1/orgs/{orgId}/tasks', {
          params: {
            path: { orgId },
            query: {
              view: 'everyone',
              limit: 200,
              completed: showCompleted ? 'any' : 'false',
              ...(cursor === undefined ? {} : { cursor }),
            },
          },
        }),
      );
      out.push(...page.items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    return out;
  }

  private async fetchSearch(orgId: string, query: string): Promise<Task[]> {
    const hits = await unwrap(
      this.api.GET('/api/v1/search', { params: { query: { q: query, limit: 50, orgId } } }),
    );
    return hits.map((hit) => hit.task);
  }

  /**
   * The open view's rows; `gone` when it no longer exists for me (deleted, archived, made
   * private by someone else: `404`).
   */
  private async fetchSaved(viewId: string | null): Promise<Task[] | 'gone' | null> {
    if (viewId === null) return null;
    // A row completed here stays in place for `completeHideMs` (`keep`): while one is held, the
    // completed matches (and their breadcrumbs' parents) are fetched too, and `savedLines` hides
    // all but the held ones. A held row the server no longer has (deleted meanwhile) goes.
    const holding = (this.state.viewTasks ?? []).some(
      (t) => t.completedAt !== null && this.keep.has(t.id),
    );
    try {
      return (await fetchViewTasks(this.api, viewId, this.state.showCompleted || holding))
        .items as Task[];
    } catch (error) {
      if (error instanceof RoosterApiError && error.status === 404) return 'gone';
      throw error;
    }
  }

  /** Everything the current org and view show, fetched together. */
  private async fetchAll(org: Org, view: ViewId, search: string | null) {
    const shared = !org.isPersonal;
    const savedViewId = view === 'saved' ? this.state.savedViewId : null;
    const [list, tags, members, everyone, hits, views, viewTasks] = await this.ctx(() =>
      Promise.all([
        this.fetchMyList(org.id),
        unwrap(this.api.GET('/api/v1/orgs/{orgId}/tags', { params: { path: { orgId: org.id } } })),
        shared
          ? unwrap(
              this.api.GET('/api/v1/orgs/{orgId}/members', { params: { path: { orgId: org.id } } }),
            )
          : Promise.resolve(null),
        view === 'everyone' && shared
          ? this.fetchEveryone(org.id, this.state.showCompleted)
          : Promise.resolve(null),
        view === 'search' && search !== null && search.trim() !== ''
          ? this.fetchSearch(org.id, search)
          : Promise.resolve(null),
        fetchViews(this.api, org.id, { missingIsEmpty: true }),
        this.fetchSaved(savedViewId),
      ]),
    );
    return { list, tags, members, everyone, hits, views, viewTasks, savedViewId };
  }

  /**
   * The views and the open view's rows from a fetch. A view that is gone (or no longer in the
   * bar) closes: back to My tasks, with a notice.
   */
  private viewsPatch(data: Awaited<ReturnType<TuiController['fetchAll']>>): Partial<TuiState> {
    const { views, viewTasks, savedViewId } = data;
    if (savedViewId === null || savedViewId !== this.state.savedViewId) return { views };
    if (viewTasks === 'gone' || viewTasks === null || !views.some((v) => v.id === savedViewId)) {
      this.preferFirst = true;
      return {
        views,
        view: 'my',
        listView: 'my',
        savedViewId: null,
        viewTasks: null,
        message: { text: this.t('msg.viewGone'), tone: 'info', retry: false },
      };
    }
    return { views, viewTasks };
  }

  private async loadOrg(org: Org): Promise<void> {
    const view = this.state.view;
    try {
      const data = await this.fetchAll(org, view, this.state.search?.query ?? null);
      if (this.state.org.id !== org.id) return;
      this.set(
        {
          list: data.list,
          tags: data.tags,
          members: data.members,
          everyone: data.everyone,
          ...this.viewsPatch(data),
          ...(data.hits === null
            ? {}
            : { search: { query: this.state.search?.query ?? '', hits: data.hits } }),
        },
        true,
      );
      if (this.state.detail !== null) void this.loadDetail(this.state.detail.taskId);
    } catch (error) {
      this.fail(error);
    }
  }

  /**
   * Refetches what is shown. Concurrent calls coalesce; a response that raced a change of
   * this session's own is dropped and fetched again after it, so a local edit never flickers
   * back to the old value.
   */
  refresh(): Promise<void> {
    if (this.refreshing !== null) {
      this.refreshAgain = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      do {
        this.refreshAgain = false;
        const epoch = this.epoch;
        const org = this.state.org;
        const query = this.state.search?.query ?? null;
        let data: Awaited<ReturnType<TuiController['fetchAll']>>;
        try {
          data = await this.fetchAll(org, this.state.view, query);
        } catch (error) {
          this.fail(error);
          return;
        }
        if (this.closed || org.id !== this.state.org.id) return;
        if (epoch !== this.epoch || this.inFlight > 0) {
          // A change of ours started meanwhile: its completion refreshes again.
          if (this.inFlight === 0) this.refreshAgain = true;
          continue;
        }
        this.set(
          {
            list: data.list,
            tags: data.tags,
            members: data.members,
            everyone: data.everyone,
            ...this.viewsPatch(data),
            ...(data.hits === null || this.state.search?.query !== query
              ? {}
              : { search: { ...this.state.search, hits: data.hits } }),
          },
          true,
        );
        if (this.state.detail !== null) await this.loadDetail(this.state.detail.taskId);
      } while (this.refreshAgain && !this.closed);
    })().finally(() => {
      this.refreshing = null;
      // Asked for again after the loop's last check: run once more.
      if (this.refreshAgain && !this.closed) void this.refresh();
    });
    return this.refreshing;
  }

  private scheduleRefresh(): void {
    this.clearTimer(this.refreshTimer);
    this.refreshTimer = this.setTimer(() => void this.refresh(), REFRESH_DEBOUNCE_MS);
  }

  private fail(error: unknown): void {
    void this.describe(error).then((text) => {
      // A failed change waiting for `r` keeps its prompt: retrying it matters more.
      if (this.failed !== null && this.state.message?.retry) {
        if (isNetwork(error)) this.set({ connection: 'offline' });
        return;
      }
      this.set({
        message: { text: this.t('error.load', { message: text }), tone: 'error', retry: true },
        ...(isNetwork(error) ? { connection: 'offline' as const } : {}),
      });
      this.failed = () => this.refresh();
    });
  }

  private async loadDetail(taskId: string): Promise<void> {
    try {
      const [task, page] = await this.ctx(() =>
        Promise.all([
          unwrap(this.api.GET('/api/v1/tasks/{id}', { params: { path: { id: taskId } } })),
          unwrap(
            this.api.GET('/api/v1/tasks/{id}/activity', {
              params: { path: { id: taskId }, query: { limit: 30 } },
            }),
          ).catch(() => null),
        ]),
      );
      if (this.state.detail?.taskId !== taskId) return;
      this.set({
        detail: {
          ...this.state.detail,
          task,
          activity: (page?.items as ActivityItem[] | undefined) ?? null,
          error: null,
        },
      });
    } catch (error) {
      const text = await this.describe(error);
      if (this.state.detail?.taskId !== taskId) return;
      this.set({ detail: { ...this.state.detail, error: text } });
    }
  }

  // ------------------------------------------------------------------------------------------
  // Live updates (SSE)

  /** Wired to `SseClient.onState`. */
  readonly onSseState = (state: SseState): void => {
    if (state === 'open') {
      // No replay after a reconnect (06 §2.9): refetch what is shown.
      const wasLive = this.state.connection === 'live';
      this.set({ connection: 'live' });
      if (!wasLive && this.state.list !== null) void this.refresh();
    } else {
      this.set({ connection: state === 'offline' ? 'offline' : 'connecting' });
    }
  };

  /** Wired to `SseClient.onDenied`: the login was revoked or expired. */
  readonly onSseDenied = (): void => {
    this.set({
      connection: 'offline',
      message: { text: this.t('error.denied'), tone: 'error', retry: false },
    });
  };

  /** Wired to `SseClient.onMessage`. */
  readonly onSseMessage = (message: SseMessage): void => {
    if (message.event !== 'invalidate') return;
    let payload: unknown;
    try {
      payload = JSON.parse(message.data);
    } catch {
      return;
    }
    const event = parseSseInvalidate(payload);
    if (event === null) return;
    // Our own changes refresh when they complete; the echo would only refetch twice.
    if (event.origin === this.deps.clientId) return;
    const roots = new Set(event.keys.map((key) => key[0]));
    if (roots.has('me') || roots.has('orgs')) void this.reloadMe();
    if (event.org !== null && event.org !== this.state.org.id) return;
    this.scheduleRefresh();
  };

  private async reloadMe(): Promise<void> {
    try {
      const me = await this.ctx(() => unwrap(this.api.GET('/api/v1/me')));
      // Dates must work with the new profile (a valid timezone) before any of it is shown.
      dateContext(me, this.deps.locale, this.deps.now());
      const org = me.orgs.find((o) => o.id === this.state.org.id);
      if (org === undefined) {
        // Removed from the org: back to the personal one.
        const personal = me.orgs.find((o) => o.isPersonal) ?? me.orgs[0];
        if (personal !== undefined) {
          this.set({ me });
          await this.switchOrg(personal);
        }
        return;
      }
      this.set({ me, org }, true);
    } catch {
      // The next invalidation or `r` tries again; the list itself is unaffected.
    }
  }

  // ------------------------------------------------------------------------------------------
  // Mutations

  private touchTask(task: Task): void {
    const s = this.state;
    // A late answer from the org shown before a switch.
    if (task.orgId !== s.org.id) return;
    const patch: Partial<TuiState> = {};
    if (s.list !== null && (s.list.tasks[task.id] !== undefined || task.placement !== null)) {
      patch.list = { ...s.list, tasks: { ...s.list.tasks, [task.id]: task } };
    }
    if (s.everyone !== null) {
      patch.everyone = s.everyone.some((t) => t.id === task.id)
        ? s.everyone.map((t) => (t.id === task.id ? task : t))
        : [...s.everyone, task];
    }
    if (s.viewTasks !== null) {
      // A task created in the view is a row at once; one that stops matching leaves with the
      // refetch that follows every change.
      patch.viewTasks = s.viewTasks.some((t) => t.id === task.id)
        ? s.viewTasks.map((t) => (t.id === task.id ? task : t))
        : [...s.viewTasks, task];
    }
    if (s.search !== null) {
      patch.search = { ...s.search, hits: s.search.hits.map((t) => (t.id === task.id ? task : t)) };
    }
    this.set(patch, true);
  }

  private dropTask(taskId: string): void {
    this.dropTasks(new Set([taskId]));
  }

  private dropTasks(ids: ReadonlySet<string>): void {
    const s = this.state;
    const patch: Partial<TuiState> = {};
    if (s.list !== null && [...ids].some((id) => s.list?.tasks[id] !== undefined)) {
      const tasks = { ...s.list.tasks };
      for (const id of ids) delete tasks[id];
      patch.list = { ...s.list, tasks };
    }
    if (s.everyone !== null) patch.everyone = s.everyone.filter((t) => !ids.has(t.id));
    if (s.viewTasks !== null) patch.viewTasks = s.viewTasks.filter((t) => !ids.has(t.id));
    if (s.search !== null) {
      patch.search = { ...s.search, hits: s.search.hits.filter((t) => !ids.has(t.id)) };
    }
    this.set(patch, true);
  }

  /** Puts tasks taken out locally back where they were shown (a refused change). */
  private restoreTasks(tasks: readonly Task[]): void {
    const s = this.state;
    if (tasks.length === 0 || s.org.id !== tasks[0]?.orgId) return;
    const patch: Partial<TuiState> = {};
    if (s.list !== null) {
      const list = { ...s.list.tasks };
      for (const t of tasks) list[t.id] = t;
      patch.list = { ...s.list, tasks: list };
    }
    this.set(patch, true);
    // Everyone and search rows come back with the refetch that follows every change.
  }

  /** A task and every descendant the shown list holds. */
  private subtreeIds(taskId: string): Set<string> {
    const ids = new Set([taskId]);
    const tasks = Object.values(this.state.list?.tasks ?? {});
    for (let grew = true; grew; ) {
      grew = false;
      for (const t of tasks) {
        if (t.parentId !== null && ids.has(t.parentId) && !ids.has(t.id)) {
          ids.add(t.id);
          grew = true;
        }
      }
    }
    return ids;
  }

  /** A task as currently shown (list, Everyone or search). */
  private findTask(taskId: string): Task | undefined {
    const s = this.state;
    return (
      s.list?.tasks[taskId] ??
      s.everyone?.find((t) => t.id === taskId) ??
      s.viewTasks?.find((t) => t.id === taskId) ??
      s.search?.hits.find((t) => t.id === taskId)
    );
  }

  /** An optimistic change of a task's fields, and its way back. */
  private localTask(task: Task, patch: Partial<Task>) {
    return {
      apply: () => this.touchTask({ ...task, ...patch }),
      revert: () => this.touchTask(task),
    };
  }

  private pushUndo(entry: UndoEntry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  /**
   * Sends one change. On failure the message offers `r` to send it again (07 §5: no offline
   * queue); either way the shown data is refetched once nothing of ours is in flight.
   */
  private async mutate(
    exec: () => Promise<void>,
    options: {
      /**
       * The success message; a function when it depends on the response (a next instance),
       * which may return undefined for none.
       */
      done?: string | (() => string | undefined);
      undoable?: boolean;
      onSuccess?: () => void;
      /** Shown at once and taken back if the server refuses (or can't be reached). */
      local?: { apply: () => void; revert: () => void };
      /** The change's Idempotency-Keys and edit time, the same on every retry. */
      identity?: MutationIdentity;
    } = {},
  ): Promise<boolean> {
    const identity = options.identity ?? mutationIdentity(this.deps.now());
    const generation = this.orgGeneration;
    const current = () => generation === this.orgGeneration && !this.closed;
    this.inFlight += 1;
    this.epoch += 1;
    this.set({ saving: this.inFlight });
    options.local?.apply();
    let offline = false;
    try {
      await this.ctx(() => withMutationIdentity(identity, exec));
      if (!current()) return true;
      this.failed = null;
      options.onSuccess?.();
      const text = typeof options.done === 'function' ? options.done() : options.done;
      if (text !== undefined) {
        this.set({
          message: { text, tone: 'info', retry: false, undo: options.undoable ?? true },
        });
      } else if (this.state.message?.retry) this.set({ message: null });
      return true;
    } catch (error) {
      if (!current()) return false;
      options.local?.revert();
      offline = isNetwork(error);
      const text = await this.describe(error);
      if (!current()) return false;
      this.failed = () => this.mutate(exec, { ...options, identity }).then(() => {});
      this.set({
        message: { text: this.t('error.save', { message: text }), tone: 'error', retry: true },
        ...(isNetwork(error) ? { connection: 'offline' as const } : {}),
      });
      return false;
    } finally {
      this.inFlight -= 1;
      this.epoch += 1;
      this.set({ saving: this.inFlight });
      // Unreachable: refetching would only fail again; `r` retries the change.
      if (this.inFlight === 0 && !offline) void this.refresh();
    }
  }

  private async patchTask(taskId: string, body: Record<string, unknown>): Promise<Task> {
    const result = await unwrap(
      this.api.PATCH('/api/v1/tasks/{id}', { params: { path: { id: taskId } }, body }),
    );
    this.touchTask(result.task);
    return result.task;
  }

  /** Completes or reopens; a repeating task's completion returns its next instance. */
  private async complete(taskId: string, completed: boolean): Promise<Task | null> {
    const result = await unwrap(
      this.api.POST('/api/v1/tasks/{id}/complete', {
        params: { path: { id: taskId } },
        body: { completed },
      }),
    );
    this.touchTask(result.task);
    if (result.next === undefined) return null;
    this.touchTask(result.next);
    return result.next;
  }

  /**
   * Adds the user's reminders (`offsetMinutes` before the due moment). Returns the ids of the
   * ones this created (`201`); an identical existing one (`200`) is not ours to undo.
   */
  private async addReminders(taskId: string, offsets: readonly number[]): Promise<string[]> {
    const created: string[] = [];
    for (const offsetMinutes of offsets) {
      const request = this.api.POST('/api/v1/tasks/{id}/reminders', {
        params: { path: { id: taskId } },
        body: { offsetMinutes },
      });
      const reminder = await unwrap(request);
      if ((await request).response.status === 201) created.push(reminder.id);
    }
    return created;
  }

  /** Removes reminders; one that is already gone (removed on the web) counts as removed. */
  private async removeReminders(taskId: string, ids: readonly string[]): Promise<void> {
    for (const reminderId of ids) {
      try {
        await unwrap(
          this.api.DELETE('/api/v1/tasks/{id}/reminders/{reminderId}', {
            params: { path: { id: taskId, reminderId } },
          }),
        );
      } catch (error) {
        if (!(error instanceof RoosterApiError && error.status === 404)) throw error;
      }
    }
  }

  private async sendMove(taskId: string, plan: MovePlan): Promise<void> {
    if (plan.kind === 'move') {
      const result = await unwrap(
        this.api.POST('/api/v1/tasks/{id}/move', {
          params: { path: { id: taskId } },
          body: plan.body,
        }),
      );
      const task = this.findTask(taskId);
      if (task !== undefined) this.touchTask({ ...task, placement: result.placement });
    } else {
      const result = await unwrap(
        this.api.POST('/api/v1/tasks/{id}/reorder', {
          params: { path: { id: taskId } },
          body: plan.body,
        }),
      );
      const task = this.findTask(taskId);
      if (task !== undefined) this.touchTask({ ...task, subtaskPosition: result.subtaskPosition });
    }
  }

  private async deleteTask(taskId: string): Promise<void> {
    await unwrap(this.api.DELETE('/api/v1/tasks/{id}', { params: { path: { id: taskId } } }));
    this.dropTask(taskId);
  }

  private async restoreTask(taskId: string): Promise<void> {
    const task = await unwrap(
      this.api.POST('/api/v1/tasks/{id}/restore', { params: { path: { id: taskId } } }),
    );
    this.touchTask(task);
  }

  private async setTag(taskId: string, tagId: string, on: boolean): Promise<void> {
    const params = { params: { path: { id: taskId, tagId } } };
    const task = on
      ? await unwrap(this.api.PUT('/api/v1/tasks/{id}/tags/{tagId}', params))
      : await unwrap(this.api.DELETE('/api/v1/tasks/{id}/tags/{tagId}', params));
    this.touchTask(task);
  }

  // ------------------------------------------------------------------------------------------
  // Selection helpers

  private selectedLine(): Line | undefined {
    return this.state.lines[indexOfKey(this.state.lines, this.state.selected)];
  }

  private selectedTask(): TaskLine | undefined {
    const line = this.selectedLine();
    return line?.kind === 'task' ? line : undefined;
  }

  /** A task row of Upcoming itself (not a subtask under one): it can't be moved (ADR 0068). */
  private inUpcomingSection(line: TaskLine): boolean {
    return line.section === UPCOMING_KEY && line.depth === 0;
  }

  /** In My tasks, the task now waits in Upcoming rather than in its group (ADR 0068). */
  private leftForUpcoming(task: Task): boolean {
    return this.state.view === 'my' && inUpcoming(task, this.state.dates);
  }

  /** "“Water plants” is in Recurring; back in its group: Mon" (ADR 0068, 0078). */
  private upcomingNotice(task: Task): string {
    const day = returnDay(task, this.state.dates.recurringLeadDays);
    return this.t('msg.toUpcoming', {
      title: clean(task.title),
      day: day === null ? '' : dayLabel(day, this.state.dates),
    });
  }

  private select(key: string | null): void {
    this.set({ selected: key });
    this.followDetail();
  }

  /** The open detail view always shows the selected task (02 §3.2, D-29). */
  private followDetail(): void {
    const detail = this.state.detail;
    const line = this.selectedTask();
    if (detail === null || line === undefined || line.task.id === detail.taskId) return;
    this.set({
      detail: { taskId: line.task.id, task: null, activity: null, error: null, scroll: 0 },
    });
    void this.loadDetail(line.task.id);
  }

  private info(key: string, values?: Record<string, unknown>): void {
    this.set({ message: { text: this.t(key, values), tone: 'info', retry: false } });
  }

  // ------------------------------------------------------------------------------------------
  // Keys

  /** Every keypress, from Ink's `useInput`. */
  key(input: string, key: KeyInfo): void {
    if (this.closed) return;
    if (key.ctrl && input === 'c') {
      this.quit();
      return;
    }
    if (this.typeahead !== null) {
      this.typeahead.push({ input, key });
      return;
    }
    const mode = this.state.mode;
    switch (mode.kind) {
      case 'edit':
      case 'draft':
        this.keyTitle(mode, input, key);
        return;
      case 'date':
        this.keyDate(mode, input, key);
        return;
      case 'tag':
      case 'group':
      case 'org':
      case 'orgGroup':
        this.keyPicker(mode, input, key);
        return;
      case 'orgConfirm':
        this.keyOrgConfirm(mode, input, key);
        return;
      case 'search':
        this.keySearch(mode, input, key);
        return;
      case 'help':
        this.keyHelp(mode, input, key);
        return;
      case 'navigate':
        this.keyNavigate(input, key);
    }
  }

  private keyNavigate(input: string, key: KeyInfo): void {
    if (this.state.goPending) {
      this.clearTimer(this.goTimer);
      this.set({ goPending: false });
      const view = GO_KEYS[input];
      if (view !== undefined && !key.ctrl && !key.meta) void this.setView(view);
      const index = goViewIndex(input, key);
      if (index !== null) {
        const saved = this.state.views[index];
        if (saved === undefined) this.info('msg.noView', { n: index + 1 });
        else void this.openView(saved.id);
      }
      return;
    }
    const command = commandFor(input, key);
    // Any key acknowledges a notice; an error with a retry stays until `r` or Esc.
    if (command !== null && this.state.message !== null && !this.state.message.retry) {
      this.set({ message: null });
    }
    if (command !== null) this.run(command, input);
  }

  /** Runs a Navigate-mode command (the `KEYMAP` ids). */
  run(command: CommandId, input = ''): void {
    switch (command) {
      case 'down':
        this.select(stepSelection(this.state.lines, this.state.selected, 1));
        return;
      case 'up':
        this.select(stepSelection(this.state.lines, this.state.selected, -1));
        return;
      case 'first':
        this.select(stepSelection(this.state.lines, this.state.selected, -this.state.lines.length));
        return;
      case 'last':
        this.select(stepSelection(this.state.lines, this.state.selected, this.state.lines.length));
        return;
      case 'scrollDown':
      case 'scrollUp': {
        const detail = this.state.detail;
        const delta = command === 'scrollDown' ? this.pageSize : -this.pageSize;
        if (detail !== null) {
          this.set({ detail: { ...detail, scroll: Math.max(0, detail.scroll + delta) } });
        } else this.select(stepSelection(this.state.lines, this.state.selected, delta));
        return;
      }
      case 'collapse':
        this.toggleOpen(false);
        return;
      case 'expand':
        this.toggleOpen(true);
        return;
      case 'edit':
        this.startEdit();
        return;
      case 'newBelow':
        this.startDraft('below');
        return;
      case 'newAbove':
        this.startDraft('above');
        return;
      case 'subtask':
        this.startDraft('subtask');
        return;
      case 'complete':
        this.toggleComplete();
        return;
      case 'date':
      case 'tag':
      case 'move':
        this.openPicker(command);
        return;
      case 'detail':
        this.toggleDetail();
        return;
      case 'description':
        void this.editDescription();
        return;
      case 'moveDown':
        this.moveSelected('down');
        return;
      case 'moveUp':
        this.moveSelected('up');
        return;
      case 'nextGroup':
        this.moveSelected('nextGroup');
        return;
      case 'prevGroup':
        this.moveSelected('prevGroup');
        return;
      case 'delete':
        this.deleteSelected();
        return;
      case 'undo':
        void this.undo();
        return;
      case 'redo':
        void this.redo();
        return;
      case 'search':
        this.set({ mode: { kind: 'search', input: lineInput(this.state.search?.query ?? '') } });
        return;
      case 'go':
        this.set({ goPending: true });
        this.goTimer = this.setTimer(() => this.set({ goPending: false }), GO_TIMEOUT_MS);
        return;
      case 'org': {
        const org = orgsInOrder(this.state.me)[Number(input) - 1];
        if (org !== undefined) void this.switchOrg(org);
        return;
      }
      case 'showCompleted':
        this.set({ showCompleted: !this.state.showCompleted }, true);
        if (this.state.view === 'everyone' || this.state.view === 'saved') void this.refresh();
        return;
      case 'retry':
        this.retry();
        return;
      case 'help':
        this.set({ mode: { kind: 'help', scroll: 0 } });
        return;
      case 'close':
        this.escape();
        return;
      case 'quit':
        this.quit();
        return;
    }
  }

  private escape(): void {
    // Esc also takes back a search still on its way.
    if (this.searchInFlight) {
      this.searchGeneration += 1;
      this.searchInFlight = false;
    }
    if (this.state.message !== null) {
      this.set({ message: null });
      this.failed = null;
      return;
    }
    if (this.state.detail !== null) {
      this.set({ detail: null });
      return;
    }
    if (this.state.view === 'search') void this.setView(this.state.listView);
  }

  private retry(): void {
    const failed = this.failed;
    this.failed = null;
    this.set({ message: null });
    if (this.state.connection === 'offline') this.reconnectFn();
    if (failed !== null) void failed();
    else void this.refresh();
  }

  // ------------------------------------------------------------------------------------------
  // Views and orgs

  async setView(view: ListView): Promise<void> {
    if (view === 'saved') {
      // Back from search to the view it came from.
      if (this.state.savedViewId !== null) await this.openView(this.state.savedViewId);
      return;
    }
    if (view === 'everyone' && this.state.org.isPersonal) {
      this.info('msg.everyonePersonal');
      return;
    }
    const needsFetch = view === 'everyone' && this.state.everyone === null;
    this.searchGeneration += 1;
    this.preferFirst = true;
    this.set(
      {
        view,
        listView: view,
        savedViewId: null,
        viewTasks: null,
        search: null,
        mode: { kind: 'navigate' },
      },
      true,
    );
    if (needsFetch || view === 'everyone') await this.refresh();
  }

  /** Opens one of the org's views (ADR 0073 B12); its rows load with the refresh. */
  async openView(viewId: string): Promise<void> {
    this.searchGeneration += 1;
    this.preferFirst = true;
    const same = this.state.savedViewId === viewId;
    this.set(
      {
        view: 'saved',
        listView: 'saved',
        savedViewId: viewId,
        ...(same ? {} : { viewTasks: null }),
        search: null,
        mode: { kind: 'navigate' },
      },
      true,
    );
    await this.refresh();
  }

  async switchOrg(org: Org): Promise<void> {
    if (org.id === this.state.org.id) return;
    this.orgGeneration += 1;
    this.searchGeneration += 1;
    // A change that failed in the other org is not retried here.
    this.failed = null;
    this.typeahead = null;
    this.typeaheadOwner += 1;
    // Views are per org: a view stays only when it's a built-in one the new org has.
    const view: BuiltinView =
      (this.state.listView === 'everyone' && org.isPersonal) || this.state.listView === 'saved'
        ? 'my'
        : this.state.listView;
    this.collapsed.clear();
    this.expanded.clear();
    this.keep.clear();
    this.set(
      {
        org,
        view,
        listView: view,
        list: null,
        tags: [],
        members: null,
        everyone: null,
        views: [],
        savedViewId: null,
        viewTasks: null,
        search: null,
        selected: null,
        detail: null,
        mode: { kind: 'navigate' },
        message: null,
      },
      true,
    );
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    await this.loadOrg(org);
  }

  // ------------------------------------------------------------------------------------------
  // Collapse and expand

  private toggleOpen(open: boolean): void {
    const line = this.selectedLine();
    if (line?.kind === 'group') {
      if (line.collapsed === !open) return;
      this.setCollapsed(line.group.id, !open);
      return;
    }
    if (line?.kind === 'upcoming') {
      if (line.collapsed === !open) return;
      if (open) this.upcomingOpen.add(this.state.org.id);
      else this.upcomingOpen.delete(this.state.org.id);
      this.set({}, true);
      return;
    }
    if (line?.kind !== 'task') return;
    if (open && line.expanded) {
      // → on an expanded parent selects its first subtask (02 §6).
      this.select(stepSelection(this.state.lines, line.key, 1));
      return;
    }
    if (!open && !line.expanded && line.task.parentId !== null && line.depth > 0) {
      // ← on a subtask selects its parent.
      this.select(line.task.parentId);
      return;
    }
    if (this.state.view !== 'my' || !line.hasChildren || line.expanded === open) return;
    this.setExpanded(line.task.id, open);
  }

  private setCollapsed(groupId: string, collapsed: boolean): void {
    this.collapsed.set(groupId, collapsed);
    this.set({}, true);
    void this.persist(() =>
      unwrap(
        this.api.PATCH('/api/v1/groups/{id}', {
          params: { path: { id: groupId } },
          body: { collapsed },
        }),
      ),
    );
  }

  private setExpanded(taskId: string, open: boolean): void {
    this.expanded.set(taskId, open);
    this.set({}, true);
    const params = { params: { path: { id: taskId } } };
    void this.persist(() =>
      open
        ? unwrap(this.api.PUT('/api/v1/tasks/{id}/expanded', params))
        : unwrap(this.api.DELETE('/api/v1/tasks/{id}/expanded', params)),
    );
  }

  /**
   * View state saved for the user (the web shows the same collapse state). A grant that may
   * not write keeps it for this session only.
   */
  private async persist(exec: () => Promise<unknown>): Promise<void> {
    try {
      await this.ctx(exec);
    } catch (error) {
      if (error instanceof RoosterApiError && error.status === 403) return;
      const text = await this.describe(error);
      this.set({
        message: { text: this.t('error.save', { message: text }), tone: 'error', retry: false },
      });
    }
  }

  // ------------------------------------------------------------------------------------------
  // Title editing and creating

  private startEdit(): void {
    const line = this.selectedTask();
    if (line === undefined) {
      const selected = this.selectedLine();
      if (selected?.kind === 'group' || selected?.kind === 'upcoming') {
        this.toggleOpen(selected.collapsed);
      }
      return;
    }
    // The edit buffer is drawn to the terminal, so it starts from the cleaned title; an
    // unchanged buffer still compares equal and sends nothing.
    const title = clean(line.task.title).replace(/\s+/g, ' ');
    this.set({
      mode: { kind: 'edit', taskId: line.task.id, input: lineInput(title), original: title },
    });
  }

  private startDraft(where: 'below' | 'above' | 'subtask'): void {
    const s = this.state;
    if (s.list === null) return;
    if (s.view === 'search') {
      this.info('msg.noAddInSearch');
      return;
    }
    const target = this.withViewTags(createTarget(s.view, s.lines, s.list, s.selected, where));
    if (target === null) return;
    const group = target.expandGroup === undefined ? undefined : s.list.groups[target.expandGroup];
    if (group !== undefined && (this.collapsed.get(group.id) ?? group.collapsed)) {
      // The new row shows in its group: open it, as the web does, for this and later sessions.
      this.setCollapsed(group.id, false);
    }
    if (target.expandTask !== undefined && !this.expandedIds(s.list).includes(target.expandTask)) {
      // The new subtask shows under its parent, as on the web (Tab+S expands the parent).
      this.setExpanded(target.expandTask, true);
    }
    this.set({ mode: { kind: 'draft', target, input: lineInput() } });
  }

  /** A task typed in a view gets the view's tags (ADR 0073 B6), so it shows there. */
  private withViewTags(target: CreateTarget | null): CreateTarget | null {
    const view = this.savedRows(this.state)?.view;
    if (target === null || view === undefined) return target;
    const tags = viewQuery(view).tags;
    return tags.length === 0 ? target : { ...target, body: { ...target.body, tagIds: [...tags] } };
  }

  private keyTitle(
    mode: Extract<Mode, { kind: 'edit' | 'draft' }>,
    input: string,
    key: KeyInfo,
  ): void {
    const result = editLine(mode.input, input, key);
    if (result.kind === 'change') {
      this.set({ mode: { ...mode, input: result.input } });
      return;
    }
    if (result.kind === 'ignored') return;
    // Enter and Esc both commit, as on the web (02 §3.5); Enter on a draft opens the next one.
    const title = mode.input.value.trim();
    this.set({ mode: { kind: 'navigate' } });
    if (mode.kind === 'edit') {
      if (title === '') {
        this.info('msg.emptyTitle');
        return;
      }
      if (title === mode.original) return;
      const { taskId, original } = mode;
      const task = this.findTask(taskId);
      void this.mutate(() => this.patchTask(taskId, { title }).then(() => {}), {
        ...(task === undefined ? {} : { local: this.localTask(task, { title }) }),
        onSuccess: () =>
          this.pushUndo({
            undo: () => this.patchTask(taskId, { title: original }).then(() => {}),
            redo: () => this.patchTask(taskId, { title }).then(() => {}),
          }),
      });
      return;
    }
    if (title === '') return;
    // Typing on while the task is saved goes into the next draft, never into shortcuts.
    const owner = ++this.typeaheadOwner;
    this.typeahead = [];
    void this.create(mode.target, title, result.kind === 'submit').then((ok) =>
      this.flushTypeahead(ok, owner),
    );
  }

  /**
   * Replays the keys typed while a draft was saved: into the next draft (Enter), or as
   * commands after Esc. When the save failed they are dropped, since in Navigate mode a typed
   * title would run as shortcuts (`q` quits).
   */
  private flushTypeahead(saved: boolean, owner: number): void {
    // An org switch (or a newer save) took over meanwhile: its buffer is not ours.
    if (owner !== this.typeaheadOwner) return;
    const keys = this.typeahead ?? [];
    this.typeahead = null;
    if (!saved) return;
    for (const { input, key } of keys) this.key(input, key);
  }

  private async create(target: CreateTarget, title: string, again: boolean): Promise<boolean> {
    const orgId = this.state.org.id;
    const generation = this.orgGeneration;
    let created: Task | undefined;
    const ok = await this.mutate(
      async () => {
        created = await unwrap(
          this.api.POST('/api/v1/orgs/{orgId}/tasks', {
            params: { path: { orgId } },
            body: { title, parse: true, ...target.body },
          }),
        );
        this.touchTask(created);
        // A task that went to a collapsed Upcoming isn't shown: the selection stays.
        const shown = this.state.lines.some((line) => line.key === created?.id);
        if (generation === this.orgGeneration && shown) this.select(created.id);
      },
      {
        done: () =>
          created !== undefined && this.leftForUpcoming(created)
            ? this.upcomingNotice(created)
            : undefined,
        onSuccess: () => {
          const id = created?.id;
          if (id === undefined) return;
          this.pushUndo({
            undo: () => this.deleteTask(id),
            redo: () => this.restoreTask(id),
          });
        },
      },
    );
    if (!ok || generation !== this.orgGeneration) return false;
    if (!again || created === undefined || this.state.mode.kind !== 'navigate') return true;
    // Rapid entry: the next draft goes below the task just added (02 §3.4). One that went to
    // Upcoming isn't in its group's rows, so the next draft stays where its draft was, after it.
    const s = this.state;
    if (s.list === null) return true;
    const placement = created.placement;
    // A view whose filters the new task doesn't match (an undated one in a view of today's
    // tasks) no longer shows it: the next draft stays where this one was, for the same person.
    const filteredOut = s.view === 'saved' && !s.lines.some((line) => line.key === created?.id);
    const next = filteredOut
      ? target
      : placement !== null && this.leftForUpcoming(created)
        ? {
            anchorKey: target.anchorKey,
            placement: target.placement,
            depth: target.depth,
            body: { groupId: placement.groupId, afterId: created.id },
          }
        : this.withViewTags(createTarget(s.view, s.lines, s.list, created.id, 'below'));
    if (next !== null) this.set({ mode: { kind: 'draft', target: next, input: lineInput() } });
    return true;
  }

  // ------------------------------------------------------------------------------------------
  // Completing, deleting, moving

  private toggleComplete(): void {
    const line = this.selectedTask();
    if (line === undefined) return;
    const task = line.task;
    const completed = task.completedAt === null;
    const title = clean(task.title);
    // A repeating task's next instance (ADR 0049 §1.4); undoing the completion reopens the task
    // and moves that instance to Trash (§1.6), so undo and redo never leave two open instances.
    let next: Task | null = null;
    const send = async () => {
      next = await this.complete(task.id, completed);
    };
    void this.mutate(send, {
      local: {
        apply: () => {
          if (completed) this.holdCompleted(task.id);
          this.touchTask({ ...task, completedAt: completed ? this.deps.now() : null });
        },
        revert: () => {
          this.keep.delete(task.id);
          this.touchTask(task);
        },
      },
      done: () => {
        const shown: Task | null = next;
        if (shown === null || shown.dueDate === null) {
          return this.t(completed ? 'toast.completed' : 'toast.reopened', { title });
        }
        return this.t('toast.completedNext', { title, due: this.dueText(shown) });
      },
      onSuccess: () =>
        this.pushUndo({
          undo: async () => {
            await this.complete(task.id, !completed);
            const created: Task | null = next;
            if (created !== null) {
              await this.deleteTask(created.id);
              next = null;
            }
          },
          redo: send,
        }),
    });
  }

  /** A due date as the rows show it ("Fri", "Tomorrow 09:00"). */
  private dueText(task: Pick<Task, 'dueDate' | 'dueTime' | 'dueTz' | 'startDate'>): string {
    return dueLabel({ ...task, completedAt: null }, this.state.dates)?.text ?? '';
  }

  /** The web keeps a completed row in place for `completeHideMs` (D-09); 0 keeps it for the session. */
  private holdCompleted(taskId: string): void {
    this.keep.add(taskId);
    const ms = this.state.me.prefs.completeHideMs;
    if (ms <= 0) return;
    this.setTimer(() => {
      this.keep.delete(taskId);
      this.set({}, true);
    }, ms);
  }

  private deleteSelected(): void {
    const line = this.selectedTask();
    if (line === undefined) return;
    const id = line.task.id;
    const title = clean(line.task.title);
    void this.mutate(() => this.deleteTask(id), {
      done: this.t('toast.deleted', { title }),
      onSuccess: () =>
        this.pushUndo({ undo: () => this.restoreTask(id), redo: () => this.deleteTask(id) }),
    });
  }

  private moveSelected(direction: MoveDirection): void {
    const line = this.selectedTask();
    const list = this.state.list;
    if (line === undefined || list === null) return;
    if (this.state.view !== 'my') {
      this.info('msg.sortedView');
      return;
    }
    if (this.inUpcomingSection(line)) {
      this.info('msg.upcomingNoMove');
      return;
    }
    // Moves step over the rows the groups show; Upcoming tasks aren't among them.
    const upcoming = upcomingIn({ dates: this.state.dates, keep: this.keep });
    const visible = (t: Task) =>
      (t.completedAt === null || this.state.showCompleted || this.keep.has(t.id)) && !upcoming(t);
    const plan = planMove(list, line.task.id, direction, visible);
    if (plan === null) {
      if (
        line.task.placement === null &&
        (direction === 'nextGroup' || direction === 'prevGroup')
      ) {
        this.info('msg.subtaskGroup');
      }
      return;
    }
    const back = restorePlan(list, line.task.id);
    const id = line.task.id;
    void this.mutate(() => this.sendMove(id, plan), {
      onSuccess: () => {
        if (back !== null) {
          this.pushUndo({
            undo: () => this.sendMove(id, back),
            redo: () => this.sendMove(id, plan),
          });
        }
      },
    });
  }

  // ------------------------------------------------------------------------------------------
  // Undo and redo (02 §3.7): inverse REST calls, kept for this session only

  async undo(): Promise<void> {
    const entry = this.undoStack.pop();
    if (entry === undefined) {
      this.info('msg.nothingToUndo');
      return;
    }
    await this.mutate(entry.undo, {
      done: this.t('toast.undone'),
      undoable: false,
      onSuccess: () => this.redoStack.push(entry),
    });
  }

  async redo(): Promise<void> {
    const entry = this.redoStack.pop();
    if (entry === undefined) {
      this.info('msg.nothingToRedo');
      return;
    }
    await this.mutate(entry.redo, {
      done: this.t('toast.redone'),
      undoable: false,
      onSuccess: () => this.undoStack.push(entry),
    });
  }

  // ------------------------------------------------------------------------------------------
  // Pickers: date, tag, group

  private openPicker(command: 'date' | 'tag' | 'move'): void {
    const line = this.selectedTask();
    if (line === undefined) return;
    const taskId = line.task.id;
    if (command === 'move' && line.task.placement === null) {
      this.info('msg.notInMyList');
      return;
    }
    if (command === 'move' && this.inUpcomingSection(line)) {
      this.info('msg.upcomingNoMove');
      return;
    }
    const kind = command === 'move' ? 'group' : command;
    this.set({
      mode:
        kind === 'date'
          ? { kind, taskId, input: lineInput(), choice: 0, error: null }
          : { kind, taskId, input: lineInput(), choice: 0 },
    });
  }

  /** The phrase of a date suggestion, in the user's language (parsed like typed text). */
  dateSuggestions(): { id: DateSuggestion; phrase: string }[] {
    return DATE_SUGGESTIONS.map((id) => ({ id, phrase: this.t(`date.${id}`) }));
  }

  /**
   * What `phrase` does to the task, or an error message: a date or recurrence phrase ("fri
   * 14:00", "every mon", "none") and any reminder tokens ("!1h", "!due"; 02 §8.1).
   */
  previewDate(taskId: string, phrase: string): DatePreview | { error: string } {
    const task = this.findTask(taskId);
    if (task === undefined) return { error: this.t('msg.taskGone') };
    const { phrase: rest, offsets } = splitReminderTokens(phrase);
    let due: DueChange | null = null;
    if (isNone(rest)) due = { ...NO_DUE };
    else if (rest !== '') {
      try {
        due = withLocale(this.deps.locale, () =>
          applyDueFlags(task, { due: rest }, this.state.me, this.deps.now()),
        );
      } catch (error) {
        // The CLI's own message names the `--due` flag; here it is the picker's.
        if (error instanceof CliError && error.exitCode === EXIT.conflict) {
          return { error: this.t('date.invalid', { phrase: clean(rest) }) };
        }
        return { error: error instanceof Error ? clean(error.message) : String(error) };
      }
      if (due === null) return { error: this.t('date.invalid', { phrase: clean(rest) }) };
    }
    if (due === null && offsets.length === 0) {
      return { error: this.t('date.invalid', { phrase: clean(phrase) }) };
    }
    // A relative reminder needs a due date to count back from (`422 reminder_needs_due`).
    if (offsets.length > 0 && (due ?? task).dueDate === null) {
      return { error: this.t('date.reminderNeedsDue') };
    }
    return { due, offsets };
  }

  private keyDate(mode: Extract<Mode, { kind: 'date' }>, input: string, key: KeyInfo): void {
    const suggestions = this.dateSuggestions();
    if (key.downArrow || key.upArrow) {
      const delta = key.downArrow ? 1 : -1;
      const choice = (mode.choice + delta + suggestions.length) % suggestions.length;
      this.set({ mode: { ...mode, choice, error: null } });
      return;
    }
    const result = editLine(mode.input, input, key);
    if (result.kind === 'change') {
      this.set({ mode: { ...mode, input: result.input, error: null } });
      return;
    }
    if (result.kind === 'cancel') {
      this.set({ mode: { kind: 'navigate' } });
      return;
    }
    if (result.kind !== 'submit') return;
    const typed = mode.input.value.trim();
    const phrase = typed !== '' ? typed : (suggestions[mode.choice]?.phrase ?? '');
    const preview = this.previewDate(mode.taskId, phrase);
    if ('error' in preview) {
      this.set({ mode: { ...mode, error: preview.error } });
      return;
    }
    this.set({ mode: { kind: 'navigate' } });
    const task = this.findTask(mode.taskId);
    if (task === undefined) return;
    this.applyDate(task, preview);
  }

  /**
   * Sends a date picker change: the due unit (and rule), then the reminders. Undo restores the
   * due unit and rule as they were and removes the reminders this change created.
   */
  private applyDate(task: Task, preview: DatePreview): void {
    const before: DueChange = {
      dueDate: task.dueDate,
      dueTime: task.dueTime,
      dueTz: task.dueTz,
      startDate: task.startDate,
      recurrence: task.recurrence ?? null,
      recurrenceBasis: task.recurrence ? (task.recurrenceBasis ?? 'due') : null,
    };
    const after = preview.due;
    const { offsets } = preview;
    const id = task.id;
    // Clearing the date clears the rule on the server (ADR 0049 §1.8); show that at once.
    const shown: Partial<Task> | null =
      after === null
        ? null
        : after.dueDate === null
          ? { ...after, recurrence: null, recurrenceBasis: null }
          : after;
    let created: string[] = [];
    const send = async () => {
      if (after !== null) await this.patchTask(id, { ...after });
      created = await this.addReminders(id, offsets);
    };
    const wasUpcoming = inUpcoming(task, this.state.dates);
    void this.mutate(send, {
      ...(shown === null ? {} : { local: this.localTask(task, shown) }),
      // A date that sends the task to Upcoming takes it out of its group: say where it went.
      done: () => {
        const saved = this.findTask(id);
        return saved !== undefined && !wasUpcoming && this.leftForUpcoming(saved)
          ? this.upcomingNotice(saved)
          : undefined;
      },
      onSuccess: () =>
        this.pushUndo({
          // The same writes in the same order on every attempt, so a retry (`r`) after a failed
          // PATCH replays the DELETEs under their own keys (ADR 0047): `created` is forgotten
          // only once the whole undo has gone through.
          undo: async () => {
            await this.removeReminders(id, created);
            if (after !== null) await this.patchTask(id, { ...before });
            created = [];
          },
          redo: send,
        }),
    });
  }

  /** The picker's options for the current filter text. */
  pickerOptions(mode: PickerMode): PickerOption[] {
    const query = mode.input.value.trim().toLocaleLowerCase();
    const matches = (name: string) => query === '' || name.toLocaleLowerCase().includes(query);
    if (mode.kind === 'tag') {
      const collator = new Intl.Collator(this.deps.locale, { sensitivity: 'base' });
      const task = this.findTask(mode.taskId);
      const options: PickerOption[] = [...this.state.tags]
        .sort((a, b) => collator.compare(a.name, b.name) || compareKeys(a.id, b.id))
        .filter((tag) => matches(tag.name))
        .map((tag) => ({
          id: tag.id,
          label: clean(tag.name),
          color: tag.color,
          checked: task?.tagIds.includes(tag.id) ?? false,
        }));
      const exact = this.state.tags.some((tag) => tag.name.toLocaleLowerCase() === query);
      const name = mode.input.value.trim().replace(/^#/, '');
      if (name !== '' && !exact) {
        options.push({ id: null, label: clean(name), color: null, checked: false });
      }
      return options;
    }
    if (mode.kind === 'org') {
      const from = this.findTask(mode.taskId)?.orgId ?? this.state.org.id;
      return orgsInOrder(this.state.me)
        .filter((org) => org.id !== from && matches(org.name))
        .map((org) => ({ id: org.id, label: clean(org.name), color: null, checked: false }));
    }
    if (mode.kind === 'orgGroup') {
      return pickerGroups(mode.groups ?? [])
        .filter((group) => matches(group.name))
        .map((group) => ({ id: group.id, label: clean(group.name), color: null, checked: false }));
    }
    const list = this.state.list;
    if (list === null) return [];
    const current = this.findTask(mode.taskId)?.placement?.groupId;
    const options: PickerOption[] = pickerGroups(Object.values(list.groups))
      .filter((group) => matches(group.name))
      .map((group) => ({
        id: group.id,
        label: clean(group.name),
        color: null,
        checked: group.id === current,
      }));
    // ADR 0072: the way on to the other orgs, last.
    const other = this.t('picker.otherOrg');
    if (this.state.me.orgs.length > 1 && matches(other)) {
      options.push({ id: null, label: other, color: null, checked: false, action: 'otherOrg' });
    }
    return options;
  }

  private keyPicker(mode: PickerMode, input: string, key: KeyInfo): void {
    const options = this.pickerOptions(mode);
    if (key.downArrow || key.upArrow) {
      if (options.length === 0) return;
      const delta = key.downArrow ? 1 : -1;
      this.set({
        mode: { ...mode, choice: (mode.choice + delta + options.length) % options.length },
      });
      return;
    }
    // "Move to…" has digit shortcuts while the filter is empty (02 §5).
    if (mode.kind !== 'tag' && mode.input.value === '' && /^[1-9]$/.test(input) && !key.ctrl) {
      const option = options[Number(input) - 1];
      if (option !== undefined) this.pick(mode, option);
      return;
    }
    const result = editLine(mode.input, input, key);
    if (result.kind === 'change') {
      this.set({ mode: { ...mode, input: result.input, choice: 0 } });
      return;
    }
    if (result.kind === 'cancel') {
      this.set({ mode: { kind: 'navigate' } });
      return;
    }
    if (result.kind !== 'submit') return;
    const option = options[Math.min(mode.choice, options.length - 1)];
    if (option === undefined) return;
    this.pick(mode, option);
  }

  private pick(mode: PickerMode, option: PickerOption): void {
    const task = this.findTask(mode.taskId);
    if (task === undefined) {
      this.set({ mode: { kind: 'navigate' } });
      return;
    }
    const id = task.id;
    if (option.action === 'otherOrg') {
      this.set({ mode: { kind: 'org', taskId: id, input: lineInput(), choice: 0 } });
      return;
    }
    if (mode.kind === 'org') {
      const org = this.state.me.orgs.find((o) => o.id === option.id);
      if (org === undefined) return;
      this.set({
        mode: {
          kind: 'orgGroup',
          taskId: id,
          org,
          groups: null,
          error: null,
          input: lineInput(),
          choice: 0,
        },
      });
      void this.loadOrgGroups(id, org);
      return;
    }
    if (mode.kind === 'orgGroup') {
      this.set({ mode: { kind: 'navigate' } });
      if (option.id !== null) void this.prepareOrgMove(task, mode.org, option.id);
      return;
    }
    if (mode.kind === 'group') {
      this.set({ mode: { kind: 'navigate' } });
      const groupId = option.id;
      const list = this.state.list;
      if (groupId === null || list === null || task.placement?.groupId === groupId) return;
      const first = tasksInGroup(list, groupId).find((t) => t.completedAt === null);
      const plan: MovePlan = {
        kind: 'move',
        body: first === undefined ? { groupId } : { groupId, afterId: null, beforeId: first.id },
      };
      const back = restorePlan(list, id);
      void this.mutate(() => this.sendMove(id, plan), {
        done: this.t('toast.moved', { group: option.label }),
        onSuccess: () => {
          if (back !== null) {
            this.pushUndo({
              undo: () => this.sendMove(id, back),
              redo: () => this.sendMove(id, plan),
            });
          }
        },
      });
      return;
    }
    // Tags: the picker stays open, so several can be toggled (Esc closes it).
    this.set({ mode: { ...mode, input: lineInput(), choice: 0 } });
    if (option.id === null) {
      const name = option.label;
      const orgId = this.state.org.id;
      let tagId: string | undefined;
      void this.mutate(
        async () => {
          const tag = await unwrap(
            this.api.POST('/api/v1/orgs/{orgId}/tags', {
              params: { path: { orgId } },
              body: { name },
            }),
          );
          tagId = tag.id;
          this.set({ tags: [...this.state.tags, tag] });
          await this.setTag(id, tag.id, true);
        },
        {
          onSuccess: () => {
            const created = tagId;
            if (created === undefined) return;
            this.pushUndo({
              undo: () => this.setTag(id, created, false),
              redo: () => this.setTag(id, created, true),
            });
          },
        },
      );
      return;
    }
    const tagId = option.id;
    const on = !option.checked;
    void this.mutate(() => this.setTag(id, tagId, on), {
      local: this.localTask(task, {
        tagIds: on ? [...task.tagIds, tagId] : task.tagIds.filter((t) => t !== tagId),
      }),
      onSuccess: () =>
        this.pushUndo({
          undo: () => this.setTag(id, tagId, !on),
          redo: () => this.setTag(id, tagId, on),
        }),
    });
  }

  // ------------------------------------------------------------------------------------------
  // Moving to another organisation (ADR 0072): org, group, then a confirmation when needed

  /** My groups in the picked org, for the picker's group step. */
  private async loadOrgGroups(taskId: string, org: Org): Promise<void> {
    const current = () => {
      const mode = this.state.mode;
      return mode.kind === 'orgGroup' && mode.taskId === taskId && mode.org.id === org.id
        ? mode
        : null;
    };
    try {
      const list = await this.ctx(() =>
        unwrap(
          this.api.GET('/api/v1/orgs/{orgId}/my-list', { params: { path: { orgId: org.id } } }),
        ),
      );
      const mode = current();
      if (mode === null) return;
      const groups = pickerGroups(list.groups);
      // Enter takes the move's default: my first group after the Inbox.
      const first = groups.findIndex((group) => group.kind !== 'inbox');
      this.set({ mode: { ...mode, groups, choice: Math.max(0, first) } });
    } catch (error) {
      const text = await this.describe(error);
      const mode = current();
      if (mode !== null) this.set({ mode: { ...mode, error: text } });
    }
  }

  /** Asks the server what the move would share; confirms first when it shows others' content. */
  private async prepareOrgMove(task: Task, org: Org, groupId: string): Promise<void> {
    const generation = this.orgGeneration;
    let preview: { exposes: boolean; comments: number; attachments: number };
    try {
      preview = await this.ctx(() =>
        unwrap(
          this.api.GET('/api/v1/tasks/move-to-org/preview', {
            params: { query: { ids: task.id, orgId: org.id } },
          }),
        ),
      );
    } catch (error) {
      const text = await this.describe(error);
      if (generation !== this.orgGeneration || this.closed) return;
      this.set({
        message: { text: this.t('error.save', { message: text }), tone: 'error', retry: false },
      });
      return;
    }
    if (generation !== this.orgGeneration || this.closed) return;
    if (preview.exposes === true) {
      // Only when nothing else was started meanwhile.
      if (this.state.mode.kind !== 'navigate') return;
      this.set({
        mode: {
          kind: 'orgConfirm',
          taskId: task.id,
          org,
          groupId,
          comments: count(preview.comments) ?? 0,
          files: count(preview.attachments) ?? 0,
        },
      });
      return;
    }
    this.moveToOrg(this.findTask(task.id) ?? task, org, groupId);
  }

  /** "3 comments and 2 files by other people will be visible to members of …". */
  shareNotice(mode: Extract<Mode, { kind: 'orgConfirm' }>): string {
    const { comments, files } = mode;
    const content =
      comments > 0 && files > 0
        ? this.t('confirm.content.both', { comments, files })
        : comments > 0
          ? this.t('confirm.content.comments', { comments })
          : files > 0
            ? this.t('confirm.content.files', { files })
            : this.t('confirm.content.other');
    return this.t('confirm.share', { content, org: clean(mode.org.name) });
  }

  private keyOrgConfirm(
    mode: Extract<Mode, { kind: 'orgConfirm' }>,
    input: string,
    key: KeyInfo,
  ): void {
    // Sharing other people's words is a deliberate yes: only `y`, never a stray Enter.
    if (input === 'y' && !key.ctrl && !key.meta) {
      this.set({ mode: { kind: 'navigate' } });
      const task = this.findTask(mode.taskId);
      if (task !== undefined) this.moveToOrg(task, mode.org, mode.groupId);
      return;
    }
    if (key.escape || (input === 'n' && !key.ctrl && !key.meta)) {
      this.set({ mode: { kind: 'navigate' } });
    }
  }

  /**
   * Moves the task (and its subtasks) to `groupId` in `org`; it leaves the list at once. Undo
   * moves it back to where it was in its group and, for a subtask, under its old parent: best
   * effort, since others may have changed either meanwhile (ADR 0072 §20).
   */
  private moveToOrg(task: Task, org: Org, groupId: string): void {
    const id = task.id;
    const sourceOrgId = task.orgId;
    const parentId = task.parentId;
    const list = this.state.list;
    const back = list === null ? null : restorePlan(list, id);
    const place = back?.kind === 'move' ? back.body : null;
    const subtree = this.subtreeIds(id);
    const removed = [...subtree].flatMap((tid) => {
      const shown = this.findTask(tid);
      return shown === undefined ? [] : [shown];
    });
    const there = async () => {
      await unwrap(
        this.api.POST('/api/v1/tasks/move-to-org', {
          body: { ids: [id], orgId: org.id, groupId },
        }),
      );
      this.dropTasks(subtree);
    };
    const home = async () => {
      const send = (at: typeof place) =>
        unwrap(
          this.api.POST('/api/v1/tasks/move-to-org', {
            body: { ids: [id], orgId: sourceOrgId, ...(at ?? {}) },
          }),
        );
      let result: Awaited<ReturnType<typeof send>>;
      try {
        result = await send(place);
      } catch (error) {
        // The old group or neighbour is gone: my first group there will do.
        if (place === null || !isRefusal(error)) throw error;
        result = await send(null);
      }
      if (parentId !== null) {
        try {
          await this.patchTask(id, { parentId });
        } catch (error) {
          if (!isRefusal(error)) throw error;
        }
      }
      for (const moved of result.tasks) this.touchTask(moved);
    };
    void this.mutate(there, {
      done: this.t('toast.moved', { group: clean(org.name) }),
      local: { apply: () => this.dropTasks(subtree), revert: () => this.restoreTasks(removed) },
      onSuccess: () => this.pushUndo({ undo: home, redo: there }),
    });
  }

  // ------------------------------------------------------------------------------------------
  // Search

  private keySearch(mode: Extract<Mode, { kind: 'search' }>, input: string, key: KeyInfo): void {
    const result = editLine(mode.input, input, key);
    if (result.kind === 'change') {
      this.set({ mode: { ...mode, input: result.input } });
      this.clearTimer(this.searchTimer);
      const query = result.input.value;
      this.searchTimer = this.setTimer(() => void this.search(query), SEARCH_DEBOUNCE_MS);
      return;
    }
    if (result.kind === 'cancel') {
      this.clearTimer(this.searchTimer);
      this.searchGeneration += 1;
      this.set({ mode: { kind: 'navigate' } });
      if (this.state.view === 'search') void this.setView(this.state.listView);
      return;
    }
    if (result.kind === 'submit') {
      this.clearTimer(this.searchTimer);
      this.set({ mode: { kind: 'navigate' } });
      void this.search(mode.input.value);
    }
  }

  private async search(query: string): Promise<void> {
    const q = query.trim();
    const generation = ++this.searchGeneration;
    if (q === '') {
      if (this.state.view === 'search') {
        this.set({ view: this.state.listView, search: null }, true);
      }
      return;
    }
    const orgId = this.state.org.id;
    this.searchInFlight = true;
    try {
      const hits = await this.ctx(() => this.fetchSearch(orgId, q)).finally(() => {
        if (generation === this.searchGeneration) this.searchInFlight = false;
      });
      // A newer search, leaving search (Esc, a view) or another org made this answer stale.
      if (generation !== this.searchGeneration || orgId !== this.state.org.id) return;
      this.preferFirst = true;
      this.set({ view: 'search', search: { query: q, hits } }, true);
    } catch (error) {
      if (generation === this.searchGeneration) this.fail(error);
    }
  }

  // ------------------------------------------------------------------------------------------
  // Detail view and description

  private toggleDetail(): void {
    if (this.state.detail !== null) {
      this.set({ detail: null });
      return;
    }
    const line = this.selectedTask();
    if (line === undefined) return;
    this.set({
      detail: { taskId: line.task.id, task: null, activity: null, error: null, scroll: 0 },
    });
    void this.loadDetail(line.task.id);
  }

  /** `e`: the description in `$EDITOR` (through `launch.ts`, never a shell; ADR 0039 §8). */
  async editDescription(): Promise<void> {
    const line = this.selectedTask();
    if (line === undefined) return;
    const id = line.task.id;
    let before: string;
    try {
      const detail = await this.ctx(() =>
        unwrap(this.api.GET('/api/v1/tasks/{id}', { params: { path: { id } } })),
      );
      before = detail.description;
    } catch (error) {
      this.fail(error);
      return;
    }
    let after: string | undefined;
    try {
      after = await this.ctx(() => this.deps.editText(before));
    } catch (error) {
      const text = await this.describe(error);
      this.set({ message: { text, tone: 'error', retry: false } });
      return;
    }
    if (after === undefined) {
      this.info('msg.descriptionUnchanged');
      return;
    }
    const text = after;
    await this.mutate(() => this.patchTask(id, { description: text }).then(() => {}), {
      done: this.t('toast.description'),
      onSuccess: () =>
        this.pushUndo({
          undo: () => this.patchTask(id, { description: before }).then(() => {}),
          redo: () => this.patchTask(id, { description: text }).then(() => {}),
        }),
    });
  }

  // ------------------------------------------------------------------------------------------
  // Help

  private keyHelp(mode: Extract<Mode, { kind: 'help' }>, input: string, key: KeyInfo): void {
    const command = commandFor(input, key);
    if (command === 'help' || command === 'close' || command === 'quit') {
      this.set({ mode: { kind: 'navigate' } });
      return;
    }
    const step =
      command === 'down'
        ? 1
        : command === 'up'
          ? -1
          : command === 'scrollDown'
            ? this.pageSize
            : command === 'scrollUp'
              ? -this.pageSize
              : 0;
    if (step !== 0) this.set({ mode: { ...mode, scroll: Math.max(0, mode.scroll + step) } });
  }
}

export interface PickerOption {
  /** A tag, group or org id; null for "create this tag" and for an `action`. */
  id: string | null;
  label: string;
  color: string | null;
  checked: boolean;
  /** "Another organisation…" in the move picker (ADR 0072). */
  action?: 'otherOrg';
}

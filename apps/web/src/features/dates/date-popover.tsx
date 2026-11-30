import { diffDays, type IsoDate } from '@rooster/core/dates';
import { firstOccurrence } from '@rooster/core/recurrence';
import {
  Bell,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  type LucideIcon,
  Plus,
  Repeat,
  X,
} from 'lucide-react';
import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { PopoverProps as AriaPopoverProps } from 'react-aria-components';
import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/cn';
import type { Platform } from '../../lib/platform';
import { Button, iconStrokeWidth } from '../../ui/button';
import { IconButton } from '../../ui/icon-button';
import { Input } from '../../ui/input';
import { Kbd } from '../../ui/kbd';
import { Popover } from '../../ui/popover';
import { CalendarGrid, type PickMethod, type CalendarRange as Range } from './calendar-grid';
import { formatInstant, type LocalDue, toDueValue, toLocalDue, useDateText } from './date-text';
import { type ParsedDate, type ParsedRange, parsePickerInput, parseRangeInput } from './parser';
import {
  type QuickDateId,
  quickDateForEvent,
  quickDates,
  quickDateValue,
  reminderChord,
  repeatChord,
} from './quick-dates';
import { useRuleText } from './recurrence-text';
import { type RepeatChoice, RepeatSection, repeatChoiceOf, repeatFields } from './repeat-section';
import { parseTimeInput, TimeField } from './time-field';
import { type DueValue, sameDue, type ViewerDateContext } from './types';

/** 03 §3.4: the popover is 320 px wide with 12 px padding; tall sections scroll inside it. */
export const datePopoverClass = 'w-date-popover overflow-y-auto p-3';

/** A panel of the picker besides the date page (P10, ADR 0077). */
export type DateSection = 'repeat' | 'reminder';

type Page = 'date' | DateSection;

/** What the reminder slot gets from the picker (P10, 02 §7 item 5). */
export interface ReminderSlotProps {
  /** The due the reminders resolve against: the draft, or the task's value. */
  due: DueValue;
  /** Focus the panel's first control once the reminders are known. */
  autoFocus: boolean;
  /**
   * Saves the date draft now, without closing, so that a relative reminder added next
   * resolves against it (a reminder is its own op, sent at once).
   */
  applyDraft: () => void;
}

export interface DatePanelProps {
  /** The due value when the picker opened. */
  value: DueValue;
  ctx: ViewerDateContext;
  /** Commit and close: a new value, or null for "No date". */
  onCommit: (next: DueValue | null) => void;
  /** Esc: close without changes. */
  onCancel: () => void;
  /**
   * Reports the uncommitted draft while the Time sub-mode is in use, so a click
   * outside can commit it (02 §7). `undefined` means nothing is pending.
   */
  onDraftChange?: ((draft: DueValue | null | undefined) => void) | undefined;
  /** Focus the text input on mount (default true). */
  autoFocus?: boolean | undefined;
  /** Kitchen sink and tests: preset typed text. */
  defaultText?: string | undefined;
  /** Kitchen sink: open in range mode even without a start date. */
  defaultRangeMode?: boolean | undefined;
  /** Kitchen sink: force the key-hint platform. */
  platform?: Platform | undefined;
  /** P10: offer the "↻ Repeat" panel (single tasks; not the bulk bar). */
  repeatable?: boolean | undefined;
  /**
   * P10: the "🔔 Reminders" panel's content (the task's reminders and presets). Without it
   * the picker offers no reminders (the bulk bar, the kitchen sink's plain picker).
   */
  renderReminders?: ((slot: ReminderSlotProps) => ReactNode) | undefined;
  /**
   * P10: show only this panel, without the date page or "‹" (ADR 0077): the pane's Repeat
   * line and "Add reminder", the phone sheet's rows.
   */
  initialSection?: DateSection | undefined;
  /** P10: the viewer's next pending reminder, shown on the Reminders row. */
  nextReminderAt?: number | null | undefined;
  /** P10: saves a value without closing (see `ReminderSlotProps.applyDraft`). */
  onApply?: ((next: DueValue | null) => void) | undefined;
}

type RangeStep = 'start' | 'due';

/** The stored rule of a task, which a repeat draft is compared with. */
interface StoredRepeat {
  recurrence?: string | null | undefined;
  recurrenceBasis?: DueValue['recurrenceBasis'];
}

/**
 * A value with a repeat applied (P10): the stored rule for its date, or `recurrence: null` when
 * a stored repeat was removed. Without a repeat either way the fields are left out, so the
 * series is untouched.
 */
function applyRepeat(
  next: DueValue | null,
  stored: StoredRepeat,
  repeat: RepeatChoice | null,
  repeatable: boolean,
): DueValue | null {
  if (next === null || !next.dueDate || !repeatable) return next;
  const fields = repeat ? repeatFields(repeat, next.dueDate) : null;
  if (fields) return { ...next, ...fields };
  return stored.recurrence ? { ...next, recurrence: null, recurrenceBasis: null } : next;
}

interface DraftParts {
  stored: StoredRepeat;
  initial: LocalDue | null;
  initialStart: IsoDate | null;
  timezone: string;
  today: IsoDate;
  repeatable: boolean;
  date: IsoDate | null;
  time: string | null;
  /** The start date, while range mode holds one. */
  start: IsoDate | null;
  repeat: RepeatChoice | null;
}

/** What a draft stands for: undefined when nothing changed, null for "no date". */
function draftValue(d: DraftParts): DueValue | null | undefined {
  const date = d.date ?? (d.time ? d.today : null);
  const repeatOf = (day: IsoDate | null) => (d.repeat && day ? repeatFields(d.repeat, day) : null);
  const sameRepeat =
    !d.repeatable ||
    ((repeatOf(date)?.recurrence ?? null) === (d.stored.recurrence ?? null) &&
      (repeatOf(date)?.recurrenceBasis ?? null) ===
        (d.stored.recurrence ? (d.stored.recurrenceBasis ?? 'due') : null));
  // A start waiting for its due date only counts when the due date already fits.
  const start = date && d.start && diffDays(d.start, date) < 0 ? d.start : null;
  const unchanged =
    date === (d.initial?.date ?? null) &&
    d.time === (d.initial?.time ?? null) &&
    start === d.initialStart &&
    sameRepeat;
  if (unchanged) return undefined;
  return date
    ? applyRepeat(
        toDueValue({ date, time: d.time }, d.timezone, d.start),
        d.stored,
        d.repeat,
        d.repeatable,
      )
    : null;
}

/** What the text input holds: one date, or a start–due range. */
type Parsed = ({ kind: 'date' } & ParsedDate) | ({ kind: 'range' } & ParsedRange);

/**
 * The picker body (02 §7) without the overlay: text input with live preview, quick
 * chips with Alt chords, month calendar, and the "+ Time" / "+ Start date" footer.
 * `DatePopover` anchors it; the kitchen sink renders it statically.
 *
 * Repeat and Reminders (P10, ADR 0077) are panels: a summary row under the footer (or Alt+P,
 * Alt+R) swaps the date page for the panel, and "‹" or the chord again comes back. The date
 * page stays mounted meanwhile, so its draft survives. With `initialSection` the panel is shown
 * on its own. A repeat preset saves at once; Custom… is a draft saved by Done or a click outside.
 *
 * Range mode ("+ Start date", FR-DATE-2): the calendar picks two days, the start and
 * then the due date (reversed picks are swapped), shown with the days between tinted;
 * the second pick commits and closes. The input also takes a range ("oct 10 - 12",
 * "10–12 okt"). Removing the start date returns to a single date.
 */
export function DatePanel({
  value,
  ctx,
  onCommit,
  onCancel,
  onDraftChange,
  autoFocus = true,
  defaultText = '',
  defaultRangeMode,
  platform,
  repeatable = false,
  renderReminders,
  initialSection,
  nextReminderAt,
  onApply,
}: DatePanelProps) {
  const { t } = useTranslation('dates', { lng: ctx.locale });
  const text = useDateText(ctx);
  const ruleText = useRuleText(ctx);
  // The value this picker session started from (the caller may re-render underneath).
  const [initial] = useState(() => toLocalDue(value, ctx.timezone));
  const [initialStart] = useState(() =>
    initial && value.startDate && diffDays(value.startDate, initial.date) < 0
      ? value.startDate
      : null,
  );
  const [input, setInput] = useState(defaultText);
  const [draftDate, setDraftDate] = useState<IsoDate | null>(initial?.date ?? null);
  const [draftStart, setDraftStart] = useState<IsoDate | null>(initialStart);
  const [timeMode, setTimeMode] = useState(Boolean(initial?.time));
  const [timeText, setTimeText] = useState(initial?.time ?? '');
  const [timeAutoFocus, setTimeAutoFocus] = useState(false);
  const [rangeMode, setRangeMode] = useState(defaultRangeMode ?? Boolean(initialStart));
  /** Range mode: which end the next pick sets (02 §7, FR-DATE-2). */
  const [rangeStep, setRangeStep] = useState<RangeStep>('start');
  const [previewDate, setPreviewDate] = useState<IsoDate | null>(null);
  const [focusedDate, setFocusedDate] = useState<IsoDate>(
    initialStart ?? initial?.date ?? ctx.today,
  );
  const panelRef = useRef<HTMLDivElement>(null);
  const focusGridRef = useRef(false);
  // P10: the repeat draft. A preset follows the date; the stored rule is derived on commit.
  const [initialRepeat] = useState(() =>
    repeatable
      ? repeatChoiceOf(value.recurrence, value.recurrenceBasis, initial?.date ?? null)
      : null,
  );
  const [repeat, setRepeat] = useState<RepeatChoice | null>(initialRepeat);
  /** A panel shown alone has no date page to return to. */
  const alone = initialSection !== undefined;
  const [page, setPage] = useState<Page>(initialSection ?? 'date');
  /** The summary row to focus when a panel returns to the date page. */
  const returnFocus = useRef<DateSection | null>(null);
  const repeatRow = useRef<HTMLButtonElement>(null);
  const reminderRow = useRef<HTMLButtonElement>(null);

  const parseCtx = useMemo(
    () => ({
      today: ctx.today,
      locale: ctx.locale,
      weekStart: ctx.weekStart,
      dateFormat: ctx.dateFormat,
    }),
    [ctx.today, ctx.locale, ctx.weekStart, ctx.dateFormat],
  );
  /** undefined: nothing typed; null: not a date; otherwise a date or a range. */
  const parsed = useMemo((): Parsed | null | undefined => {
    if (!input.trim()) return undefined;
    const range = parseRangeInput(input, parseCtx);
    if (range) return { kind: 'range', ...range };
    const single = parsePickerInput(input, parseCtx);
    return single ? { kind: 'date', ...single } : null;
  }, [input, parseCtx]);
  const draftTime = timeMode ? parseTimeInput(timeText) : null;
  const timeInvalid = timeMode && timeText.trim() !== '' && draftTime === null;

  // Show the month of what is being typed.
  const parsedFocus = parsed ? (parsed.kind === 'range' ? parsed.start : parsed.date) : undefined;
  useEffect(() => {
    if (parsedFocus) setFocusedDate(parsedFocus);
  }, [parsedFocus]);

  // "+ Start date" moves focus to the calendar, where the start is picked.
  useEffect(() => {
    if (!rangeMode || !focusGridRef.current) return;
    focusGridRef.current = false;
    panelRef.current?.querySelector<HTMLElement>('[role="grid"] [tabindex="0"]')?.focus();
  }, [rangeMode]);

  const stored = useMemo(
    (): StoredRepeat => ({
      recurrence: value.recurrence,
      recurrenceBasis: value.recurrenceBasis,
    }),
    [value.recurrence, value.recurrenceBasis],
  );
  const withRepeat = (next: DueValue | null) => applyRepeat(next, stored, repeat, repeatable);
  /** The draft with another date or repeat: what saving now would send. */
  const draftWith = (date: IsoDate | null, nextRepeat: RepeatChoice | null) =>
    draftValue({
      stored,
      initial,
      initialStart,
      timezone: ctx.timezone,
      today: ctx.today,
      repeatable,
      date,
      time: draftTime,
      start: rangeMode ? draftStart : null,
      repeat: nextRepeat,
    });

  const draft = useMemo(
    () =>
      draftValue({
        stored,
        initial,
        initialStart,
        timezone: ctx.timezone,
        today: ctx.today,
        repeatable,
        date: draftDate,
        time: draftTime,
        start: rangeMode ? draftStart : null,
        repeat,
      }),
    [
      stored,
      initial,
      initialStart,
      ctx.timezone,
      ctx.today,
      repeatable,
      draftDate,
      draftTime,
      rangeMode,
      draftStart,
      repeat,
    ],
  );

  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft, onDraftChange]);

  const commitDraft = () => onCommit(draft === undefined ? value : draft);

  /** Whether a sub-mode keeps the picker open after a pick (02 §7). */
  const staysOpen = timeMode;

  /** Sets a date: commits and closes, unless a sub-mode keeps the picker open. */
  const pick = (date: IsoDate, options: { time?: string | null; commit?: boolean } = {}) => {
    if (rangeMode) {
      pickRangeEnd(date, options);
      return;
    }
    if (staysOpen && !options.commit) {
      setDraftDate(date);
      setFocusedDate(date);
      if (options.time) setTimeText(options.time);
      return;
    }
    const time = options.time ?? draftTime;
    onCommit(withRepeat(toDueValue({ date, time }, ctx.timezone)));
  };

  /** Range mode: the first pick sets the start, the second the due date (then commits). */
  const pickRangeEnd = (date: IsoDate, options: { time?: string | null; commit?: boolean }) => {
    setFocusedDate(date);
    if (rangeStep === 'start') {
      setDraftStart(date);
      setRangeStep('due');
      setPreviewDate(null);
      return;
    }
    const [start, due] =
      draftStart && diffDays(draftStart, date) > 0 ? [date, draftStart] : [draftStart, date];
    setRangeStep('start');
    if (staysOpen && !options.commit) {
      setDraftStart(start);
      setDraftDate(due);
      if (options.time) setTimeText(options.time);
      return;
    }
    const time = options.time ?? draftTime;
    onCommit(withRepeat(toDueValue({ date: due, time }, ctx.timezone, start)));
  };

  const pickQuick = (id: QuickDateId) => {
    const date = quickDateValue(id, ctx.today, ctx.weekStart);
    // "No date" clears the due date and with it the start date.
    if (date === null) onCommit(null);
    else pick(date);
  };

  const onPickDay = (date: IsoDate, method: PickMethod) =>
    pick(date, { commit: method === 'enter' && !rangeMode });

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (parsed === undefined) commitDraft();
    else if (parsed?.kind === 'range') {
      const time = parsed.time ?? draftTime;
      onCommit(withRepeat(toDueValue({ date: parsed.date, time }, ctx.timezone, parsed.start)));
    } else if (parsed) {
      // A single date keeps a start date that still comes before it.
      const time = parsed.time ?? draftTime;
      onCommit(
        withRepeat(
          toDueValue({ date: parsed.date, time }, ctx.timezone, rangeMode ? draftStart : null),
        ),
      );
    }
  };

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    // Alt+R and Alt+P (02 §7): open the panel, or go back to the date page.
    const chord: DateSection | null =
      renderReminders && reminderChord(event)
        ? 'reminder'
        : repeatable && repeatChord(event)
          ? 'repeat'
          : null;
    if (chord) {
      event.preventDefault();
      event.stopPropagation();
      togglePage(chord);
      return;
    }
    // The quick chips belong to the date page.
    if (page !== 'date') return;
    const quick = quickDateForEvent(event);
    if (!quick) return;
    event.preventDefault();
    event.stopPropagation();
    pickQuick(quick.id);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    // A combobox closing its suggestion list keeps the picker open.
    if ((event.target as HTMLElement).getAttribute('aria-expanded') === 'true') return;
    onCancel();
  };

  const startRangeMode = () => {
    focusGridRef.current = true;
    setRangeMode(true);
    setRangeStep('start');
    setDraftStart(null);
  };

  /** The first day a new series falls on, for a task without a date. */
  const firstDateOf = (choice: RepeatChoice): IsoDate | null => {
    const fromToday = repeatFields(choice, ctx.today);
    return fromToday
      ? firstOccurrence(fromToday.recurrence, fromToday.recurrenceBasis, ctx.today)
      : null;
  };

  /** A Custom… edit (P10): a draft. Without a date the series starts on its first occurrence. */
  const changeRepeat = (next: RepeatChoice) => {
    setRepeat(next);
    if (draftDate !== null) return;
    const first = firstDateOf(next);
    if (first) {
      setDraftDate(first);
      setFocusedDate(first);
    }
  };

  /** A preset or "Stop repeating": saved at once with the date draft, and the picker closes. */
  const chooseRepeat = (next: RepeatChoice | null) => {
    const saved = draftWith(draftDate ?? (next ? firstDateOf(next) : null), next);
    onCommit(saved === undefined ? value : saved);
  };

  const togglePage = (section: DateSection) => {
    if (page === section) back();
    else if (!alone) setPage(section);
  };

  const back = () => {
    if (alone || page === 'date') return;
    returnFocus.current = page;
    setPage('date');
  };

  // Back on the date page, focus returns to the row that opened the panel.
  useEffect(() => {
    if (page !== 'date' || !returnFocus.current) return;
    (returnFocus.current === 'repeat' ? repeatRow : reminderRow).current?.focus();
    returnFocus.current = null;
  }, [page]);

  const applyDraft = () => {
    if (draft !== undefined) onApply?.(draft);
  };

  const removeStart = () => {
    setRangeMode(false);
    setRangeStep('start');
    setDraftStart(null);
    setPreviewDate(null);
  };

  const selected = timeMode ? draftDate : (initial?.date ?? null);
  const range: Range | undefined = !rangeMode
    ? undefined
    : parsed?.kind === 'range'
      ? { start: parsed.start, end: parsed.date }
      : rangeStep === 'due'
        ? { start: draftStart, end: previewDate }
        : // Before a start is picked, the current due date shows as a single day.
          { start: draftStart ?? draftDate, end: draftStart ? draftDate : null };

  const status =
    parsed === null
      ? t('popover.invalid')
      : parsed?.kind === 'range'
        ? t('popover.preview', {
            date: text.range(text.short(parsed.start), text.short(parsed.date, parsed.time)),
          })
        : parsed
          ? t('popover.preview', { date: text.short(parsed.date, parsed.time) })
          : !rangeMode
            ? ''
            : rangeStep === 'due'
              ? t('startDate.pickDue')
              : draftStart && draftDate
                ? text.range(text.short(draftStart), text.short(draftDate, draftTime))
                : t('startDate.pickStart');

  const repeatDate = draftDate ?? initial?.date ?? ctx.today;
  const repeatStored = repeat ? repeatFields(repeat, repeatDate) : null;
  const repeatSummary = repeatStored
    ? ruleText(repeatStored.recurrence, repeatStored.recurrenceBasis)
    : '';
  const reminderSummary = nextReminderAt == null ? '' : formatInstant(nextReminderAt, ctx);

  const datePage = (
    <>
      <div className="flex flex-col gap-1">
        <Input
          aria-label={t('popover.inputLabel')}
          placeholder={t(rangeMode ? 'popover.rangePlaceholder' : 'popover.placeholder')}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={onInputKeyDown}
          autoFocus={autoFocus}
          aria-invalid={parsed === null || undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <p
          aria-live="polite"
          data-testid="date-picker-status"
          className={cn(
            'min-h-5 px-0.5 text-sm tabular-nums',
            parsed === null ? 'text-text-muted' : 'text-text-secondary',
          )}
        >
          {status}
        </p>
      </div>
      <fieldset className="grid grid-cols-2 gap-1.5">
        <legend className="sr-only">{t('popover.quick')}</legend>
        {quickDates.map((quick) => (
          <Button
            key={quick.id}
            variant="secondary"
            size="sm"
            onPress={() => pickQuick(quick.id)}
            className="[&>span]:w-full [&>span]:justify-between"
          >
            {t(`chip.${quick.id}`)}
            <Kbd shortcut={quick.shortcut} {...(platform ? { platform } : {})} />
          </Button>
        ))}
      </fieldset>
      <CalendarGrid
        ctx={ctx}
        selected={selected}
        range={range}
        onPreviewDateChange={rangeMode && rangeStep === 'due' ? setPreviewDate : undefined}
        focusedDate={focusedDate}
        onFocusedDateChange={setFocusedDate}
        onPick={onPickDay}
      />
      {/*
        The footer and the Repeat and Reminders rows stay in view (ADR 0077): when the window is
        too short for the whole page, the popover scrolls and the calendar passes behind them.
        The offset is the popover's padding: sticky insets count from its content box.
      */}
      <div className="sticky -bottom-3 z-10 -mx-3 -mb-3 flex flex-col gap-1 bg-bg-elevated px-3 pb-3">
        <div className="flex min-h-control items-center gap-2 border-t border-border pt-3">
          {timeMode ? (
            <TimeField
              ctx={ctx}
              value={timeText}
              onChange={setTimeText}
              onSubmit={commitDraft}
              onRemove={() => {
                setTimeMode(false);
                setTimeText('');
              }}
              isInvalid={timeInvalid}
              autoFocus={timeAutoFocus}
            />
          ) : (
            <Button
              variant="ghost"
              size="sm"
              icon={Plus}
              onPress={() => {
                setTimeMode(true);
                setTimeAutoFocus(true);
              }}
            >
              {t('time.add')}
            </Button>
          )}
          {rangeMode ? (
            <div className="ms-auto flex items-center gap-0.5">
              <CalendarRange
                className="size-4 shrink-0 text-text-muted"
                strokeWidth={iconStrokeWidth}
                aria-hidden
              />
              <span className="ps-1 text-sm text-text-secondary">{t('startDate.label')}</span>
              <IconButton
                size="sm"
                icon={X}
                aria-label={t('startDate.remove')}
                onPress={removeStart}
              />
            </div>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              icon={Plus}
              className="ms-auto"
              onPress={startRangeMode}
            >
              {t('startDate.add')}
            </Button>
          )}
        </div>
        {(repeatable || renderReminders) && (
          <div className="flex flex-col">
            {repeatable && (
              <SummaryRow
                ref={repeatRow}
                icon={Repeat}
                label={t('repeat.label')}
                value={repeatSummary}
                shortcut="Alt+P"
                platform={platform}
                onPress={() => setPage('repeat')}
                testId="repeat-row"
              />
            )}
            {renderReminders && (
              <SummaryRow
                ref={reminderRow}
                icon={Bell}
                label={t('reminder.label')}
                value={reminderSummary}
                shortcut="Alt+R"
                platform={platform}
                onPress={() => setPage('reminder')}
                testId="reminder-row"
              />
            )}
          </div>
        )}
      </div>
    </>
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: keyboard routing for the whole picker
    <div ref={panelRef} onKeyDown={onKeyDown} onKeyDownCapture={onKeyDownCapture}>
      {!alone && (
        <div className="flex flex-col gap-3" hidden={page !== 'date'} data-testid="date-page">
          {datePage}
        </div>
      )}
      {page === 'repeat' && repeatable && (
        <div className="flex flex-col gap-2" data-testid="repeat-panel">
          <PanelHeader
            icon={Repeat}
            title={t('repeat.label')}
            onBack={alone ? undefined : back}
            backLabel={t('popover.back')}
            action={
              repeat ? (
                <IconButton
                  size="sm"
                  icon={X}
                  aria-label={t('repeat.remove')}
                  onPress={() => chooseRepeat(null)}
                />
              ) : null
            }
          />
          <RepeatSection
            choice={repeat}
            dueDate={repeatDate}
            ctx={ctx}
            onChange={changeRepeat}
            onChoose={chooseRepeat}
            onDone={commitDraft}
            autoFocus
          />
        </div>
      )}
      {page === 'reminder' && renderReminders && (
        <div className="flex flex-col gap-2" data-testid="reminder-panel">
          <PanelHeader
            icon={Bell}
            title={t('reminder.label')}
            onBack={alone ? undefined : back}
            backLabel={t('popover.back')}
          />
          {renderReminders({
            due:
              draft === undefined ? value : (draft ?? { ...value, dueDate: null, dueTime: null }),
            autoFocus: true,
            applyDraft,
          })}
        </div>
      )}
    </div>
  );
}

interface SummaryRowProps {
  icon: LucideIcon;
  label: string;
  /** What is set ("Weekly on Wednesday"); empty when nothing is. */
  value: string;
  shortcut: string;
  platform: Platform | undefined;
  onPress: () => void;
  testId: string;
  ref: Ref<HTMLButtonElement>;
}

/** A date-page row that opens a panel (ADR 0077): icon, name, what is set, key hint, chevron. */
function SummaryRow({
  icon: Icon,
  label,
  value,
  shortcut,
  platform,
  onPress,
  testId,
  ref,
}: SummaryRowProps) {
  return (
    // A native button: React Aria's drops aria-keyshortcuts.
    <button
      type="button"
      ref={ref}
      onClick={onPress}
      aria-keyshortcuts={shortcut}
      data-testid={testId}
      className={cn(
        'flex h-control w-full cursor-default items-center gap-2 rounded-sm px-2 text-sm outline-none',
        'pointer-coarse:h-hit-touch hover:bg-bg-subtle active:bg-bg-muted',
        'outline-offset-2 focus-visible:outline-2 focus-visible:outline-border-focus',
      )}
    >
      <Icon className="size-4 shrink-0 text-text-muted" strokeWidth={iconStrokeWidth} aria-hidden />
      <span className="shrink-0 text-text">{label}</span>
      <span className="min-w-0 flex-1 truncate text-end text-text-secondary">{value}</span>
      {/* The name is what the row shows ("Repeat Weekly on Wednesday", WCAG 2.5.3); the key is
          in aria-keyshortcuts. */}
      <span aria-hidden className="contents">
        <Kbd shortcut={shortcut} {...(platform ? { platform } : {})} />
      </span>
      <ChevronRight
        className="size-4 shrink-0 text-icon-subtle rtl:rotate-180"
        strokeWidth={iconStrokeWidth}
        aria-hidden
      />
    </button>
  );
}

interface PanelHeaderProps {
  icon: LucideIcon;
  title: string;
  /** "‹" back to the date page; absent when the panel is shown on its own. */
  onBack: (() => void) | undefined;
  backLabel: string;
  action?: ReactNode;
}

function PanelHeader({ icon: Icon, title, onBack, backLabel, action }: PanelHeaderProps) {
  return (
    <div className="flex min-h-control-sm items-center gap-1">
      {onBack ? (
        <IconButton
          size="sm"
          icon={ChevronLeft}
          aria-label={backLabel}
          onPress={onBack}
          className="rtl:[&>svg]:rotate-180"
        />
      ) : (
        <Icon
          className="ms-1 size-4 shrink-0 text-text-muted"
          strokeWidth={iconStrokeWidth}
          aria-hidden
        />
      )}
      <h2 className="flex-1 ps-1 text-sm font-medium text-text">{title}</h2>
      {action}
    </div>
  );
}

export interface DatePopoverProps {
  /** The element the popover is anchored to (usually the `DateCell`). */
  triggerRef: RefObject<Element | null>;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  value: DueValue;
  /**
   * Called once per commit with the new value (null clears). Not called on Esc or
   * when the pick equals the current value. New times carry `dueTz = ctx.timezone`.
   */
  onChange: (next: DueValue | null) => void;
  ctx: ViewerDateContext;
  /** Defaults to below the anchor, right-aligned (the date column is on the right). */
  placement?: AriaPopoverProps['placement'] | undefined;
  /** P10: see `DatePanelProps`. */
  repeatable?: boolean | undefined;
  renderReminders?: DatePanelProps['renderReminders'];
  initialSection?: DateSection | undefined;
  nextReminderAt?: number | null | undefined;
}

/**
 * The anchored date picker (02 §7, 03 §3.4). Picking a day or chip, or Enter on a
 * valid phrase, commits and closes. With the Time sub-mode active, the picker stays
 * open and a click outside (or Enter) commits the draft. Esc never commits.
 */
export function DatePopover({
  triggerRef,
  isOpen,
  onOpenChange,
  value,
  onChange,
  ctx,
  placement = 'bottom end',
  repeatable,
  renderReminders,
  initialSection,
  nextReminderAt,
}: DatePopoverProps) {
  const { t } = useTranslation('dates', { lng: ctx.locale });
  const pending = useRef<DueValue | null | undefined>(undefined);

  const finish = (next: DueValue | null | undefined) => {
    pending.current = undefined;
    if (next !== undefined && !sameDue(next, value)) onChange(next);
    onOpenChange(false);
  };

  return (
    <Popover
      triggerRef={triggerRef}
      isOpen={isOpen}
      onOpenChange={(open) => (open ? onOpenChange(true) : finish(pending.current))}
      placement={placement}
      className={datePopoverClass}
      aria-label={t(
        initialSection === 'repeat'
          ? 'repeat.label'
          : initialSection === 'reminder'
            ? 'reminder.label'
            : 'popover.title',
      )}
    >
      <DatePanel
        value={value}
        ctx={ctx}
        onCommit={finish}
        onCancel={() => finish(undefined)}
        onDraftChange={(draft) => {
          pending.current = draft;
        }}
        repeatable={repeatable}
        renderReminders={renderReminders}
        initialSection={initialSection}
        nextReminderAt={nextReminderAt}
        onApply={(next) => {
          if (!sameDue(next, value)) onChange(next);
        }}
      />
    </Popover>
  );
}

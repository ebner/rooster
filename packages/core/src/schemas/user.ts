import { z } from 'zod';
import {
  dateFormatSchema,
  idSchema,
  localeSchema,
  timeFormatSchema,
  timeSchema,
  timestampSchema,
  weekStartSchema,
} from './common.ts';
import { orgSchema } from './org.ts';
import { nameSchema } from './text.ts';

// IANA names only: `Area/Location`, plus the bare `UTC`. Offsets such as "+01:00" are
// rejected even though newer Intl implementations accept them.
const IANA_SHAPE = /^(?:UTC|[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+)$/;

/** True for an IANA timezone name the runtime knows, e.g. `Europe/Stockholm`. */
export function isValidTimeZone(value: string): boolean {
  if (!IANA_SHAPE.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const timeZoneSchema = z
  .string()
  .refine(isValidTimeZone, { error: 'Expected an IANA timezone such as Europe/Stockholm' });

import { DEFAULT_PREFS, RECURRING_LEAD_DAYS_MAX, START_PAGES, SWIPE_ACTIONS } from '../limits.ts';

export { DEFAULT_PREFS, START_PAGES, SWIPE_ACTIONS } from '../limits.ts';
export const swipeActionSchema = z.enum(SWIPE_ACTIONS);
export const startPageSchema = z.enum(START_PAGES);

/** `user.prefs` (05 §2). Every key is optional in storage; reads apply `DEFAULT_PREFS`. */
export const prefsSchema = z.object({
  parseTitleDates: z.boolean(),
  /** How long a completed task stays visible before it fades out (D-09). */
  completeHideMs: z.int().min(0).max(10_000),
  swipeLeft: swipeActionSchema,
  swipeRight: swipeActionSchema,
  reminderTime: timeSchema,
  /**
   * P10 (FR-REM-2): the due moment of an all-day task, for its reminders. Changing it (or the
   * timezone) re-resolves the user's pending relative reminders.
   */
  allDayReminderTime: timeSchema,
  digestTime: timeSchema,
  /** P7 (FR-NOT-3): notification emails at once, or batched every 15 minutes. */
  emailMode: z.enum(['immediate', 'batch']),
  /**
   * Phase 13 (ADR 0073 A4): where a task typed in an All organisations view goes. Null: the
   * personal org. The server accepts only an org the user is a member of; clients treat an
   * org they no longer see as null.
   */
  defaultOrgId: idSchema.nullable(),
  /** Phase 13 (ADR 0073 A6): Settings → Behaviour, "Open rooster on". */
  startPage: startPageSchema,
  /**
   * Settings → Behaviour (ADR 0078, amends 0068): a recurring task is back in its group this many days
   * before its day; until then it waits in My tasks' Recurring section.
   */
  recurringLeadDays: z.int().min(0).max(RECURRING_LEAD_DAYS_MAX),
});

export const prefsPatchSchema = prefsSchema.partial();

/** Stored prefs merged over the defaults; unknown or invalid stored keys are dropped. */
export function resolvePrefs(stored: unknown): Prefs {
  const out: Record<string, unknown> = { ...DEFAULT_PREFS };
  if (stored !== null && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [key, value] of Object.entries(stored)) {
      if (!Object.hasOwn(prefsSchema.shape, key)) continue;
      if (prefsSchema.shape[key as keyof Prefs].safeParse(value).success) out[key] = value;
    }
  }
  return out as Prefs;
}

/** GET /me: the signed-in user, their settings, their orgs in sidebar order and `isAdmin`. */
export const meSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  image: z.string().nullable(),
  locale: localeSchema,
  timezone: z.string(),
  weekStart: weekStartSchema,
  dateFormat: dateFormatSchema,
  timeFormat: timeFormatSchema,
  prefs: prefsSchema,
  isAdmin: z.boolean(),
  orgs: z.array(orgSchema),
  /**
   * Attachment storage of this user (ADR 0052 §6): the bytes of every attachment they uploaded
   * that still exists; `quotaBytes` is null without a quota. Optional for older servers.
   */
  storage: z
    .object({
      usedBytes: z.number().int().nonnegative(),
      quotaBytes: z.number().int().positive().nullable(),
    })
    .optional(),
});

export const mePatchSchema = z.object({
  name: nameSchema(80).optional(),
  locale: localeSchema.optional(),
  timezone: timeZoneSchema.optional(),
  weekStart: weekStartSchema.optional(),
  dateFormat: dateFormatSchema.optional(),
  timeFormat: timeFormatSchema.optional(),
  prefs: prefsPatchSchema.optional(),
});

/** A signed-in browser or device (Settings → Security). */
export const sessionSchema = z.object({
  id: z.string(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  expiresAt: timestampSchema,
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  /** The session making this request. */
  current: z.boolean(),
});

export type Prefs = z.infer<typeof prefsSchema>;
export type PrefsPatch = z.infer<typeof prefsPatchSchema>;
export type SwipeAction = z.infer<typeof swipeActionSchema>;
export type StartPage = z.infer<typeof startPageSchema>;
export type Me = z.infer<typeof meSchema>;
export type MePatch = z.infer<typeof mePatchSchema>;
export type Session = z.infer<typeof sessionSchema>;

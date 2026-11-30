import { describe, expect, it } from 'vitest';
import { viewRows } from '../src/commands/list.ts';
import { dateContext, inUpcoming } from '../src/output/format.ts';

const task = (id: string, parentId: string | null, assigneeId: string | null) => ({
  id,
  parentId,
  assigneeId,
});

describe('[P2] view rows without --subtasks (D-05)', () => {
  it('collapses only subtasks that share their parent’s assignee', () => {
    const tasks = [
      task('p', null, 'ann'),
      task('same', 'p', 'ann'),
      task('other', 'p', 'bob'),
      task('unassigned', 'p', null),
      task('orphan', 'gone', 'ann'),
      task('deep', 'same', 'ann'),
      task('deep-other', 'same', 'bob'),
    ];
    expect(viewRows(tasks).map((t) => t.id)).toEqual([
      'p',
      'other',
      'unassigned',
      'orphan',
      'deep-other',
    ]);
  });
});

/** Held until the day itself: no lead time. */
const day = (today: string) => ({ today, recurringLeadDays: 0 });

describe('ADR 0068: which tasks Upcoming holds (server values untrusted)', () => {
  const base = {
    parentId: null,
    recurrence: 'FREQ=WEEKLY' as string | null,
    startDate: null as string | null,
    dueDate: '2026-11-16' as string | null,
    completedAt: null as number | null,
  };
  it('an open, top-level repeating task whose day is after today', () => {
    expect(inUpcoming(base, day('2026-11-11'))).toBe(true);
    expect(inUpcoming(base, day('2026-11-16'))).toBe(false);
    // The start date is its day.
    expect(inUpcoming({ ...base, startDate: '2026-11-11' }, day('2026-11-11'))).toBe(false);
    expect(inUpcoming({ ...base, completedAt: 1 }, day('2026-11-11'))).toBe(false);
    expect(inUpcoming({ ...base, parentId: 'p' }, day('2026-11-11'))).toBe(false);
    expect(inUpcoming({ ...base, recurrence: null }, day('2026-11-11'))).toBe(false);
  });

  it('ADR 0078: back in its group the lead time before its day', () => {
    expect(inUpcoming(base, { today: '2026-11-09', recurringLeadDays: 7 })).toBe(false);
    expect(inUpcoming(base, { today: '2026-11-08', recurringLeadDays: 7 })).toBe(true);
  });

  it('the lead time comes from /me, and a value the API should not send means none', () => {
    const me = { timezone: 'UTC', dateFormat: 'MMM d' as const, timeFormat: '24h' as const };
    const at = Date.UTC(2026, 10, 11);
    expect(
      dateContext({ ...me, prefs: { recurringLeadDays: 3 } }, 'en', at).recurringLeadDays,
    ).toBe(3);
    expect(dateContext(me, 'en', at).recurringLeadDays).toBe(0);
    for (const bad of [-1, 1.5, '7' as unknown as number]) {
      expect(
        dateContext({ ...me, prefs: { recurringLeadDays: bad } }, 'en', at).recurringLeadDays,
      ).toBe(0);
    }
  });

  it('never for a rule or a day that is not what the API promises', () => {
    expect(inUpcoming({ ...base, dueDate: 'zzzz' }, day('2026-11-11'))).toBe(false);
    expect(inUpcoming({ ...base, startDate: '9999-99-99' }, day('2026-11-11'))).toBe(false);
    expect(inUpcoming({ ...base, recurrence: 1 as unknown as string }, day('2026-11-11'))).toBe(
      false,
    );
  });
});

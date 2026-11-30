import type { Page } from '@playwright/test';
import type { Task } from '@rooster/core/schemas';
import { apiCall, signInAs, uniqueEmail } from './support/auth';
import { createTask, mod, myList, personalOrg, waitForSync } from './support/p3';
import { sharedOrg } from './support/p6-people';
import { expect, test } from './support/test';

/**
 * Phase 10, WP 10.1 and 10.4 in the web app: completing a recurring task (AC-10.1), the
 * recurring delete question (FR-REC-4), the repeat and reminder sections of the date picker,
 * the `!1h` title token and the row's bell, which only its owner sees (AC-10.4).
 */

const shots = process.env.ROOSTER_P10_SCREENSHOTS;

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('e2e-init')) {
      sessionStorage.setItem('e2e-init', '1');
      localStorage.setItem('rooster.locale', 'en');
    }
  });
});

const row = (page: Page, title: string) =>
  page
    .getByTestId('task-row')
    .filter({ has: page.locator('[data-focus-target]').getByText(title, { exact: true }) });

/** Today in the browser's zone, as the server sees the user's (the e2e user keeps the default). */
async function todayOf(page: Page): Promise<string> {
  const me = (await (await apiCall(page, 'GET', '/api/v1/me')).json()) as {
    timezone: string;
  };
  return page.evaluate(
    (zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date()),
    me.timezone,
  );
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function signInPersonal(page: Page, name: string) {
  await signInAs(page, uniqueEmail(name));
  // Held until the day itself (ADR 0068); the default lead time (ADR 0078) is a week.
  expect(
    (await apiCall(page, 'PATCH', '/api/v1/me', { prefs: { recurringLeadDays: 0 } })).status(),
  ).toBe(200);
  const orgId = await personalOrg(page);
  const home = page.url();
  return { orgId, home };
}

test('AC-10.1, ADR 0068 completing a weekly task makes the next instance directly below; it waits in Recurring', async ({
  page,
}) => {
  const { orgId, home } = await signInPersonal(page, 'ac.tenone');
  const today = await todayOf(page);
  // API creates go to the top of the Inbox: this one ends up second.
  await createTask(page, orgId, { title: 'Something else' });
  const weekly = await createTask(page, orgId, {
    title: 'Water the plants',
    dueDate: today,
    recurrence: 'FREQ=WEEKLY',
  });
  await page.goto(home);
  await expect(row(page, 'Water the plants')).toHaveCount(1);
  if (shots) await page.screenshot({ path: `${shots}/1440-row-repeat-icon.png` });
  await expect(row(page, 'Water the plants').getByTestId('repeat-indicator')).toHaveAttribute(
    'title',
    /^Repeats: Weekly on /,
  );

  await row(page, 'Water the plants').locator('[data-focus-target]').focus();
  await page.keyboard.press(`${mod}+Enter`);
  // The held original; the next instance, due next week, waits in the folded Upcoming.
  await expect(page.getByTestId('upcoming-header')).toHaveAttribute(
    'aria-label',
    'Recurring, 1 task',
  );
  const titles = page.getByTestId('task-row').locator('[data-focus-target]');
  await expect(titles.nth(0)).toHaveText('Water the plants');
  await expect(titles.nth(1)).toHaveText('Something else');
  await waitForSync(page);
  const tasks = (await myList(page, orgId)).tasks.filter((t) => t.title === 'Water the plants');
  const next = tasks.find((t) => t.id !== weekly.id) as Task;
  expect(next.completedAt).toBeNull();
  expect(next.dueDate).toBe(addDays(today, 7));
  expect(next.recurrence).toMatch(/^FREQ=WEEKLY/);
  // Its place is directly below the completed one, where it shows on its day.
  const inbox = (await myList(page, orgId)).tasks
    .filter((t) => t.placement?.groupId === weekly.placement?.groupId)
    .sort((a, b) => ((a.placement?.position ?? '') < (b.placement?.position ?? '') ? -1 : 1))
    .map((t) => t.id);
  expect(inbox.indexOf(next.id)).toBe(inbox.indexOf(weekly.id) + 1);
  // After the hold the original is gone; opening Upcoming shows the next one.
  await expect(row(page, 'Water the plants')).toHaveCount(0);
  await page.getByTestId('upcoming-header').getByRole('heading', { name: 'Recurring' }).click();
  await expect(row(page, 'Water the plants')).toHaveCount(1);
});

test('FR-REC-4 deleting a repeating task asks; "this task" keeps the series', async ({ page }) => {
  const { orgId, home } = await signInPersonal(page, 'rec.delete');
  const today = await todayOf(page);
  const daily = await createTask(page, orgId, {
    title: 'Morning standup',
    dueDate: today,
    recurrence: 'FREQ=DAILY',
  });
  await page.goto(home);
  await row(page, 'Morning standup').locator('[data-focus-target]').focus();
  await page.keyboard.press('Delete');
  const prompt = page.getByTestId('recurring-delete');
  await expect(prompt).toBeVisible();
  await expect(prompt.getByTestId('recurring-delete-this')).toBeFocused();
  if (shots) await page.screenshot({ path: `${shots}/1440-recurring-delete.png` });
  await page.keyboard.press('Enter');
  // Tomorrow's instance waits in Upcoming (ADR 0068), and the message says so.
  await expect(
    page.getByText('Task deleted · the series continues · Next: Tomorrow · in Recurring'),
  ).toBeVisible();
  await waitForSync(page);
  const tasks = (await myList(page, orgId)).tasks.filter((t) => t.title === 'Morning standup');
  expect(tasks.map((t) => t.id)).not.toContain(daily.id);
  expect(tasks).toHaveLength(1);
  expect(tasks[0]?.dueDate).toBe(addDays(today, 1));

  // "This and following" ends the series.
  await page.getByTestId('upcoming-header').getByRole('heading', { name: 'Recurring' }).click();
  await row(page, 'Morning standup').locator('[data-focus-target]').focus();
  await page.keyboard.press('Delete');
  await page.getByTestId('recurring-delete-following').click();
  await expect(row(page, 'Morning standup')).toHaveCount(0);
  await waitForSync(page);
  expect((await myList(page, orgId)).tasks.some((t) => t.title === 'Morning standup')).toBe(false);
});

test('the picker: Alt+R reminders and Repeat presets as panels; the pane lists them', async ({
  page,
}) => {
  const { orgId, home } = await signInPersonal(page, 'rec.picker');
  const today = await todayOf(page);
  await createTask(page, orgId, { title: 'Pay the rent', dueDate: addDays(today, 3) });
  await page.goto(home);
  await row(page, 'Pay the rent').locator('[data-focus-target]').focus();
  await page.keyboard.press('d');
  const dialog = page.getByRole('dialog', { name: 'Due date' });
  await expect(dialog).toBeVisible();
  // ADR 0077: Alt+R swaps the date page for the Reminders panel; adding keeps it open.
  await page.keyboard.press('Alt+r');
  const reminders = dialog.getByTestId('reminder-section');
  await expect(reminders).toBeVisible();
  await expect(dialog.getByTestId('date-page')).toBeHidden();
  await reminders.getByRole('button', { name: '1 day before' }).click();
  await expect(reminders.getByTestId('reminder-chip')).toContainText('1 day before');
  if (shots) await page.screenshot({ path: `${shots}/1440-picker-reminders.png` });
  // Back to the date page, then the Repeat row: a preset is saved at once and closes the picker.
  // Repeating from a later day, the task waits in Recurring until then (ADR 0068).
  await page.keyboard.press('Alt+r');
  await expect(dialog.getByRole('button', { name: 'Reminders' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Repeat' }).click();
  await expect(dialog.getByRole('menuitemradio').first()).toBeFocused();
  if (shots) await page.screenshot({ path: `${shots}/1440-picker-repeat.png` });
  await dialog.getByRole('menuitemradio', { name: /^Monthly on the / }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/^“Pay the rent” is in Recurring until /)).toBeVisible();
  await page.getByTestId('upcoming-header').getByRole('heading', { name: 'Recurring' }).click();
  const meta = row(page, 'Pay the rent');
  await expect(meta.getByTestId('repeat-indicator')).toHaveAttribute('title', /Monthly on the/);
  await expect(meta.getByTestId('reminder-indicator')).toHaveAttribute('title', /^Reminder: /);
  if (shots) await page.screenshot({ path: `${shots}/1440-row-icons.png` });

  await meta.locator('[data-focus-target]').focus();
  await page.keyboard.press('o');
  const pane = page.getByTestId('detail-pane');
  await expect(pane.getByTestId('pane-repeat')).toContainText('Monthly on the');
  await expect(pane.getByTestId('pane-reminders').getByTestId('reminder-chip')).toContainText(
    '1 day before',
  );
  if (shots) await pane.screenshot({ path: `${shots}/1440-pane-repeat-reminders.png` });
  // The pane's Repeat line opens the panel on its own: no calendar, no way back.
  await pane.getByTestId('pane-repeat').click();
  const repeat = page.getByRole('dialog', { name: 'Repeat' });
  await expect(repeat.getByRole('menuitemradio', { name: /^Monthly on the / })).toBeFocused();
  await expect(repeat.getByRole('grid')).toHaveCount(0);
  await expect(repeat.getByRole('button', { name: 'Back to the date' })).toHaveCount(0);
  await repeat.getByRole('button', { name: 'Stop repeating' }).click();
  await expect(repeat).toHaveCount(0);
  await expect(pane.getByTestId('pane-repeat')).toContainText('Doesn’t repeat');
});

test('ADR 0077 in a short window the Repeat and Reminders rows stay in view', async ({ page }) => {
  const { orgId, home } = await signInPersonal(page, 'rec.short');
  const today = await todayOf(page);
  for (let i = 1; i <= 14; i++) {
    await createTask(page, orgId, { title: `Errand ${i}`, dueDate: addDays(today, i) });
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(home);
  for (const title of ['Errand 7', 'Errand 14']) {
    await row(page, title).locator('[data-focus-target]').focus();
    await page.keyboard.press('d');
    const dialog = page.getByRole('dialog', { name: 'Due date' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('repeat-row')).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByTestId('reminder-row')).toBeInViewport({ ratio: 1 });
    if (shots) await page.screenshot({ path: `${shots}/1366-picker-${title.split(' ')[1]}.png` });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
});

test('AC-10.4 the `!1h` token sets a reminder; the bell is only its owner’s', async ({
  page,
  browser,
}) => {
  const { a, b, slug } = await sharedOrg(page, browser, 'ac.tenfour');
  await a.goto(`/o/${slug}/my`);
  await a.getByRole('button', { name: 'Add task' }).first().click();
  await a.keyboard.type('Call the bank tomorrow at 14 !1h');
  await expect(a.locator('mark')).toHaveCount(2);
  if (shots) await a.screenshot({ path: `${shots}/1440-title-tokens.png` });
  await a.keyboard.press('Enter');
  await a.keyboard.press('Escape');
  const bell = row(a, 'Call the bank').getByTestId('reminder-indicator');
  await expect(bell).toHaveAttribute('title', /^Reminder: Tomorrow 13(:00)?/);
  await waitForSync(a);

  // B sees the task in Everyone's tasks, without a bell.
  await b.goto(`/o/${slug}/everyone`);
  await expect(row(b, 'Call the bank')).toBeVisible();
  await expect(row(b, 'Call the bank').getByTestId('reminder-indicator')).toHaveCount(0);
});

test('390 px: the date sheet has Repeat and Reminders; the pane sheet lists them', async ({
  page,
}) => {
  test.skip(!shots, 'screenshots only');
  const { orgId, home } = await signInPersonal(page, 'rec.phone');
  const today = await todayOf(page);
  await createTask(page, orgId, {
    title: 'Gym',
    dueDate: addDays(today, 1),
    dueTime: '07:30',
    dueTz: 'UTC',
    recurrence: 'FREQ=WEEKLY;BYDAY=MO,WE,FR',
    reminders: [{ offsetMinutes: 15 }],
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(home);
  // Due tomorrow, it waits in Upcoming (ADR 0068).
  await page.getByTestId('upcoming-header').click();
  await expect(row(page, 'Gym')).toBeVisible();
  await page.screenshot({ path: `${shots}/390-row-icons.png` });
  await row(page, 'Gym')
    .getByRole('button', { name: /^Due date/ })
    .click();
  await expect(page.getByTestId('quick-date-sheet')).toBeVisible();
  await page.screenshot({ path: `${shots}/390-date-sheet.png` });
  await page.getByTestId('quick-date-sheet').getByRole('button', { name: 'Reminders' }).click();
  await expect(
    page.getByTestId('reminder-section').getByRole('button', { name: 'At due time' }),
  ).toBeFocused();
  await expect(page.getByTestId('reminder-section')).toBeInViewport();
  await page.screenshot({ path: `${shots}/390-date-sheet-reminders.png` });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  // The pane sheet: Reminders and Repeat rows.
  await row(page, 'Gym').locator('[data-focus-target]').click();
  await expect(page.getByTestId('sheet-repeat')).toContainText('Weekly on');
  await page.screenshot({ path: `${shots}/390-pane-sheet.png` });
});

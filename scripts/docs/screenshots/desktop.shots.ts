import type { Page } from '@playwright/test';
import { clickRowBody, mod } from '../../../apps/web/e2e/support/p3';
import { api } from './demo-api';
import { DEMO } from './demo-env';
import { capturing, expect, shot, test } from './shoot';
import { terminalHtml, tuiFrame } from './terminal';

/** Desktop (1440 × 900, the 112.5 % UI scale): the screens the guide and the README show. */

const HERO = 'Homepage hero concepts';
const row = (page: Page, title: string) =>
  page.getByTestId('task-row').filter({ hasText: title }).first();

/** Back to a calm list: no popover, palette, pane or selection left over from the last shot. */
async function reset(page: Page, path: string) {
  await page.keyboard.press('Escape');
  await page.goto(path);
  await page.getByTestId('task-row').first().waitFor();
}

test('desktop screens', async ({ page, demo, request }, testInfo) => {
  test.setTimeout(600_000);
  const run = capturing(testInfo);
  const org = `/o/${demo.orgs.studioSlug}`;

  await run.take('my-tasks', async () => {
    await reset(page, `${org}/my`);
    await shot(page, testInfo, 'my-tasks');
  });

  await run.take('task-pane', async () => {
    await reset(page, `${org}/my`);
    await clickRowBody(page, HERO);
    const pane = page.getByTestId('detail-pane');
    await expect(pane.getByTestId('pane-title')).toHaveValue(HERO);
    await expect(pane.getByTestId('attachment-thumb').first()).toBeVisible();
    await shot(page, testInfo, 'task-pane');
    // Further down: the attachments and the conversation.
    await pane.getByTestId('pane-attachments').scrollIntoViewIfNeeded();
    await pane.getByText('could you shoot the tins').scrollIntoViewIfNeeded();
    await shot(page, testInfo, 'task-pane-activity');
  });

  await run.take('lightbox', async () => {
    await reset(page, `${org}/my`);
    await clickRowBody(page, HERO);
    const pane = page.getByTestId('detail-pane');
    await pane.getByTestId('attachment-thumb').nth(1).click();
    await expect(page.getByTestId('lightbox-image')).toBeVisible();
    await shot(page, testInfo, 'lightbox');
    await page.keyboard.press('Escape');
  });

  // ADR 0077: the date page with its Repeat and Reminders rows, then each panel. Each picture is
  // cropped to the row and the popover.
  const pickerShot = async (name: string) => {
    const dialog = page.getByRole('dialog', { name: 'Due date' });
    await page.waitForTimeout(300);
    const a = await row(page, 'Send invoices for September').boundingBox();
    const b = await dialog.boundingBox();
    if (!a || !b) throw new Error('nothing to crop');
    const pad = 24;
    const x = Math.max(0, Math.min(a.x, b.x) - pad);
    const y = Math.max(0, Math.min(a.y, b.y) - pad);
    await shot(page, testInfo, name, {
      clip: {
        x,
        y,
        width: Math.min(1440, Math.max(a.x + a.width, b.x + b.width) + pad) - x,
        height: Math.max(a.y + a.height, b.y + b.height) + pad - y,
      },
    });
  };
  const openPicker = async () => {
    await page.setViewportSize({ width: 1440, height: 1200 });
    await reset(page, `${org}/my`);
    await row(page, 'Send invoices for September').locator('[data-focus-target]').focus();
    await page.keyboard.press('d');
    const dialog = page.getByRole('dialog', { name: 'Due date' });
    await expect(dialog).toBeVisible();
    // The Reminders row names the next reminder once the row's data has it.
    await expect(dialog.getByTestId('reminder-row')).toContainText(/\d/);
    return dialog;
  };

  await run.take('date-picker', async () => {
    await openPicker();
    await pickerShot('date-picker');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await run.take('date-picker-repeat', async () => {
    const dialog = await openPicker();
    await dialog.getByTestId('repeat-row').click();
    // The focus ring would sit on the first preset: hover the one a user would pick instead.
    await dialog.getByRole('menuitemradio', { name: /^Monthly on the / }).hover();
    await pickerShot('date-picker-repeat');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await run.take('date-picker-reminders', async () => {
    const dialog = await openPicker();
    await page.keyboard.press('Alt+r');
    await expect(dialog.getByTestId('reminder-chip').first()).toBeVisible();
    await pickerShot('date-picker-reminders');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await run.take('nl-date', async () => {
    await reset(page, `${org}/my`);
    await row(page, 'Prepare the client workshop agenda').locator('[data-focus-target]').focus();
    await page.keyboard.press('n');
    await page.keyboard.type('Send the Tidewater quote fri at 10 #client !1h', { delay: 15 });
    await page.waitForTimeout(300);
    await shot(page, testInfo, 'nl-date');
    // Leave nothing behind: an emptied draft disappears.
    await page.keyboard.press(`${mod}+a`);
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Escape');
  });

  for (const [name, view] of [
    ['today', 'today'],
    ['next-7-days', 'week'],
  ] as const) {
    await run.take(name, async () => {
      await reset(page, `${org}/${view}`);
      await shot(page, testInfo, name);
    });
  }

  await run.take('everyone', async () => {
    await reset(page, `${org}/everyone`);
    // Maja's own section comes first and is long: start the picture where the others begin.
    await page
      .locator(`[data-testid="member-section"][data-assignee="${demo.people.amara?.id}"]`)
      .evaluate((el) => {
        // Scroll the list's own scroller; scrollIntoView may also move the pinned frame.
        let scroller = el.parentElement;
        while (
          scroller &&
          !(
            /(auto|scroll)/.test(getComputedStyle(scroller).overflowY) &&
            scroller.scrollHeight > scroller.clientHeight
          )
        ) {
          scroller = scroller.parentElement;
        }
        if (!scroller) return;
        const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        scroller.scrollTop += top - scroller.clientHeight * 0.4;
      });
    await shot(page, testInfo, 'everyone');
  });

  await run.take('all-orgs-today', async () => {
    // Today across Kestrel Lane, Personal and the garden club, mixed by date.
    await reset(page, '/all/today');
    await expect(row(page, 'Pay the allotment fee')).toBeVisible();
    await expect(row(page, 'Pick up the dry cleaning')).toBeVisible();
    await shot(page, testInfo, 'all-orgs-today');
  });

  await run.take('project-view', async () => {
    await reset(page, `${org}/v/${demo.views['Juniper & Finch']}`);
    await expect(row(page, 'Photograph the tea tins')).toBeVisible();
    await expect(page.getByTestId('view-counts')).toContainText('done');
    await shot(page, testInfo, 'project-view');
  });

  await run.take('org-views-settings', async () => {
    await page.goto(`${org}/settings`);
    const section = page.getByRole('region', { name: 'Views' });
    await expect(section.getByRole('list', { name: 'Archived' })).toContainText(
      'Moss Pebble Bakery',
    );
    await section.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await shot(page, testInfo, 'org-views-settings');
  });

  await run.take('palette', async () => {
    await reset(page, `${org}/my`);
    await page.keyboard.press(`${mod}+k`);
    await page.getByTestId('palette-input').fill('juniper');
    await expect(page.getByTestId('palette-task').first()).toBeVisible();
    await shot(page, testInfo, 'palette');
    await page.keyboard.press('Escape');
  });

  await run.take('shortcuts', async () => {
    await reset(page, `${org}/my`);
    await page.locator('body').click({ position: { x: 900, y: 880 } });
    await page.keyboard.press('?');
    await expect(page.getByRole('heading', { name: 'Keyboard shortcuts' }).first()).toBeVisible();
    await shot(page, testInfo, 'shortcuts');
    await page.keyboard.press('Escape');
  });

  await run.take('inbox', async () => {
    await page.goto('/inbox');
    await expect(page.getByTestId('inbox')).toBeVisible();
    await shot(page, testInfo, 'inbox');
  });

  await run.take('notification-settings', async () => {
    await page.goto('/settings/notifications');
    await expect(page.getByRole('table').first()).toBeVisible();
    await shot(page, testInfo, 'notification-settings');
  });

  await run.take('calendar-feed', async () => {
    await page.goto('/settings/calendar');
    await expect(page.getByTestId('calendar-feeds')).toBeVisible();
    await shot(page, testInfo, 'calendar-feed');
  });

  await run.take('device-consent', async () => {
    // What `rooster login` does: ask for a device code; the user types it on /device (11 §9.2).
    const res = await request.post('/api/auth/oauth2/device-authorization', {
      form: {
        client_id: 'rooster-cli',
        scope: 'tasks:write comments:write groups:write',
        resource: `${DEMO.baseURL}/api/v1`,
      },
    });
    expect(res.status(), await res.text()).toBe(200);
    const code = (await res.json()) as { user_code: string };
    await page.goto('/device');
    await page.getByRole('textbox', { name: 'Code' }).fill(code.user_code);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByTestId('device-request')).toBeVisible();
    await shot(page, testInfo, 'device-consent');
    await page.getByTestId('device-approve').click();
    await expect(page.getByTestId('device-done')).toBeVisible();
    // The approval's own "device connected" notice would raise the Inbox count in later shots.
    const notices = await api<{ items: { id: string; type: string }[] }>(
      page,
      'GET',
      '/notifications',
    );
    const ids = notices.items.filter((n) => n.type === 'device_connected').map((n) => n.id);
    if (ids.length > 0) await api(page, 'POST', '/notifications/read', { ids });
  });

  await run.take('connected-apps', async () => {
    await page.goto('/settings/security');
    const apps = page.getByTestId('connected-apps');
    await apps.scrollIntoViewIfNeeded();
    await expect(apps).toContainText('Weekly report script');
    await shot(page, testInfo, 'connected-apps');
  });

  await run.take('ai-agents', async () => {
    // Phase 14 (ADR 0080): the message to paste into an agent's chat, once /meta has loaded.
    await page.goto('/settings/agents');
    await expect(page.getByRole('button', { name: 'Copy message' })).toBeEnabled();
    await shot(page, testInfo, 'ai-agents');
  });

  await run.take('tui', async () => {
    // The real TUI, signed in with a token that is revoked again afterwards (after the
    // Connected apps shot, which must not show it).
    const created = await api<{ token: string; grant: { id: string } }>(
      page,
      'POST',
      '/me/tokens',
      {
        name: 'Docs TUI',
        scopes: [
          'tasks:read',
          'tasks:write',
          'comments:write',
          'groups:write',
          'notifications:read',
        ],
        constraints: { orgs: 'all' },
        expiresInDays: 1,
      },
    );
    try {
      const frame = tuiFrame(DEMO.baseURL, created.token, {
        columns: 100,
        rows: 30,
        org: 'Kestrel Lane',
        wait: ['Homepage hero concepts'],
        timezone: DEMO.timezone,
      });
      const terminal = await page.context().newPage();
      try {
        await terminal.setContent(terminalHtml(frame, 'rooster'));
        const box = await terminal.locator('#terminal').boundingBox();
        if (!box) throw new Error('no terminal');
        const pad = 24;
        await shot(terminal, testInfo, 'tui', {
          clip: {
            x: box.x - pad,
            y: box.y - pad,
            width: box.width + 2 * pad,
            height: box.height + 2 * pad,
          },
        });
      } finally {
        await terminal.close();
      }
    } finally {
      await api(page, 'DELETE', `/me/grants/${created.grant.id}`);
    }
  });

  run.done();
});

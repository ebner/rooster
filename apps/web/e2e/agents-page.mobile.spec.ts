import type { Page } from '@playwright/test';
import { expectAxeClean } from './support/a11y';
import { signInAs, uniqueEmail } from './support/auth';
import { expect, test } from './support/test';

/**
 * Phase 14 (AC-14.4) on phones: Settings → AI agents from the settings index, the message with
 * this instance's address, Copy, nothing sideways, axe clean.
 */

const shots = process.env.ROOSTER_P14_SCREENSHOTS;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('e2e-init')) {
      sessionStorage.setItem('e2e-init', '1');
      localStorage.setItem('rooster.locale', 'en');
    }
  });
});

const sideways = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main') as HTMLElement;
    return main.scrollWidth - main.clientWidth;
  });

test('AC-14.4 phone: the index leads to AI agents; the message copies; nothing scrolls sideways', async ({
  page,
}) => {
  await page.route('**/api/v1/meta', async (route) => {
    const response = await route.fetch();
    const meta = (await response.json()) as { features: Record<string, unknown> };
    await route.fulfill({
      response,
      json: { ...meta, features: { ...meta.features, oauthDevice: 'all' } },
    });
  });
  await signInAs(page, uniqueEmail('agents.phone'));
  const origin = new URL(page.url()).origin;
  const index = page.getByRole('navigation', { name: 'Settings sections' });
  // WebKit may still be finishing the post-sign-in redirect: retry the navigation.
  await expect(async () => {
    await page.goto('/settings');
    await expect(index.getByRole('link', { name: /AI agents/ })).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await index.getByRole('link', { name: /AI agents/ }).tap();
  await expect(page).toHaveURL(/\/settings\/agents$/);
  await expect(
    page.getByTestId('mobile-header').getByRole('heading', { level: 1, name: 'AI agents' }),
  ).toBeFocused();

  const message = page.getByTestId('agent-message-text');
  await expect(message).toContainText(`Connect to my rooster task manager at ${origin}.`);
  const text = (await message.textContent()) ?? '';
  await page.getByTestId('agent-message-copy').tap();
  // WebKit can't be granted the clipboard: then the message is selected to copy by hand.
  await expect
    .poll(() =>
      page.evaluate(
        (expected) =>
          document.querySelector('[data-testid="agent-message-copy"]')?.textContent === 'Copied' ||
          globalThis.getSelection()?.toString() === expected,
        text,
      ),
    )
    .toBe(true);

  await page.getByRole('button', { name: 'Claude Code' }).tap();
  await expect(page.getByTestId('agent-client-claude')).toContainText(`${origin}/mcp`);
  await page.getByTestId('agent-token-toggle').tap();
  await expect(page.getByTestId('new-token-form')).toBeVisible();
  expect(await sideways(page)).toBe(0);
  await expectAxeClean(page, 'Settings → AI agents (phone)', 'main');
  if (shots) {
    await page.getByTestId('agent-token-toggle').tap();
    await page.evaluate(() => document.querySelector('[data-scroll-main]')?.scrollTo(0, 0));
    await page.screenshot({
      path: `${shots}/agents-${test.info().project.name}.png`,
    });
  }
});

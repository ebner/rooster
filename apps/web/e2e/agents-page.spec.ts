import type { Locator, Page } from '@playwright/test';
import { expectAxeClean } from './support/a11y';
import { apiCall, signInAs, uniqueEmail } from './support/auth';
import { expect, test } from './support/test';

/**
 * Phase 14 (ADR 0080 §3, AC-14.4): Settings → AI agents. The message to paste into an agent's
 * chat carries this instance's address and copies; its variant follows `/meta`'s
 * `features.oauthDevice`; the per-client setup and the MCP token work from the keyboard alone.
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

/**
 * Pins `/meta`'s device grant setting: the server's default is not this spec's business, and
 * both variants of the message are checked.
 */
async function stubDeviceGrant(page: Page, oauthDevice: 'off' | 'first-party' | 'all') {
  await page.route('**/api/v1/meta', async (route) => {
    const response = await route.fetch();
    const meta = (await response.json()) as { features: Record<string, unknown> };
    await route.fulfill({
      response,
      json: { ...meta, features: { ...meta.features, oauthDevice } },
    });
  });
}

/** Tabs forward until `target` has focus: the keyboard-only path, without a mouse. */
async function tabTo(page: Page, target: Locator, max = 80) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((node) => node === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('never reached by Tab');
}

test('AC-14.4 the message carries this instance’s address, copies, and the page is axe clean', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1440, height: 900 });
  await stubDeviceGrant(page, 'all');
  await signInAs(page, uniqueEmail('agents.message'));
  const origin = new URL(page.url()).origin;

  // Connected apps leads here.
  await page.goto('/settings/security');
  await page.getByTestId('connect-agent').click();
  await expect(page).toHaveURL(/\/settings\/agents$/);
  await expect(
    page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', {
      name: 'AI agents',
    }),
  ).toHaveAttribute('aria-current', 'page');

  const message = page.getByTestId('agent-message-text');
  await expect(message).toContainText(`Connect to my rooster task manager at ${origin}.`);
  await expect(message).toContainText(`Add ${origin}/mcp as a remote MCP server`);
  await expect(message).toContainText(`approve the code at ${origin}/device`);
  await expect(message).toContainText(`${origin}/.well-known/agent-skills/rooster/SKILL.md`);
  await expect(message).toContainText('list my tasks for today');

  await page.getByTestId('agent-message-copy').click();
  await expect(page.getByTestId('agent-message-copy')).toHaveText('Copied');
  await expect(page.getByTestId('agent-message-status')).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await message.textContent(),
  );

  if (shots) await page.screenshot({ path: `${shots}/agents-desktop-top.png` });

  // The skill the message points to is served where it says, by the server (not the SPA's
  // index.html): Markdown with the skill's front matter.
  const skill = await page.request.get(`${origin}/.well-known/agent-skills/rooster/SKILL.md`);
  expect(skill.status()).toBe(200);
  expect(skill.headers()['content-type']).toContain('text/markdown');
  expect(await skill.text()).toMatch(/^---\n(?:.*\n)*?name: rooster\n/);
  // And so is the MCP endpoint the message names: an MCP answer, not a page.
  const mcp = await page.request.post(`${origin}/mcp`, {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  });
  expect(mcp.status()).toBe(401);
  expect(mcp.headers()['www-authenticate']).toContain('resource_metadata=');

  await page.getByRole('button', { name: 'Claude Code' }).click();
  await expect(page.getByTestId('agent-client-claude')).toContainText(
    `claude mcp add --transport http rooster ${origin}/mcp`,
  );
  await page.getByRole('button', { name: 'Hermes' }).click();
  await expect(page.getByTestId('agent-client-hermes')).toContainText(
    'hermes mcp login rooster --flow device',
  );
  await expectAxeClean(page, 'Settings → AI agents', 'main');
  if (shots) {
    await page.getByTestId('agent-token').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}/agents-desktop-clients.png` });
  }
});

test('AC-14.4 with the device grant closed to third parties the message asks for a token; in Swedish too', async ({
  page,
}) => {
  await stubDeviceGrant(page, 'first-party');
  await signInAs(page, uniqueEmail('agents.token'));
  const origin = new URL(page.url()).origin;
  await page.goto('/settings/agents');
  const message = page.getByTestId('agent-message-text');
  await expect(message).toContainText(`signs in with OAuth in my browser`);
  await expect(message).toContainText('ask me to create an MCP token');
  await expect(message).not.toContainText('/device');
  await page.getByRole('button', { name: 'Hermes' }).click();
  await expect(page.getByTestId('agent-client-hermes')).toContainText('needs an MCP token');
  await expect(page.getByTestId('agent-client-hermes')).not.toContainText('--flow device');

  // Swedish: the profile's language.
  expect((await apiCall(page, 'PATCH', '/api/v1/me', { locale: 'sv' })).status()).toBe(200);
  await page.evaluate(() => localStorage.setItem('rooster.locale', 'sv'));
  await page.goto('/settings/agents');
  await expect(page.getByRole('heading', { name: 'AI-agenter' })).toBeAttached();
  await expect(message).toContainText(`Anslut till min uppgiftshanterare rooster på ${origin}.`);
  await expect(message).toContainText('ber du mig skapa en MCP-token');
  await expectAxeClean(page, 'Inställningar → AI-agenter', 'main');
});

test('AC-14.4 keyboard only: copy the message, open a client, create an MCP token', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await stubDeviceGrant(page, 'all');
  await signInAs(page, uniqueEmail('agents.keys'));
  const origin = new URL(page.url()).origin;
  await page.goto('/settings/agents');
  await expect(page.getByTestId('agent-message-text')).toBeVisible();

  const copy = page.getByTestId('agent-message-copy');
  await tabTo(page, copy);
  await page.keyboard.press('Enter');
  await expect(copy).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`${origin}/mcp`);

  const codex = page.getByRole('button', { name: 'Codex' });
  await tabTo(page, codex);
  await expect(codex).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(codex).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('agent-client-codex')).toContainText(
    `codex mcp add rooster --url ${origin}/mcp`,
  );
  // The line's own Copy button comes next in the order.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Copy: Add rooster' })).toBeFocused();
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `codex mcp add rooster --url ${origin}/mcp`,
  );

  const tokenToggle = page.getByTestId('agent-token-toggle');
  await tabTo(page, tokenToggle);
  await page.keyboard.press('Enter');
  const form = page.getByTestId('new-token-form');
  const name = form.getByRole('textbox', { name: 'Name' });
  await expect(name).toBeFocused();
  await page.keyboard.type('Hermes on the NAS');
  await page.keyboard.press('Enter');
  const reveal = page.getByTestId('token-reveal');
  await expect(reveal).toBeVisible();
  const token = await reveal.getByTestId('token-value').inputValue();
  expect(token).toMatch(/^rooster_pat_/);
  await expect(reveal.getByTestId('mcp-setup')).toContainText(`${origin}/mcp`);

  // It is an MCP token: `/mcp` takes it (11 §9.7).
  const grants = (await (await apiCall(page, 'GET', '/api/v1/me/grants')).json()) as {
    label: string;
    audience: string | null;
  }[];
  expect(grants.find((grant) => grant.label === 'Hermes on the NAS')?.audience).toBe('mcp');

  const done = reveal.getByRole('button', { name: 'Done' });
  await tabTo(page, done);
  await page.keyboard.press('Enter');
  await expect(reveal).toBeHidden();
  await expect(tokenToggle).toBeFocused();
  await expect(tokenToggle).toHaveAttribute('aria-expanded', 'false');
});

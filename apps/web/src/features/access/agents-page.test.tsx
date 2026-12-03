import type { TokenCreate } from '@rooster/core/schemas';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { DisplayPrefs } from '../../lib/format';
import { AgentsPage, type AgentsPageProps } from './agents-page';
import type { CreatedToken } from './connected-apps';
import { ConsentPage, type ConsentPageProps } from './consent-page';
import { DevicePage, type DevicePageProps } from './device-page';
import {
  fixtureConsentRequests,
  fixtureDeviceRequests,
  fixtureGrantOrgs,
  fixtureGrants,
} from './fixtures';

/** Phase 14 (ADR 0080, AC-14.4): Settings → AI agents, and "Registered itself". */

const prefs: DisplayPrefs = {
  locale: 'en',
  timezone: 'Europe/Stockholm',
  dateFormat: 'MMM d',
  timeFormat: '24h',
};
const now = Date.UTC(2026, 11, 3, 10);
const orgs = fixtureGrantOrgs;
const origin = 'https://tasks.example.org';
const mcpGrant = fixtureGrants(now).find((grant) => grant.audience === 'mcp');

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  writeText = vi.fn(async () => undefined);
  Object.assign(navigator, { clipboard: { writeText } });
});
afterEach(() => {
  vi.useRealTimers();
});

function renderAgents(overrides: Partial<AgentsPageProps> = {}) {
  const props: AgentsPageProps = {
    origin,
    deviceGrant: 'all',
    orgs,
    prefs,
    now,
    onCreateToken: vi.fn(async (input: TokenCreate) => {
      if (!mcpGrant) throw new Error('fixture');
      return {
        token: 'rooster_pat_agentToken1234567890',
        grant: { ...mcpGrant, label: input.name },
      };
    }),
    ...overrides,
  };
  render(<AgentsPage {...props} />);
  return props;
}

const messageText = () => screen.getByTestId('agent-message-text').textContent ?? '';

describe('Settings → AI agents: the message (AC-14.4)', () => {
  test('device grant open to every client: OAuth with the device flow, the code on /device', () => {
    renderAgents({ deviceGrant: 'all' });
    expect(screen.getByTestId('agent-message').dataset.variant).toBe('device');
    expect(messageText()).toBe(
      [
        `Connect to my rooster task manager at ${origin}.`,
        `1. Add ${origin}/mcp as a remote MCP server that signs in with OAuth. If you can’t open a browser, use the OAuth device flow.`,
        `2. If you get an address and a code, send them to me, and I’ll approve the code at ${origin}/device.`,
        `3. If ${origin}/.well-known/agent-skills/rooster/SKILL.md is available, install the rooster skill from it; otherwise go on without it.`,
        '4. Once you’re connected, list my tasks for today.',
      ].join('\n'),
    );
    expect(messageText()).not.toMatch(/token/i);
  });

  test.each(['first-party', 'off'] as const)(
    'device grant %s: OAuth in the browser, else ask for an MCP token',
    (deviceGrant) => {
      renderAgents({ deviceGrant });
      expect(screen.getByTestId('agent-message').dataset.variant).toBe('token');
      const text = messageText();
      expect(text).toContain(
        `1. Add ${origin}/mcp as a remote MCP server that signs in with OAuth in my browser.`,
      );
      // The token goes into the client's configuration by the user's hand: a token pasted into
      // the chat would stay in its transcript.
      expect(text).toContain(
        `2. If you can’t sign in that way, ask me to create an MCP token at ${origin}/settings/agents and to add it to your MCP client’s configuration myself, as the header \`Authorization: Bearer YOUR_TOKEN\`. Never ask me to paste the token into this chat.`,
      );
      expect(text).not.toMatch(/send it|bearer token/i);
      expect(text).not.toContain('/device');
      expect(text).toContain(
        `3. If ${origin}/.well-known/agent-skills/rooster/SKILL.md is available, install the rooster skill from it; otherwise go on without it.`,
      );
    },
  );

  test('no variant asks for a credential in the chat; the skill is optional in both', () => {
    for (const deviceGrant of ['all', 'first-party'] as const) {
      const { unmount } = render(
        <AgentsPage
          origin={origin}
          deviceGrant={deviceGrant}
          orgs={orgs}
          prefs={prefs}
          now={now}
          onCreateToken={vi.fn()}
        />,
      );
      const text = messageText();
      expect(text).not.toMatch(/paste (the|your|an?) (MCP )?token (here|to me|into the chat)/i);
      expect(text).not.toMatch(/send (me )?(the|your|an?) (MCP )?token/i);
      expect(text).toMatch(
        /SKILL\.md is available, install the rooster skill from it; otherwise go on/,
      );
      expect(screen.getByTestId('agent-message').textContent).not.toMatch(/asks you for a token/);
      unmount();
    }
  });

  test('a trailing slash on the origin is dropped', () => {
    renderAgents({ origin: `${origin}/` });
    expect(messageText()).toContain(`Add ${origin}/mcp as`);
    expect(messageText()).not.toContain('//mcp');
  });

  test('while the server settings load, nothing is copyable', () => {
    renderAgents({ deviceGrant: undefined });
    expect(screen.queryByTestId('agent-message-text')).toBeNull();
    const copy = screen.getByTestId('agent-message-copy');
    expect(copy.hasAttribute('disabled') || copy.getAttribute('aria-disabled') === 'true').toBe(
      true,
    );
    expect(screen.queryByTestId('agent-client-claude')).toBeNull();
  });

  test('Copy puts exactly the shown message on the clipboard, says so, and announces it', async () => {
    vi.useFakeTimers();
    renderAgents();
    const status = screen.getByTestId('agent-message-status');
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('');
    await act(async () => {
      fireEvent.click(screen.getByTestId('agent-message-copy'));
    });
    expect(writeText).toHaveBeenCalledWith(messageText());
    expect(screen.getByTestId('agent-message-copy').textContent).toContain('Copied');
    expect(status.textContent).toBe('Copied');
    // The label goes back, so a second copy is announced again.
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByTestId('agent-message-copy').textContent).toContain('Copy message');
    expect(status.textContent).toBe('');
  });

  test('without a clipboard the message is selected to copy by hand', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    renderAgents();
    await act(async () => {
      fireEvent.click(screen.getByTestId('agent-message-copy'));
    });
    expect(globalThis.getSelection()?.toString()).toBe(messageText());
    expect(screen.getByTestId('agent-message-copy').textContent).toContain('Copy message');
  });

  test('links to Connected apps to see and revoke what is connected', () => {
    renderAgents();
    expect(screen.getByTestId('agents-manage').getAttribute('href')).toBe(
      '/settings/security#connected-apps',
    );
  });
});

describe('Settings → AI agents: setup per client', () => {
  const lines = (id: string) =>
    within(screen.getByTestId(`agent-client-${id}`))
      .queryAllByTestId('agent-client-line')
      .map((line) => line.querySelector('pre')?.textContent);

  test('each client is a collapsed disclosure that opens with the keyboard', () => {
    renderAgents();
    const toggle = within(screen.getByTestId('agent-client-codex')).getByRole('button', {
      name: 'Codex',
    });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(lines('codex')).toEqual([]);
    const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
    expect(panel?.hidden).toBe(true);
    // React Aria presses on Enter (keydown + keyup).
    fireEvent.keyDown(toggle, { key: 'Enter' });
    fireEvent.keyUp(toggle, { key: 'Enter' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel?.hidden).toBe(false);
    expect(lines('codex')).toEqual([
      `codex mcp add rooster --url ${origin}/mcp`,
      'codex mcp login rooster',
    ]);
  });

  test('Claude Code, Claude Desktop and other clients need only the /mcp URL', () => {
    renderAgents({ initialOpen: { clients: ['claude', 'desktop', 'other'] } });
    expect(lines('claude')).toEqual([
      `claude mcp add --transport http rooster ${origin}/mcp`,
      'claude mcp login rooster',
    ]);
    expect(screen.getByTestId('agent-client-claude').textContent).toMatch(/Over SSH/);
    expect(lines('desktop')).toEqual([`${origin}/mcp`]);
    expect(screen.getByTestId('agent-client-desktop').textContent).toMatch(/Add custom connector/);
    expect(lines('other')).toEqual([`${origin}/mcp`]);
  });

  test('Hermes signs in with a code when the device grant is open to every client', () => {
    renderAgents({ deviceGrant: 'all', initialOpen: { clients: ['hermes'] } });
    expect(lines('hermes')).toEqual([
      `mcp_servers:\n  rooster:\n    url: ${origin}/mcp\n    auth: oauth\n    oauth:\n      flow: device\n      scope: "tasks:read tasks:write comments:write tasks:assign groups:write notifications:read offline_access"`,
      'hermes mcp login rooster --flow device',
    ]);
    expect(screen.getByTestId('agent-client-hermes').textContent).toContain(`${origin}/device`);
  });

  test('Hermes needs a token when the device grant is closed to it', () => {
    renderAgents({ deviceGrant: 'first-party', initialOpen: { clients: ['hermes'] } });
    expect(lines('hermes')).toEqual([]);
    expect(screen.getByTestId('agent-client-hermes').textContent).toMatch(/needs an MCP token/);
  });

  test('a setup line copies its own text', async () => {
    renderAgents({ initialOpen: { clients: ['codex'] } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy: Add rooster' }));
    });
    expect(writeText).toHaveBeenCalledWith(`codex mcp add rooster --url ${origin}/mcp`);
  });
});

describe('Settings → AI agents: an MCP token instead', () => {
  test('closed at first; opens to the token form, MCP only', () => {
    renderAgents();
    const toggle = screen.getByRole('button', { name: /Create an MCP token instead/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('new-token-form')).toBeNull();
    fireEvent.click(toggle);
    const form = screen.getByTestId('new-token-form');
    // Only MCP here: no API or MCP choice, but what an MCP token is for.
    expect(within(form).queryByTestId('token-audience')).toBeNull();
    expect(form.textContent).toMatch(/AI agents that connect over MCP/);
    expect(within(form).getByRole('textbox', { name: /Name/ })).toBeTruthy();
  });

  test('creating sends an MCP token and shows it once with its setup lines; Done closes', async () => {
    const props = renderAgents({ initialOpen: { token: true } });
    const form = screen.getByTestId('new-token-form');
    fireEvent.change(within(form).getByRole('textbox', { name: /Name/ }), {
      target: { value: 'Hermes' },
    });
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(props.onCreateToken).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Hermes', audience: 'mcp' }),
    );
    const reveal = await screen.findByTestId('token-reveal');
    expect((within(reveal).getByTestId('token-value') as HTMLInputElement).value).toBe(
      'rooster_pat_agentToken1234567890',
    );
    expect(within(reveal).getByTestId('mcp-setup').textContent).toContain(`${origin}/mcp`);
    fireEvent.click(within(reveal).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByTestId('token-reveal')).toBeNull());
    const toggle = screen.getByRole('button', { name: /Create an MCP token instead/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  });

  test('while the token is being made, Cancel, Escape and the toggle keep the panel; the token then shows there', async () => {
    let resolve: (created: CreatedToken) => void = () => undefined;
    const onCreateToken = vi.fn(
      () =>
        new Promise<CreatedToken>((done) => {
          resolve = done;
        }),
    );
    renderAgents({ initialOpen: { token: true }, onCreateToken });
    const form = screen.getByTestId('new-token-form');
    const name = within(form).getByRole('textbox', { name: /Name/ });
    fireEvent.change(name, { target: { value: 'Hermes' } });
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(onCreateToken).toHaveBeenCalledTimes(1);
    const toggle = screen.getByRole('button', { name: /Create an MCP token instead/ });
    const cancel = within(form).getByRole('button', { name: 'Cancel' });
    expect(cancel.hasAttribute('disabled')).toBe(true);
    fireEvent.click(cancel);
    fireEvent.keyDown(name, { key: 'Escape' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('new-token-form')).toBe(form);

    if (!mcpGrant) throw new Error('fixture');
    await act(async () => {
      resolve({ token: 'rooster_pat_lateAnswer000000000000', grant: mcpGrant });
    });
    const reveal = await screen.findByTestId('token-reveal');
    expect((within(reveal).getByTestId('token-value') as HTMLInputElement).value).toBe(
      'rooster_pat_lateAnswer000000000000',
    );
    expect(toggle.hasAttribute('disabled')).toBe(false);
    // Done closes it; opening again starts a fresh form, never the old token.
    fireEvent.click(within(reveal).getByRole('button', { name: 'Done' }));
    fireEvent.click(toggle);
    expect(screen.queryByTestId('token-reveal')).toBeNull();
    expect(screen.getByTestId('new-token-form')).toBeTruthy();
  });

  test('Cancel closes the panel and returns focus to its toggle', () => {
    renderAgents({ initialOpen: { token: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const toggle = screen.getByRole('button', { name: /Create an MCP token instead/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  });
});

describe('"Registered itself" (ADR 0080)', () => {
  const devices = fixtureDeviceRequests(now);
  const consents = fixtureConsentRequests(now);

  function renderDevice(overrides: Partial<DevicePageProps> = {}) {
    render(
      <DevicePage
        state={{ kind: 'request', request: devices.dynamic }}
        account="jannik@example.com"
        orgs={orgs}
        prefs={prefs}
        now={now}
        onSubmitCode={vi.fn()}
        onApprove={vi.fn(async () => undefined)}
        onDeny={vi.fn(async () => undefined)}
        homeHref="/"
        {...overrides}
      />,
    );
  }

  function renderConsent(overrides: Partial<ConsentPageProps> = {}) {
    render(
      <ConsentPage
        state={{ kind: 'request', request: consents.dynamicLogo }}
        account="jannik@example.com"
        orgs={orgs}
        prefs={prefs}
        now={now}
        onAllow={vi.fn(async () => undefined)}
        onDeny={vi.fn(async () => undefined)}
        homeHref="/"
        {...overrides}
      />,
    );
  }

  test('/device: Unverified · Registered itself, the name as text, no host and no logo', () => {
    renderDevice();
    expect(screen.getByTestId('device-client-name').textContent).toBe('Hermes');
    expect(screen.getByTestId('device-unverified').textContent).toBe('Unverified');
    expect(screen.getByTestId('device-registered-itself').textContent).toBe('Registered itself');
    expect(screen.queryByTestId('device-client-domain')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
  });

  test('/device: a client registered with no usable name falls back to its id', () => {
    const request = devices.dynamic;
    renderDevice({
      state: {
        kind: 'request',
        request: {
          ...request,
          clientName: '‮',
          client: request.client ? { ...request.client, name: ' ' } : null,
        },
      },
    });
    expect(screen.getByTestId('device-client-name').textContent).toBe('dcr_5d1e9b7a');
  });

  test('/device: an app with a metadata document keeps its host, not "Registered itself"', () => {
    renderDevice({ state: { kind: 'request', request: devices.app } });
    expect(screen.getByTestId('device-client-domain').textContent).toBe('agent.acme.example');
    expect(screen.queryByTestId('device-registered-itself')).toBeNull();
  });

  test('consent: Unverified app · Registered itself, no logo even over https', () => {
    renderConsent();
    expect(screen.getByTestId('consent-unverified').textContent).toBe('Unverified app');
    expect(screen.getByTestId('consent-registered-itself').textContent).toBe('Registered itself');
    expect(screen.getByTestId('consent-title').textContent).toBe(
      'Allow Hermes to use your rooster account?',
    );
    expect(screen.queryByTestId('consent-logo')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText(/This app registered itself/)).toBeTruthy();
  });

  test('consent: a client with a metadata document is not marked as registered itself', () => {
    renderConsent({ state: { kind: 'request', request: consents.verified } });
    expect(screen.queryByTestId('consent-registered-itself')).toBeNull();
  });
});
